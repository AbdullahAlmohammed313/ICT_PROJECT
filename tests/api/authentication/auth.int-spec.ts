import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { LoginLimiter } from '../../../src/modules/auth/login-limiter.service';
import { TEST_PASSWORD } from '../../fixtures/seed';
import { Api, CITIZEN_ORIGIN, STAFF_ORIGIN, cookieFrom, login, q, startApp, type TestContext } from '../../helpers/test-app';

// NOTE: the login limiter allows 30 attempts per IP per app instance (all tests
// run from 127.0.0.1). This file stays below that budget on purpose.
let ctx: TestContext;
beforeAll(async () => { ctx = await startApp(); });
afterAll(async () => { await ctx?.close(); });

const loginRaw = (body: object, origin: string | null = STAFF_ORIGIN) => {
  const r = request(ctx.server).post('/auth/login');
  return (origin ? r.set('Origin', origin) : r).send(body);
};

describe('POST /auth/login', () => {
  it('signs in, returns the live principal and an HttpOnly Lax session cookie', async () => {
    const res = await loginRaw({ username: 'clerk', password: TEST_PASSWORD });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const data = res.body.data;
    expect(res.body.message).toEqual(expect.any(String));
    expect(data).toMatchObject({ id: ctx.seed.user.clerk, username: 'clerk', roleCode: 'WINDOW_CLERK', departmentId: ctx.seed.dept.window, directorateId: ctx.seed.dir.services });
    expect(data.permissions).toEqual(expect.arrayContaining([{ code: 'transaction.create', scope: 'ALL' }, { code: 'transaction.receive', scope: 'OWN' }]));
    const absolute = new Date(data.absoluteExpiresAt).getTime() - Date.now();
    expect(absolute).toBeGreaterThan(7.9 * 3600_000);
    expect(absolute).toBeLessThanOrEqual(8 * 3600_000);
    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('masar.session_token='))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).not.toMatch(/Secure/i); // NODE_ENV=test; production uses __Secure- prefix
    // No session token, hash or password in the body (permission codes like access_token.issue are fine).
    expect(Object.keys(data).sort()).toEqual(['absoluteExpiresAt', 'departmentId', 'directorateId', 'expiresAt', 'id', 'name', 'permissions', 'roleCode', 'username']);
    expect(JSON.stringify(res.body)).not.toMatch(/password|\$|scrypt/i);
    const audit = await q(ctx.db.owner, `select action from audit_logs where actor_id=$1 and action='auth.sign_in'`, [ctx.seed.user.clerk]);
    expect(audit).toHaveLength(1);
  });

  it('rejects a wrong password and an unknown user with the same 401 code and audits anonymously', async () => {
    const wrong = await loginRaw({ username: 'legalhead', password: 'not-the-password' });
    const unknown = await loginRaw({ username: 'nobody', password: 'whatever' });
    for (const res of [wrong, unknown]) {
      expect(res.status).toBe(401);
      expect(res.body).toMatchObject({ statusCode: 401, code: 'INVALID_CREDENTIALS', requestId: expect.any(String) });
      expect(res.headers['x-request-id']).toBe(res.body.requestId);
    }
    const failed = await q<{ n: number }>(ctx.db.owner, `select count(*)::int n from audit_logs where action='auth.sign_in_failed' and actor_id is null`);
    expect(failed[0].n).toBeGreaterThanOrEqual(2);
  });

  it('validates the body (422 with field errors, no echo of the submitted value)', async () => {
    const res = await loginRaw({ username: 'a b', password: '' });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(res.body.fieldErrors.map((f: { field: string }) => f.field).sort()).toEqual(['password', 'username']);
    expect(JSON.stringify(res.body)).not.toContain('a b');
    const extra = await loginRaw({ username: 'clerk', password: 'x', admin: true });
    expect(extra.status).toBe(422);
    expect(extra.body.fieldErrors).toEqual([{ field: '_form', message: expect.any(String) }]);
  });

  it('requires a trusted Origin (CSRF guard)', async () => {
    expect((await loginRaw({ username: 'clerk', password: TEST_PASSWORD }, null)).status).toBe(403);
    expect((await loginRaw({ username: 'clerk', password: TEST_PASSWORD }, CITIZEN_ORIGIN)).status).toBe(403);
    expect((await loginRaw({ username: 'clerk', password: TEST_PASSWORD }, 'https://evil.example')).status).toBe(403);
  });

  it('refuses a banned account and leaves no session behind', async () => {
    await q(ctx.db.owner, `update users set banned=true, ban_reason='test' where id=$1`, [ctx.seed.user.clerk2]);
    const res = await loginRaw({ username: 'clerk2', password: TEST_PASSWORD });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('INVALID_CREDENTIALS');
    expect(await q(ctx.db.owner, `select id from sessions where user_id=$1`, [ctx.seed.user.clerk2])).toHaveLength(0);
  });
});

describe('session lifecycle', () => {
  let admin: Api;
  beforeAll(async () => { admin = await login(ctx, 'admin'); });

  it('GET /auth/me returns the session; missing cookie → 401 SESSION_EXPIRED', async () => {
    const me = await admin.get('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.data).toMatchObject({ id: ctx.seed.user.admin, roleCode: 'ADMIN', departmentId: null, directorateId: null });
    const anon = await new Api(ctx.server).get('/auth/me');
    expect(anon.status).toBe(401);
    expect(anon.body.code).toBe('SESSION_EXPIRED');
    const garbage = await new Api(ctx.server, 'masar.session_token=forged').get('/auth/me');
    expect(garbage.status).toBe(401);
  });

  it('enforces the optional X-Masar-Session-User identity header', async () => {
    expect((await admin.get('/auth/me').set('X-Masar-Session-User', ctx.seed.user.admin)).status).toBe(200);
    const other = await admin.get('/auth/me').set('X-Masar-Session-User', ctx.seed.user.clerk);
    expect(other.status).toBe(401);
    expect(other.body.code).toBe('SESSION_EXPIRED');
  });

  it('GET /auth/me does not extend the session; POST /auth/refresh does', async () => {
    const before = (await q<{ expires_at: Date }>(ctx.db.owner, `select expires_at from sessions where user_id=$1`, [ctx.seed.user.admin]))[0].expires_at;
    // Make the session old enough for Better Auth's 5-minute update age.
    await q(ctx.db.owner, `update sessions set expires_at=expires_at-interval '10 minutes', updated_at=updated_at-interval '10 minutes' where user_id=$1`, [ctx.seed.user.admin]);
    await admin.get('/auth/me');
    const afterMe = (await q<{ expires_at: Date }>(ctx.db.owner, `select expires_at from sessions where user_id=$1`, [ctx.seed.user.admin]))[0].expires_at;
    expect(afterMe.getTime()).toBe(before.getTime() - 600_000);
    const refreshed = await admin.post('/auth/refresh');
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.data.id).toBe(ctx.seed.user.admin);
    const afterRefresh = (await q<{ expires_at: Date }>(ctx.db.owner, `select expires_at from sessions where user_id=$1`, [ctx.seed.user.admin]))[0].expires_at;
    expect(afterRefresh.getTime()).toBeGreaterThan(afterMe.getTime());
    // Express also routes other spellings of the path, so they must renew too (N-1).
    await q(ctx.db.owner, `update sessions set expires_at=expires_at-interval '10 minutes', updated_at=updated_at-interval '10 minutes' where user_id=$1`, [ctx.seed.user.admin]);
    expect((await admin.post('/AUTH/refresh/')).status).toBe(200);
    const again = (await q<{ expires_at: Date }>(ctx.db.owner, `select expires_at from sessions where user_id=$1`, [ctx.seed.user.admin]))[0].expires_at;
    expect(again.getTime()).toBeGreaterThanOrEqual(afterRefresh.getTime());
  });

  it('GET /auth/profile resolves role and unit labels', async () => {
    const legal = await login(ctx, 'legalemp');
    const res = await legal.get('/auth/profile');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ id: ctx.seed.user.legalemp, name: 'موظف القانونية', username: 'legalemp', roleName: 'موظف القسم', departmentName: 'الشؤون القانونية', directorateName: 'مديرية الخدمات' });
  });

  it('a session older than the 8-hour absolute limit is rejected and deleted', async () => {
    const fin = await login(ctx, 'finemp');
    await q(ctx.db.owner, `update sessions set created_at=created_at-interval '9 hours' where user_id=$1`, [ctx.seed.user.finemp]);
    const res = await fin.get('/auth/me');
    expect(res.status).toBe(401);
    expect(await q(ctx.db.owner, `select id from sessions where user_id=$1`, [ctx.seed.user.finemp])).toHaveLength(0);
  });

  it('disabling an account invalidates an existing session on the next request', async () => {
    const head = await login(ctx, 'findirmgr');
    expect((await head.get('/auth/me')).status).toBe(200);
    await q(ctx.db.owner, `update users set banned=true where id=$1`, [ctx.seed.user.findirmgr]);
    expect((await head.get('/auth/me')).status).toBe(401);
    expect(await q(ctx.db.owner, `select id from sessions where user_id=$1`, [ctx.seed.user.findirmgr])).toHaveLength(0);
  });

  it('logout revokes the session (204, cookie no longer works)', async () => {
    const dir = await login(ctx, 'dirmgr');
    const out = await dir.post('/auth/logout');
    expect(out.status).toBe(204);
    expect(out.text).toBe('');
    expect((await dir.get('/auth/me')).status).toBe(401);
    expect((await q(ctx.db.owner, `select action from audit_logs where actor_id=$1 and action='auth.sign_out'`, [ctx.seed.user.dirmgr]))).toHaveLength(1);
  });
});

describe('POST /auth/change-password', () => {
  it('verifies the current password, rejects unchanged/short passwords, revokes every session', async () => {
    const a = await login(ctx, 'legalemp2');
    const b = await login(ctx, 'legalemp2');
    const short = await a.post('/auth/change-password', { currentPassword: TEST_PASSWORD, newPassword: 'short' });
    expect(short.status).toBe(422);
    const wrong = await a.post('/auth/change-password', { currentPassword: 'wrong-password', newPassword: 'Brand-New-Pass-2027' });
    expect(wrong.status).toBe(422);
    expect(wrong.body.code).toBe('CURRENT_PASSWORD_INVALID');
    const same = await a.post('/auth/change-password', { currentPassword: TEST_PASSWORD, newPassword: TEST_PASSWORD });
    expect(same.body.code).toBe('PASSWORD_UNCHANGED');
    const ok = await a.post('/auth/change-password', { currentPassword: TEST_PASSWORD, newPassword: 'Brand-New-Pass-2027' });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toEqual({ reauthenticationRequired: true });
    expect((await a.get('/auth/me')).status).toBe(401);
    expect((await b.get('/auth/me')).status).toBe(401);
    expect(await q(ctx.db.owner, `select id from sessions where user_id=$1`, [ctx.seed.user.legalemp2])).toHaveLength(0);
    expect((await loginRaw({ username: 'legalemp2', password: TEST_PASSWORD })).status).toBe(401);
    const fresh = await loginRaw({ username: 'legalemp2', password: 'Brand-New-Pass-2027' });
    expect(fresh.status).toBe(200);
    expect(cookieFrom(fresh)).toContain('masar.session_token=');
    const audit = await q<{ before: unknown; after: unknown }>(ctx.db.owner, `select before, after from audit_logs where action='auth.password_changed' and actor_id=$1`, [ctx.seed.user.legalemp2]);
    expect(audit).toEqual([{ before: null, after: null }]);
  });
});

describe('login rate limiting (single process)', () => {
  it('uses the forwarded client address only when a proxy is trusted (H-2)', async () => {
    const ips: string[] = [];
    const limiter = ctx.app.get(LoginLimiter);
    const spy = jest.spyOn(limiter, 'check').mockImplementation((ip) => { ips.push(ip); });
    const express = ctx.app as NestExpressApplication;
    const attempt = () => request(ctx.server).post('/auth/login').set('Origin', STAFF_ORIGIN).set('X-Forwarded-For', '6.6.6.6, 203.0.113.7').send({ username: 'nobody', password: 'wrong-password-x' });
    try {
      await attempt();
      express.set('trust proxy', 1);
      await attempt();
    } finally { express.set('trust proxy', false); spy.mockRestore(); }
    expect(ips[0]).toMatch(/127\.0\.0\.1|::1/);
    expect(ips[1]).toBe('203.0.113.7'); // the client-supplied left entry is ignored
  });
  it('rejects an uppercase login path with a foreign Origin (N-1)', async () => {
    const res = await request(ctx.server).post('/AUTH/login').set('Origin', 'http://evil.test').send({ username: 'clerk', password: TEST_PASSWORD });
    expect(res.status).toBe(403);
  });
  it('blocks the 11th attempt for one username within 15 minutes with 429', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await loginRaw({ username: 'winhead', password: 'wrong-password-x' })).status);
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses[10]).toBe(429);
    const blocked = await loginRaw({ username: 'winhead', password: TEST_PASSWORD });
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('TOO_MANY_REQUESTS');
  });
});
