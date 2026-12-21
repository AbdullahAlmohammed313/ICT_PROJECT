import { Api, login, loginAll, q, register, startApp, type TestContext } from '../../helpers/test-app';

let ctx: TestContext;
let u: Record<'admin' | 'clerk' | 'legalhead', Api>;
const reg = (api: Api, extra: Record<string, unknown> = {}) => api.post('/transactions', { citizenId: ctx.seed.citizen.owner, typeId: ctx.seed.type.legal, subject: 'معاملة', ...extra });
const count = async (sql: string, v: unknown[] = []) => (await q<{ n: number }>(ctx.db.owner, sql, v))[0].n;

beforeAll(async () => {
  ctx = await startApp();
  u = await loginAll(ctx, ['admin', 'clerk', 'legalhead']);
});
afterAll(async () => { await ctx?.close(); });

describe('daily limit per owner (setting = 3)', () => {
  it('issues sequential gap-free tracking numbers', async () => {
    const nos: string[] = [];
    for (let i = 0; i < 3; i++) nos.push((await register(u.clerk, { citizenId: ctx.seed.citizen.owner, typeId: ctx.seed.type.legal, subject: `معاملة ${i}` })).transaction.trackingNo);
    expect(nos.map((n) => n.slice(-6))).toEqual(['000001', '000002', '000003']);
  });

  it('blocks the 4th registration with 409 and rolls everything back', async () => {
    const before = await count(`select count(*)::int n from transactions`);
    const res = await reg(u.clerk);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('DAILY_LIMIT_REACHED');
    expect(await count(`select count(*)::int n from transactions`)).toBe(before);
    expect(await count(`select count::int n from daily_transaction_counters where citizen_id=$1 and role='OWNER'`, [ctx.seed.citizen.owner])).toBe(3);
    expect(await count(`select last_value::int n from tracking_counters`)).toBe(3);
  });

  it('an override needs daily_limit.override ALL (clerk 403) and a reason; admin succeeds and it is recorded', async () => {
    expect((await reg(u.clerk, { limitOverrideReason: 'حالة إنسانية' })).status).toBe(403);
    const res = await reg(u.admin, { limitOverrideReason: 'حالة إنسانية' });
    expect(res.status).toBe(201);
    const t = res.body.data.transaction;
    expect(await q(ctx.db.owner, `select limit_override_by, limit_override_reason from transactions where id=$1`, [t.id])).toEqual([{ limit_override_by: ctx.seed.user.admin, limit_override_reason: 'حالة إنسانية' }]);
    expect(await q(ctx.db.owner, `select note from transaction_events where transaction_id=$1 and type='LIMIT_OVERRIDDEN'`, [t.id])).toEqual([{ note: 'حالة إنسانية' }]);
  });

  it('an override that is not needed is rejected (422 OVERRIDE_NOT_REQUIRED)', async () => {
    const res = await reg(u.admin, { citizenId: ctx.seed.citizen.other, limitOverrideReason: 'غير لازم' });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('OVERRIDE_NOT_REQUIRED');
  });
});

describe('submitter rules (setting = 2)', () => {
  it('owner and submitter must differ', async () => {
    const res = await reg(u.clerk, { citizenId: ctx.seed.citizen.other, submitterCitizenId: ctx.seed.citizen.other });
    expect(res.body.code).toBe('INVALID_SUBMITTER');
  });

  it('counts the submitter separately and blocks the third submission of the day', async () => {
    const body = { citizenId: ctx.seed.citizen.other, submitterCitizenId: ctx.seed.citizen.submitter };
    expect((await reg(u.clerk, body)).status).toBe(201);
    expect((await reg(u.clerk, body)).status).toBe(201);
    const third = await reg(u.clerk, body);
    expect(third.body.code).toBe('DAILY_LIMIT_REACHED');
    expect(await q(ctx.db.owner, `select role, count from daily_transaction_counters where citizen_id=$1`, [ctx.seed.citizen.submitter])).toEqual([{ role: 'SUBMITTER', count: 2 }]);
  });
});

describe('routing and validation at registration', () => {
  it('rejects unknown citizens, inactive types and ineligible assignees', async () => {
    expect((await reg(u.clerk, { citizenId: '00000000-0000-4000-8000-000000000009' })).status).toBe(404);
    expect((await reg(u.clerk, { citizenId: ctx.seed.citizen.submitter, typeId: ctx.seed.type.inactive })).body.code).toBe('INACTIVE_DESTINATION');
    expect((await reg(u.clerk, { citizenId: ctx.seed.citizen.submitter, initialAssigneeId: ctx.seed.user.finemp })).body.code).toBe('INACTIVE_DESTINATION');
  });

  it('validates the DTO (422): subject length, uuid fields, unknown fields', async () => {
    const res = await u.clerk.post('/transactions', { citizenId: 'nope', typeId: ctx.seed.type.legal, subject: '', trackingNo: 'HMS-1' });
    expect(res.status).toBe(422);
    const fields = (res.body.fieldErrors as { field: string }[]).map((f) => f.field);
    expect(fields).toEqual(expect.arrayContaining(['citizenId', 'subject', '_form']));
    expect((await reg(u.clerk, { subject: 'x'.repeat(301) })).status).toBe(422);
  });

  it('a direct initial assignee receives the assignment and notification', async () => {
    const res = await reg(u.clerk, { citizenId: ctx.seed.citizen.submitter, initialAssigneeId: ctx.seed.user.legalemp });
    expect(res.status).toBe(201);
    const t = res.body.data.transaction;
    expect(t.currentUser.id).toBe(ctx.seed.user.legalemp);
    expect(await q(ctx.db.owner, `select user_id, received_at from assignments where transaction_id=$1`, [t.id])).toEqual([{ user_id: ctx.seed.user.legalemp, received_at: null }]);
    expect(await q(ctx.db.owner, `select type from notifications where transaction_id=$1`, [t.id])).toEqual([{ type: 'transaction.assigned' }]);
  });

  it('a user with transaction.create outside the single window cannot register', async () => {
    expect((await u.admin.post('/roles', { code: 'REMOTE_CLERK', nameAr: 'مسجل بعيد', description: null, anchor: 'DEPARTMENT', isActive: true, permissions: [{ code: 'transaction.create', scope: 'ALL' }, { code: 'access_token.issue', scope: 'ALL' }, { code: 'transaction.view', scope: 'ALL' }] })).status).toBe(201);
    expect((await u.admin.post('/users', { name: 'مسجل', username: 'remote', roleCode: 'REMOTE_CLERK', departmentId: ctx.seed.dept.legal, directorateId: null, password: 'Remote-Pass-2026' })).status).toBe(201);
    const remote = await login(ctx, 'remote', 'Remote-Pass-2026');
    const res = await reg(remote, { citizenId: ctx.seed.citizen.submitter });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('REGISTRATION_WINDOW_REQUIRED');
  });
});

describe('policy gates and counter integrity', () => {
  it('fails closed (503) when the tracking TTL or daily limit is missing or invalid', async () => {
    await q(ctx.db.owner, `delete from settings where key='access_token.tracking_ttl_days'`);
    expect((await reg(u.clerk, { citizenId: ctx.seed.citizen.submitter })).body).toMatchObject({ statusCode: 503, code: 'TRACKING_POLICY_REQUIRED' });
    expect((await u.admin.patch('/settings/access_token.tracking_ttl_days', { value: 30 })).status).toBe(200);
    await q(ctx.db.owner, `update settings set value='"many"'::jsonb where key='daily_limit.per_owner'`);
    expect((await reg(u.clerk, { citizenId: ctx.seed.citizen.submitter })).body).toMatchObject({ statusCode: 503, code: 'DAILY_POLICY_REQUIRED' });
    const list = await u.admin.get('/settings');
    expect(list.body.data.settings.find((s: { key: string }) => s.key === 'daily_limit.per_owner')).toMatchObject({ configured: false, value: null });
    expect((await u.admin.patch('/settings/daily_limit.per_owner', { value: 3 })).status).toBe(200);
  });

  it('counter drift is detected and blocks registration (409 DAILY_COUNTER_INCONSISTENT)', async () => {
    const citizen = await u.clerk.post('/citizens', { fullName: 'مواطن الانحراف', nationalId: '99999999999', phone: '0955555555' });
    expect(citizen.status).toBe(201);
    const cid = citizen.body.data.id;
    const today = (await q<{ d: string }>(ctx.db.owner, `select (clock_timestamp() at time zone 'Asia/Damascus')::date::text d`))[0].d;
    await q(ctx.db.owner, `insert into daily_transaction_counters (citizen_id, local_date, role, count) values ($1, $2, 'OWNER', 1)`, [cid, today]);
    const res = await reg(u.clerk, { citizenId: cid });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('DAILY_COUNTER_INCONSISTENT');
  });
});

describe('settings administration', () => {
  it('only allowlisted keys within range are accepted and every change is audited', async () => {
    expect((await u.admin.patch('/settings/uploads.max_size', { value: 5 })).body.code).toBe('SETTING_NOT_FOUND');
    expect((await u.admin.patch('/settings/access_token.tracking_ttl_days', { value: 0 })).status).toBe(422);
    expect((await u.admin.patch('/settings/access_token.tracking_ttl_days', { value: 5000 })).body.code).toBe('SETTING_VALUE_INVALID');
    expect((await u.admin.patch('/settings/daily_limit.per_owner', { value: 1.5 })).status).toBe(422);
    const ok = await u.admin.patch('/settings/daily_limit.per_submitter', { value: 7 });
    expect(ok.body.data).toMatchObject({ key: 'daily_limit.per_submitter', value: 7, configured: true, updatedByName: 'مدير النظام' });
    expect(await q(ctx.db.owner, `select before, after from audit_logs where action='setting.update' and entity_id='daily_limit.per_submitter'`)).toEqual([{ before: { value: 2 }, after: { value: 7 } }]);
    const list = await u.admin.get('/settings');
    expect(list.body.data.settings.map((s: { key: string }) => s.key)).toEqual(['daily_limit.per_owner', 'daily_limit.per_submitter', 'access_token.tracking_ttl_days']);
    expect((await u.legalhead.get('/settings')).status).toBe(403);
  });
});
