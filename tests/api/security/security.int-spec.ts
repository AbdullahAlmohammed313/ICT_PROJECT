import request from 'supertest';
import { Api, STAFF_ORIGIN, loginAll, q, register, startApp, type TestContext } from '../../helpers/test-app';

let ctx: TestContext;
let u: Record<'admin' | 'clerk' | 'legalemp', Api>;
let txId: string;
beforeAll(async () => {
  ctx = await startApp();
  u = await loginAll(ctx, ['admin', 'clerk', 'legalemp']);
  txId = (await register(u.clerk, { citizenId: ctx.seed.citizen.owner, typeId: ctx.seed.type.legal, subject: 'أمان' })).transaction.id;
});
afterAll(async () => { await ctx?.close(); });

const PAYLOADS = [`' OR '1'='1`, `'; DROP TABLE users; --`, `%' UNION SELECT password FROM accounts --`, `\\x00`, `"><script>alert(1)</script>`, `${'$'}{7*7}`];

describe('SQL injection resistance', () => {
  it('search parameters are parameterized everywhere (no 5xx, no extra rows, tables intact)', async () => {
    const usersBefore = await q(ctx.db.owner, 'select count(*)::int n from users');
    const routes = ['/transactions', '/transactions/inbox', '/citizens', '/users', '/directorates', '/departments', '/transaction-types', '/document-types', '/external-entities', '/roles', '/permissions', '/audit-logs', '/document-requests', '/external-transfers', `/transactions/${txId}/events`, `/transactions/${txId}/assignments`, `/transactions/${txId}/visits`];
    const failures: string[] = [];
    for (const route of routes) for (const p of PAYLOADS) {
      const res = await u.admin.get(`${route}?search=${encodeURIComponent(p)}`);
      if (res.status !== 200 || res.body.data.length !== 0) failures.push(`${route} ${p} → ${res.status} rows=${res.body.data?.length}`);
    }
    expect(failures).toEqual([]);
    const report = await u.admin.get(`/reports?kind=movement&trackingNo=${encodeURIComponent(PAYLOADS[1])}`);
    expect(report.status).toBe(200);
    expect(report.body.data).toEqual([]);
    expect(await q(ctx.db.owner, 'select count(*)::int n from users')).toEqual(usersBefore);
  });

  it('path and key parameters are validated before reaching SQL', async () => {
    expect((await u.admin.get(`/transactions/${encodeURIComponent("1' OR 1=1 --")}`)).status).toBe(400);
    expect((await u.admin.patch(`/settings/${encodeURIComponent("x';drop table settings;--")}`, { value: 1 })).body.code).toBe('SETTING_NOT_FOUND');
    expect((await u.admin.get(`/roles/${encodeURIComponent("ADMIN' OR '1'='1")}`)).status).toBe(404);
    expect((await u.admin.get('/audit-logs/1;select')).status).toBe(400);
  });
});

describe('input handling and error hygiene', () => {
  it('malformed JSON → 400 without parser internals; oversize body → 413', async () => {
    const bad = await request(ctx.server).post('/citizens').set('Origin', STAFF_ORIGIN).set('Cookie', u.clerk.cookie!).set('Content-Type', 'application/json').send('{"fullName": ');
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('BAD_REQUEST');
    expect(JSON.stringify(bad.body)).not.toMatch(/SyntaxError|Unexpected|position|stack/);
    const huge = await u.clerk.post('/citizens', { fullName: 'x'.repeat(200_000), nationalId: '12345678901', phone: '0933000000' });
    expect(huge.status).toBe(413);
    expect(huge.body.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('mass assignment of server-owned fields is rejected (forbidNonWhitelisted)', async () => {
    expect((await u.admin.post('/users', { name: 'x', username: 'mass.user', roleCode: 'DEPT_EMPLOYEE', departmentId: ctx.seed.dept.legal, directorateId: null, password: 'Mass-User-Pass-26', banned: false, role: 'ADMIN' })).status).toBe(422);
    expect((await u.clerk.patch(`/citizens/${ctx.seed.citizen.owner}`, { createdBy: ctx.seed.user.clerk })).status).toBe(422);
    expect((await u.clerk.post('/transactions', { citizenId: ctx.seed.citizen.other, typeId: ctx.seed.type.legal, subject: 'x', status: 'COMPLETED', currentUserId: ctx.seed.user.clerk })).status).toBe(422);
    expect(await q(ctx.db.owner, `select id from users where username='mass.user'`)).toEqual([]);
  });

  it('error responses never echo submitted values and always carry a unique request id', async () => {
    const secret = 'S3cr3t-Value-Should-Not-Echo';
    const res = await u.clerk.post('/citizens', { fullName: secret, nationalId: secret, phone: secret });
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).not.toContain(secret);
    const ids = new Set<string>();
    for (let i = 0; i < 3; i++) {
      const r = await u.admin.get('/directorates/00000000-0000-4000-8000-000000000001');
      expect(r.headers['cache-control']).toBe('no-store');
      ids.add(r.headers['x-request-id']);
    }
    expect(ids.size).toBe(3);
  });

  it('Better Auth internal endpoints (sign-up, admin plugin) are not reachable', async () => {
    for (const path of ['/internal-auth/sign-up/email', '/internal-auth/admin/create-user', '/api/auth/sign-up/email', '/internal-auth/sign-in/username']) {
      const res = await request(ctx.server).post(path).set('Origin', STAFF_ORIGIN).send({ email: 'x@y.z', password: 'Pwned-Pass-2026', name: 'x', username: 'pwned' });
      expect({ path, status: res.status }).toEqual({ path, status: 404 });
    }
    expect(await q(ctx.db.owner, `select id from users where username='pwned' or email='x@y.z'`)).toEqual([]);
  });
});

describe('sensitive data exposure', () => {
  it('user and transaction lists never include credentials or private citizen fields', async () => {
    const users = JSON.stringify((await u.admin.get('/users?pageSize=100')).body);
    expect(users).not.toMatch(/password|@masar\.local|"email"/);
    const list = JSON.stringify((await u.clerk.get('/transactions')).body);
    for (const field of ['nationalId', 'phone', 'whatsapp', '01234567890', '0912345678']) expect(list).not.toContain(field);
  });

  it('stored tokens are hashes only; the raw receipt token exists nowhere in the database', async () => {
    const r = await register(u.clerk, { citizenId: ctx.seed.citizen.other, typeId: ctx.seed.type.legal, subject: 'رمز' });
    const dump = await q<{ t: string }>(ctx.db.owner, `select string_agg(row_to_json(x)::text, '') t from (select * from citizen_access_tokens) x`);
    expect(dump[0].t).not.toContain(r.receipt.trackingToken);
    const audit = await q<{ t: string }>(ctx.db.owner, `select coalesce(string_agg(row_to_json(a)::text, ''),'') t from audit_logs a`);
    expect(audit[0].t).not.toContain(r.receipt.trackingToken);
  });

  it('a department employee cannot read administration or other users', async () => {
    for (const path of [`/users/${ctx.seed.user.admin}`, '/users', '/audit-logs', '/settings', '/roles', `/citizens/${ctx.seed.citizen.owner}`]) expect((await u.legalemp.get(path)).status).toBe(403);
  });
});
