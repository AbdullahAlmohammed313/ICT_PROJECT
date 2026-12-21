/**
 * Contract-driven guard tests: every operation in docs/contracts/openapi.v1.json
 * is called and its access policy is checked against the real server.
 */
import request from 'supertest';
import spec from '../../../docs/contracts/openapi.v1.json';
import { Api, CITIZEN_ORIGIN, login, q, startApp, type TestContext } from '../../helpers/test-app';

type Op = { method: string; path: string; staff: boolean; permission?: string };
const ops: Op[] = Object.entries(spec.paths as Record<string, Record<string, { security?: { staffSession?: unknown }[]; 'x-permission'?: string }>>).flatMap(
  ([path, methods]) => Object.entries(methods).map(([method, o]) => ({ method, path, staff: !!o.security?.some((s) => s.staffSession), permission: o['x-permission'] })),
);
const concrete = (p: string) =>
  p.replace('{id}', p.startsWith('/audit-logs') ? '1' : '00000000-0000-4000-8000-000000000001').replace('{code}', 'ADMIN').replace('{key}', 'daily_limit.per_owner');
const call = (api: Api, op: Op) => {
  const path = concrete(op.path);
  switch (op.method) {
    case 'get': return api.get(path);
    case 'post': return api.post(path, {});
    case 'patch': return api.patch(path, {});
    case 'put': return api.put(path, []);
    default: throw new Error(op.method);
  }
};

let ctx: TestContext;
beforeAll(async () => { ctx = await startApp(); });
afterAll(async () => { await ctx?.close(); });

describe('contract inventory', () => {
  it('has 102 operations, 98 of them staff-only', () => {
    expect(ops).toHaveLength(102);
    expect(ops.filter((o) => o.staff)).toHaveLength(98);
    expect(ops.filter((o) => !o.staff).map((o) => `${o.method} ${o.path}`).sort()).toEqual(['get /health/live', 'get /health/ready', 'post /auth/login', 'post /public/tracking']);
  });
});

describe('unauthenticated access', () => {
  it('every staff operation returns 401 without a session cookie', async () => {
    const anon = new Api(ctx.server);
    const failures: string[] = [];
    for (const op of ops.filter((o) => o.staff)) {
      const res = await call(anon, op);
      if (res.status !== 401 || !['SESSION_EXPIRED', 'UNAUTHENTICATED'].includes(res.body.code)) failures.push(`${op.method} ${op.path} → ${res.status}`);
    }
    expect(failures).toEqual([]);
  });

  it('public operations do not require a session', async () => {
    expect((await request(ctx.server).get('/health/live')).body).toEqual({ data: { status: 'ok' }, message: expect.any(String) });
    expect((await request(ctx.server).get('/health/ready')).status).toBe(200);
    const tracking = await request(ctx.server).post('/public/tracking').send({});
    expect(tracking.status).toBe(422);
  });
});

describe('origin enforcement with a valid session', () => {
  let admin: Api;
  beforeAll(async () => { admin = await login(ctx, 'admin'); });

  it('a foreign Origin is rejected (403) on every staff operation', async () => {
    const foreign = admin.withOrigin('https://attacker.example');
    const failures: string[] = [];
    for (const op of ops.filter((o) => o.staff)) {
      const res = await call(foreign, op);
      if (res.status !== 403) failures.push(`${op.method} ${op.path} → ${res.status}`);
    }
    expect(failures).toEqual([]);
  });

  it('the citizen origin cannot reach staff routes even with a staff cookie', async () => {
    expect((await admin.withOrigin(CITIZEN_ORIGIN).get('/auth/me')).status).toBe(403);
  });

  it('unsafe methods without Origin are rejected; safe ones are allowed', async () => {
    const noOrigin = admin.withOrigin(null);
    expect((await noOrigin.get('/auth/me')).status).toBe(200);
    for (const op of ops.filter((o) => o.staff && o.method !== 'get')) {
      const res = await call(noOrigin, op);
      expect({ op: `${op.method} ${op.path}`, status: res.status }).toEqual({ op: `${op.method} ${op.path}`, status: 403 });
    }
  });
});

describe('permission codes are enforced server-side', () => {
  it.each(['legalemp', 'dirmgr', 'clerk'] as const)('%s gets 403 on every operation whose permission it lacks, with no side effects', async (user) => {
    const api = await login(ctx, user);
    const grants = new Set(((await api.get('/auth/me')).body.data.permissions as { code: string }[]).map((g) => g.code));
    const before = await q<{ n: number }>(ctx.db.owner, `select (select count(*) from users)+(select count(*) from roles)+(select count(*) from transactions)+(select count(*) from settings)+(select count(*) from directorates) as n`);
    const denied = ops.filter((o) => o.permission && !grants.has(o.permission));
    expect(denied.length).toBeGreaterThan(10);
    const failures: string[] = [];
    for (const op of denied) {
      const res = await call(api, op);
      if (res.status !== 403 || res.body.code !== 'FORBIDDEN') failures.push(`${op.method} ${op.path} → ${res.status}`);
    }
    expect(failures).toEqual([]);
    const after = await q<{ n: number }>(ctx.db.owner, `select (select count(*) from users)+(select count(*) from roles)+(select count(*) from transactions)+(select count(*) from settings)+(select count(*) from directorates) as n`);
    expect(after).toEqual(before);
  });

  it('session-only catalog GET /roles still requires live role.manage/user.manage ALL', async () => {
    const emp = await login(ctx, 'legalemp2');
    expect((await emp.get('/roles')).status).toBe(403);
  });
});
