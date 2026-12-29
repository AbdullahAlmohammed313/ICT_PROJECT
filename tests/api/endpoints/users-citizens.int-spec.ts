import { TEST_PASSWORD } from '../../fixtures/seed';
import { Api, login, loginAll, q, register, startApp, type TestContext } from '../../helpers/test-app';

let ctx: TestContext;
let u: Record<'admin' | 'clerk' | 'legalemp', Api>;
beforeAll(async () => {
  ctx = await startApp();
  u = await loginAll(ctx, ['admin', 'clerk', 'legalemp']);
});
afterAll(async () => { await ctx?.close(); });

const user = (over: Record<string, unknown>) => ({ name: 'موظف جديد', username: 'new.user', roleCode: 'DEPT_EMPLOYEE', departmentId: ctx.seed.dept.legal, directorateId: null, password: 'New-User-Pass-26', ...over });

describe('users', () => {
  it('lists with department / directorate / search filters', async () => {
    expect((await u.admin.get('/users')).body.pagination.total).toBe(11);
    expect((await u.admin.get(`/users?departmentId=${ctx.seed.dept.legal}`)).body.data.map((x: { username: string }) => x.username).sort()).toEqual(['legalemp', 'legalemp2', 'legalhead']);
    const services = (await u.admin.get(`/users?directorateId=${ctx.seed.dir.services}&pageSize=100`)).body.data.map((x: { username: string }) => x.username);
    expect(services).toEqual(expect.arrayContaining(['dirmgr', 'clerk', 'legalhead']));
    expect(services).not.toContain('finemp');
    expect((await u.admin.get('/users?search=FIN')).body.data.map((x: { username: string }) => x.username).sort()).toEqual(['findirmgr', 'finemp', 'finhead']);
  });

  it('validates placement against the role anchor and the single window rule', async () => {
    expect((await u.admin.post('/users', user({ departmentId: null }))).body.code).toBe('INVALID_PLACEMENT');
    expect((await u.admin.post('/users', user({ roleCode: 'WINDOW_CLERK' }))).body.code).toBe('INVALID_PLACEMENT');
    expect((await u.admin.post('/users', user({ roleCode: 'DIRECTORATE_MANAGER', directorateId: ctx.seed.dir.services }))).body.code).toBe('INVALID_PLACEMENT');
    expect((await u.admin.post('/users', user({ roleCode: 'ADMIN' }))).body.code).toBe('INVALID_PLACEMENT');
    expect((await u.admin.post('/users', user({ roleCode: 'NOPE' }))).body.code).toBe('INACTIVE_DESTINATION');
    expect((await u.admin.post('/users', user({ password: 'short' }))).status).toBe(422);
    expect((await u.admin.post('/users', user({ username: 'bad name' }))).status).toBe(422);
  });

  it('creates a user (username lower-cased) who can sign in; no password in response or audit', async () => {
    const res = await u.admin.post('/users', user({ username: '  New.User  ' }));
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ id: expect.any(String), name: 'موظف جديد', username: 'new.user', roleCode: 'DEPT_EMPLOYEE', departmentId: ctx.seed.dept.legal, directorateId: null, banned: false });
    expect((await u.admin.post('/users', user({}))).body.code).toBe('DUPLICATE_RECORD');
    await login(ctx, 'new.user', 'New-User-Pass-26');
    const audit = await q<{ after: object }>(ctx.db.owner, `select after from audit_logs where action='user.create'`);
    expect(audit).toEqual([{ after: { roleCode: 'DEPT_EMPLOYEE' } }]);
  });

  it('role/placement changes are blocked for holders of open work and for oneself', async () => {
    await register(u.clerk, { citizenId: ctx.seed.citizen.owner, typeId: ctx.seed.type.legal, subject: 'معاملة', initialAssigneeId: ctx.seed.user.legalemp });
    expect((await u.admin.patch(`/users/${ctx.seed.user.legalemp}`, { departmentId: ctx.seed.dept.finance })).body.code).toBe('USER_HAS_RESPONSIBILITIES');
    expect((await u.admin.patch(`/users/${ctx.seed.user.legalhead}`, { roleCode: 'DEPT_EMPLOYEE' })).body.code).toBe('USER_HAS_RESPONSIBILITIES');
    expect((await u.admin.patch(`/users/${ctx.seed.user.admin}`, { roleCode: 'DEPT_EMPLOYEE', departmentId: ctx.seed.dept.legal })).status).toBe(403);
    expect((await u.admin.patch(`/users/${ctx.seed.user.legalemp}`, { name: 'اسم معدل' })).body.data.name).toBe('اسم معدل');
  });

  it('moving a user revokes their sessions and notifies them', async () => {
    const victim = await login(ctx, 'legalemp2');
    const res = await u.admin.patch(`/users/${ctx.seed.user.legalemp2}`, { departmentId: ctx.seed.dept.finance });
    expect(res.body.data.departmentId).toBe(ctx.seed.dept.finance);
    expect((await victim.get('/auth/me')).status).toBe(401);
    expect(await q(ctx.db.owner, `select type from notifications where recipient_user_id=$1`, [ctx.seed.user.legalemp2])).toEqual([{ type: 'admin.placement_changed' }]);
  });

  it('admin password reset: not for oneself; revokes sessions; old password stops working', async () => {
    expect((await u.admin.post(`/users/${ctx.seed.user.admin}/reset-password`, { password: 'Another-Pass-2026' })).status).toBe(403);
    const fin = await login(ctx, 'finemp');
    const res = await u.admin.post(`/users/${ctx.seed.user.finemp}/reset-password`, { password: 'Reset-Pass-2026x' });
    expect(res.status).toBe(200);
    expect((await fin.get('/auth/me')).status).toBe(401);
    await expect(login(ctx, 'finemp')).rejects.toThrow(/401/);
    await login(ctx, 'finemp', 'Reset-Pass-2026x');
    expect(await q(ctx.db.owner, `select type from notifications where recipient_user_id=$1`, [ctx.seed.user.finemp])).toEqual([{ type: 'security.password_reset' }]);
  });

  it('disable needs a reason and no open responsibilities; reactivate restores access', async () => {
    expect((await u.admin.post(`/users/${ctx.seed.user.finhead}/disable`, {})).status).toBe(422);
    expect((await u.admin.post(`/users/${ctx.seed.user.finhead}/disable`, { reason: 'إجازة' })).body.code).toBe('USER_HAS_RESPONSIBILITIES');
    expect((await u.admin.post(`/users/${ctx.seed.user.legalemp}/disable`, { reason: 'إجازة' })).body.code).toBe('USER_HAS_RESPONSIBILITIES');
    const dir = await login(ctx, 'dirmgr');
    const res = await u.admin.post(`/users/${ctx.seed.user.dirmgr}/disable`, { reason: 'إجازة طويلة' });
    expect(res.body.data.banned).toBe(true);
    expect((await dir.get('/auth/me')).status).toBe(401);
    await expect(login(ctx, 'dirmgr')).rejects.toThrow(/401/);
    expect((await u.admin.post(`/users/${ctx.seed.user.dirmgr}/reactivate`)).body.data.banned).toBe(false);
    await login(ctx, 'dirmgr', TEST_PASSWORD);
    expect(await q(ctx.db.owner, `select ban_reason from users where id=$1`, [ctx.seed.user.dirmgr])).toEqual([{ ban_reason: null }]);
  });
});

describe('citizens', () => {
  let cid: string;
  it('creates with normalization of Arabic digits and +963 phones', async () => {
    const res = await u.clerk.post('/citizens', { fullName: ' فاطمة   الزهراء ', nationalId: '٠٩٨٧٦٥٤٣٢١٠', phone: '+963 933-123-456', whatsappPhone: null });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ fullName: 'فاطمة   الزهراء', nationalId: '09876543210', phone: '0933123456', whatsappPhone: null });
    cid = res.body.data.id;
    expect(await q(ctx.db.owner, `select full_name_normalized from citizens where id=$1`, [cid])).toEqual([{ full_name_normalized: 'فاطمه الزهراء' }]);
  });

  it('search treats LIKE wildcards as plain text (M-2, L-8)', async () => {
    const total = async (path: string) => (await u.admin.get(path)).body.pagination.total;
    expect(await total('/citizens?search=' + encodeURIComponent('زهراء'))).toBe(1);
    for (const s of ['%', '_', '\\', 'ف%ه']) {
      expect({ s, n: await total('/citizens?search=' + encodeURIComponent(s)) }).toEqual({ s, n: 0 });
      expect({ s, n: await total('/audit-logs?search=' + encodeURIComponent(s)) }).toEqual({ s, n: s === '_' ? expect.any(Number) : 0 });
    }
  });

  it('rejects duplicates and malformed identifiers', async () => {
    expect((await u.clerk.post('/citizens', { fullName: 'شخص', nationalId: '09876543210', phone: '0933000000' })).body.code).toBe('DUPLICATE_NATIONAL_ID');
    expect((await u.clerk.post('/citizens', { fullName: 'شخص', nationalId: '123', phone: '0933000000' })).status).toBe(422);
    expect((await u.clerk.post('/citizens', { fullName: 'شخص', nationalId: '12345678901', phone: '0812345678' })).status).toBe(422);
    expect((await u.clerk.post('/citizens', { fullName: 'ـــ', nationalId: '12345678901', phone: '0933000000' })).status).toBe(422); // tatweel only → empty normalized name
  });

  it('search matches normalized names and exact identifiers', async () => {
    expect((await u.clerk.get('/citizens?search=' + encodeURIComponent('فاطمه'))).body.data.map((c: { id: string }) => c.id)).toEqual([cid]);
    expect((await u.clerk.get('/citizens?search=0933123456')).body.data.map((c: { id: string }) => c.id)).toEqual([cid]);
    expect((await u.clerk.get('/citizens?search=00963933123456')).body.data.map((c: { id: string }) => c.id)).toEqual([cid]);
    expect((await u.clerk.get('/citizens?search=0933')).body.data).toEqual([]); // phone is exact-match only
  });

  it('updates partially, audits field names only, and blocks duplicate national IDs', async () => {
    const res = await u.clerk.patch(`/citizens/${cid}`, { phone: '0944000111' });
    expect(res.body.data.phone).toBe('0944000111');
    expect(await q(ctx.db.owner, `select after from audit_logs where action='citizen.update' and entity_id=$1`, [cid])).toEqual([{ after: { fields: ['phone'] } }]);
    expect((await u.clerk.patch(`/citizens/${cid}`, {})).body.data.id).toBe(cid);
    expect((await u.clerk.patch(`/citizens/${cid}`, { nationalId: '01234567890' })).body.code).toBe('DUPLICATE_NATIONAL_ID');
    expect((await u.clerk.get('/citizens/00000000-0000-4000-8000-000000000009')).status).toBe(404);
  });

  it('roles without citizen.view_full see masked private fields and cannot write', async () => {
    await u.admin.post('/roles', { code: 'CITIZEN_DESK', nameAr: 'مكتب المواطنين', description: null, anchor: 'NONE', isActive: true, permissions: [{ code: 'citizen.manage', scope: 'ALL' }] });
    await u.admin.post('/users', { name: 'مكتب', username: 'desk', roleCode: 'CITIZEN_DESK', departmentId: null, directorateId: null, password: 'Desk-User-Pass-26' });
    const desk = await login(ctx, 'desk', 'Desk-User-Pass-26');
    const one = await desk.get(`/citizens/${cid}`);
    expect(one.body.data).toMatchObject({ id: cid, nationalId: null, phone: null, whatsappPhone: null });
    expect((await desk.get('/citizens?search=09876543210')).body.data).toEqual([]);
    expect((await desk.post('/citizens', { fullName: 'شخص', nationalId: '55555555555', phone: '0933000000' })).status).toBe(403);
    expect((await u.legalemp.get('/citizens')).status).toBe(403);
  });
});
