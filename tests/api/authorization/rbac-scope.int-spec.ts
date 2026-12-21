import { Api, command, login, loginAll, q, register, startApp, type TestContext } from '../../helpers/test-app';

let ctx: TestContext;
let u: Record<'admin' | 'clerk' | 'legalhead' | 'legalemp' | 'finhead' | 'finemp' | 'dirmgr', Api>;
let txId: string;

beforeAll(async () => {
  ctx = await startApp();
  u = await loginAll(ctx, ['admin', 'clerk', 'legalhead', 'legalemp', 'finhead', 'finemp', 'dirmgr']);
  txId = (await register(u.clerk, { citizenId: ctx.seed.citizen.owner, typeId: ctx.seed.type.legal, subject: 'طلب استشارة' })).transaction.id;
});
afterAll(async () => { await ctx?.close(); });

describe('history-aware read scope', () => {
  it('DEPARTMENT, DIRECTORATE and ALL scopes see the transaction; another department gets 404', async () => {
    for (const who of ['legalemp', 'legalhead', 'dirmgr', 'admin', 'clerk'] as const) expect((await u[who].get(`/transactions/${txId}`)).status).toBe(200);
    for (const who of ['finemp', 'finhead'] as const) {
      const res = await u[who].get(`/transactions/${txId}`);
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    }
  });

  it('lists are filtered by the same scope', async () => {
    const legal = await u.legalemp.get('/transactions');
    expect(legal.body.data.map((t: { id: string }) => t.id)).toContain(txId);
    const fin = await u.finemp.get('/transactions');
    expect(fin.body.pagination.total).toBe(0);
    for (const sub of ['events', 'visits', 'assignments', 'time-summary', 'actions', 'communications', 'external-transfers', 'document-requests'])
      expect((await u.finemp.get(`/transactions/${txId}/${sub}`)).status).toBe(404);
  });

  it('after routing to finance both departments see it (history is retained)', async () => {
    expect((await command(u.legalhead, txId, 'receive')).status).toBe(200);
    const moved = await command(u.legalhead, txId, 'finish-and-transfer', { departmentId: ctx.seed.dept.finance });
    expect(moved.status).toBe(200);
    expect(moved.body.data.currentDepartment.id).toBe(ctx.seed.dept.finance);
    expect((await u.finemp.get(`/transactions/${txId}`)).status).toBe(200);
    expect((await u.legalemp.get(`/transactions/${txId}`)).status).toBe(200);
  });
});

describe('command scope (current holder rules)', () => {
  let t2: string;
  beforeAll(async () => {
    t2 = (await register(u.clerk, { citizenId: ctx.seed.citizen.other, typeId: ctx.seed.type.legal, subject: 'معاملة ثانية' })).transaction.id;
  });

  it('an employee with OWN receive cannot take a transaction queued for the head (403)', async () => {
    const res = await command(u.legalemp, t2, 'receive');
    expect(res.status).toBe(403);
  });

  it('out-of-scope users get 404 on commands; available actions reflect the actor', async () => {
    const version = (await u.legalhead.get(`/transactions/${t2}`)).body.data.lastEventAt;
    const outsider = await u.finemp.post(`/transactions/${t2}/receive`, { expectedLastEventAt: version });
    expect(outsider.status).toBe(404);
    expect((await u.legalhead.get(`/transactions/${t2}/actions`)).body.data.sort()).toEqual(['assign', 'receive']);
    expect((await u.legalemp.get(`/transactions/${t2}/actions`)).body.data).toEqual([]);
  });

  it('a head cannot assign to someone outside the department', async () => {
    const res = await command(u.legalhead, t2, 'assign', { userId: ctx.seed.user.finemp });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INACTIVE_DESTINATION');
  });

  it('a directorate manager may redirect only inside their directorate and must give a reason', async () => {
    const noNote = await command(u.dirmgr, t2, 'redirect', { departmentId: ctx.seed.dept.window });
    expect(noNote.status).toBe(422);
    const outside = await command(u.dirmgr, t2, 'redirect', { departmentId: ctx.seed.dept.finance, note: 'طارئ' });
    expect(outside.status).toBe(403);
    const ok = await command(u.dirmgr, t2, 'redirect', { departmentId: ctx.seed.dept.window, note: 'إعادة توجيه طارئة' });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ status: 'TRANSFERRED', currentDepartment: { id: ctx.seed.dept.window }, currentUser: null });
  });

  it('policy I-1: a window clerk (cancel ALL) can cancel a transaction held anywhere', async () => {
    const t3 = (await register(u.clerk, { citizenId: ctx.seed.citizen.submitter, typeId: ctx.seed.type.finance, subject: 'للإلغاء' })).transaction.id;
    const res = await command(u.clerk, t3, 'cancel', { reason: 'طلب المواطن' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'CANCELLED', closeReason: 'طلب المواطن', currentDepartment: null });
  });
});

describe('role administration and privilege escalation', () => {
  it('only valid, held, anchor-compatible grants can be created', async () => {
    const base = { nameAr: 'دور', description: null, isActive: true };
    const bad = [
      { ...base, code: 'R_SCOPE', anchor: 'NONE', permissions: [{ code: 'transaction.view', scope: 'DEPARTMENT' }] },
      { ...base, code: 'R_GLOBAL', anchor: 'DEPARTMENT', permissions: [{ code: 'user.manage', scope: 'DEPARTMENT' }] },
      { ...base, code: 'R_UNKNOWN', anchor: 'NONE', permissions: [{ code: 'nuclear.launch', scope: 'ALL' }] },
      { ...base, code: 'R_DUP', anchor: 'NONE', permissions: [{ code: 'audit.view', scope: 'ALL' }, { code: 'audit.view', scope: 'ALL' }] },
    ];
    for (const body of bad) {
      const res = await u.admin.post('/roles', body);
      expect({ code: body.code, status: res.status, error: res.body.code }).toEqual({ code: body.code, status: 422, error: 'INVALID_GRANTS' });
    }
    expect(await q(ctx.db.owner, `select code from roles where code like 'R\\_%'`)).toEqual([]);
  });

  it('the ADMIN recovery role and system role identity are protected', async () => {
    expect((await u.admin.patch('/roles/ADMIN', { nameAr: 'x' })).body.code).toBe('PROTECTED_ROLE');
    expect((await u.admin.patch('/roles/DEPT_HEAD', { nameAr: 'اسم جديد' })).body.code).toBe('PROTECTED_ROLE');
    expect((await u.admin.patch('/roles/DEPT_HEAD', { isActive: false })).body.code).toBe('PROTECTED_ROLE');
  });

  it('a delegated user manager cannot create ADMINs, broader roles, or touch the ADMIN account', async () => {
    const hr = await u.admin.post('/roles', { code: 'HR', nameAr: 'الموارد البشرية', description: null, anchor: 'NONE', isActive: true, permissions: [{ code: 'user.manage', scope: 'ALL' }] });
    expect(hr.status).toBe(201);
    expect(hr.body.data.permissions).toEqual([{ code: 'user.manage', scope: 'ALL' }]);
    const created = await u.admin.post('/users', { name: 'موظف الموارد', username: 'hr.user', roleCode: 'HR', departmentId: null, directorateId: null, password: 'Hr-User-Pass-2026' });
    expect(created.status).toBe(201);
    const hrApi = await login(ctx, 'hr.user', 'Hr-User-Pass-2026');
    const mk = (username: string, roleCode: string, departmentId: string | null) => hrApi.post('/users', { name: username, username, roleCode, departmentId, directorateId: null, password: 'Some-Strong-Pass-1' });
    expect((await mk('evil.admin', 'ADMIN', null)).status).toBe(403);
    expect((await mk('evil.clerk', 'WINDOW_CLERK', ctx.seed.dept.window)).status).toBe(403);
    expect((await mk('hr.second', 'HR', null)).status).toBe(201);
    expect((await hrApi.post(`/users/${ctx.seed.user.admin}/disable`, { reason: 'x' })).status).toBe(403);
    expect((await hrApi.post(`/users/${ctx.seed.user.admin}/reset-password`, { password: 'Taken-Over-Pass-1' })).status).toBe(403);
    expect((await hrApi.post('/roles', { code: 'HR2', nameAr: 'x', description: null, anchor: 'NONE', isActive: true, permissions: [] })).status).toBe(403);
    expect((await hrApi.get('/roles')).status).toBe(200); // user.manage ALL may read the role catalog
  });

  it('changing a role\'s grants revokes member sessions and notifies them', async () => {
    const role = await u.admin.post('/roles', { code: 'LEGAL_VIEWER', nameAr: 'مطلع قانوني', description: null, anchor: 'DEPARTMENT', isActive: true, permissions: [{ code: 'transaction.view', scope: 'DEPARTMENT' }] });
    expect(role.status).toBe(201);
    const user = await u.admin.post('/users', { name: 'مطلع', username: 'viewer', roleCode: 'LEGAL_VIEWER', departmentId: ctx.seed.dept.legal, directorateId: null, password: 'Viewer-Pass-2026' });
    expect(user.status).toBe(201);
    const viewer = await login(ctx, 'viewer', 'Viewer-Pass-2026');
    expect((await viewer.get(`/transactions/${txId}`)).status).toBe(200);
    const upd = await u.admin.patch('/roles/LEGAL_VIEWER', { permissions: [{ code: 'dashboard.view', scope: 'DEPARTMENT' }] });
    expect(upd.status).toBe(200);
    expect((await viewer.get('/auth/me')).status).toBe(401);
    const notes = await q(ctx.db.owner, `select type from notifications where recipient_user_id=$1`, [user.body.data.id]);
    expect(notes).toEqual([{ type: 'admin.permissions_changed' }]);
    const viewer2 = await login(ctx, 'viewer', 'Viewer-Pass-2026');
    expect((await viewer2.get(`/transactions/${txId}`)).status).toBe(403); // no transaction.view any more
  });

  it('administrators cannot disable themselves; another ADMIN can, and the target loses all sessions', async () => {
    expect((await u.admin.post(`/users/${ctx.seed.user.admin}/disable`, { reason: 'x' })).body.code).toBe('CANNOT_DISABLE_SELF');
    const second = await u.admin.post('/users', { name: 'مدير ثان', username: 'admin2', roleCode: 'ADMIN', departmentId: null, directorateId: null, password: 'Admin-Two-Pass-26' });
    expect(second.status).toBe(201);
    const a2 = await login(ctx, 'admin2', 'Admin-Two-Pass-26');
    const res = await a2.post(`/users/${ctx.seed.user.admin}/disable`, { reason: 'تدقيق' });
    expect(res.status).toBe(200);
    expect(res.body.data.banned).toBe(true);
    expect((await u.admin.get('/auth/me')).status).toBe(401);
    const back = await a2.post(`/users/${ctx.seed.user.admin}/reactivate`);
    expect(back.body.data.banned).toBe(false);
  });
});
