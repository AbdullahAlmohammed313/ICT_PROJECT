import { Api, command, loginAll, register, startApp, type TestContext } from '../../helpers/test-app';

let ctx: TestContext;
let u: Record<'admin' | 'clerk' | 'legalhead' | 'legalemp' | 'finemp' | 'dirmgr', Api>;
let legalTx: { id: string; trackingNo: string };
let financeTx: { id: string; trackingNo: string };

beforeAll(async () => {
  ctx = await startApp();
  u = await loginAll(ctx, ['admin', 'clerk', 'legalhead', 'legalemp', 'finemp', 'dirmgr']);
  legalTx = (await register(u.clerk, { citizenId: ctx.seed.citizen.owner, typeId: ctx.seed.type.legal, subject: 'استشارة بخصوص عقد' })).transaction;
  financeTx = (await register(u.clerk, { citizenId: ctx.seed.citizen.other, typeId: ctx.seed.type.finance, subject: 'صرف مستحقات' })).transaction;
});
afterAll(async () => { await ctx?.close(); });

const ids = (res: { body: { data: { id: string }[] } }) => res.body.data.map((x) => x.id);

describe('GET /transactions filters, sorting and pagination', () => {
  it('returns the summary shape with pagination metadata', async () => {
    const res = await u.admin.get('/transactions');
    expect(res.status).toBe(200);
    expect(res.body.pagination).toEqual({ page: 1, pageSize: 20, total: 2, totalPages: 1 });
    expect(Object.keys(res.body.data[0]).sort()).toEqual(['citizen', 'closedAt', 'createdAt', 'currentDepartment', 'currentUser', 'id', 'lastEventAt', 'status', 'subject', 'targetDays', 'trackingNo', 'type'].sort());
  });

  it('sorts by tracking number and paginates deterministically', async () => {
    expect(ids(await u.admin.get('/transactions?sort=trackingNo'))).toEqual([legalTx.id, financeTx.id]);
    expect(ids(await u.admin.get('/transactions?sort=-trackingNo'))).toEqual([financeTx.id, legalTx.id]);
    const p2 = await u.admin.get('/transactions?sort=trackingNo&pageSize=1&page=2');
    expect(ids(p2)).toEqual([financeTx.id]);
    expect(p2.body.pagination).toEqual({ page: 2, pageSize: 1, total: 2, totalPages: 2 });
    expect((await u.admin.get('/transactions?page=9')).body.data).toEqual([]);
  });

  it('filters by status, type, department, user and creation window', async () => {
    expect(ids(await u.admin.get(`/transactions?typeId=${ctx.seed.type.finance}`))).toEqual([financeTx.id]);
    expect(ids(await u.admin.get(`/transactions?departmentId=${ctx.seed.dept.legal}`))).toEqual([legalTx.id]);
    expect((await u.admin.get('/transactions?status=COMPLETED')).body.pagination.total).toBe(0);
    const future = new Date(Date.now() + 86400_000).toISOString();
    const past = new Date(Date.now() - 86400_000).toISOString();
    expect((await u.admin.get(`/transactions?createdFrom=${past}&createdTo=${future}`)).body.pagination.total).toBe(2);
    expect((await u.admin.get(`/transactions?createdFrom=${future}`)).body.pagination.total).toBe(0);
  });

  it('rejects invalid filters with 422', async () => {
    for (const qs of ['status=OPEN', 'sort=name', 'pageSize=101', 'page=0', 'typeId=1', 'createdFrom=2026-12-01T00:00:00', `createdFrom=${encodeURIComponent('2026-12-02T00:00:00Z')}&createdTo=${encodeURIComponent('2026-12-01T00:00:00Z')}`, 'overdueClock=elapsed', 'search=' + 'x'.repeat(101)])
      expect({ qs, status: (await u.admin.get(`/transactions?${qs}`)).status }).toEqual({ qs, status: 422 });
  });

  it('names the invalid date field (L-7)', async () => {
    const fields = async (qs: string) => (await u.admin.get(`/transactions?${qs}`)).body.fieldErrors?.map((f: { field: string }) => f.field);
    expect(await fields('createdFrom=2026-12-01T00:00:00')).toEqual(['createdFrom']);
    expect(await fields('createdFrom=2026-12-02T00:00:00Z&createdTo=2026-12-01T00:00:00Z')).toEqual(['createdTo']);
  });

  it('searches tracking number, subject and normalized citizen name; national ID only with private access', async () => {
    expect(ids(await u.admin.get(`/transactions?search=${legalTx.trackingNo.toLowerCase()}`))).toEqual([legalTx.id]);
    expect(ids(await u.admin.get(`/transactions?search=${encodeURIComponent('مستحقات')}`))).toEqual([financeTx.id]);
    expect(ids(await u.admin.get(`/transactions?search=${encodeURIComponent('احمد محمد')}`))).toEqual([legalTx.id]); // matches "أحمد محمد"
    expect(ids(await u.admin.get(`/transactions?search=${encodeURIComponent('احمد')}&sort=trackingNo`))).toEqual([legalTx.id, financeTx.id]); // "أحمد" and "الأحمد"
    expect(ids(await u.clerk.get(`/transactions?search=${ctx.seed.citizenData.owner.nationalId}`))).toEqual([legalTx.id]);
    expect(ids(await u.legalemp.get(`/transactions?search=${ctx.seed.citizenData.owner.nationalId}`))).toEqual([]);
    expect(ids(await u.clerk.get(`/transactions?search=${encodeURIComponent('٠١٢٣٤٥٦٧٨٩٠')}`))).toEqual([legalTx.id]); // Arabic-Indic digits
  });
});

describe('inbox, mine and overdue views', () => {
  it('inbox shows unassigned TRANSFERRED items for the department head only', async () => {
    expect(ids(await u.legalhead.get('/transactions/inbox'))).toEqual([legalTx.id]);
    expect(ids(await u.legalemp.get('/transactions/inbox'))).toEqual([]);
    expect(ids(await u.legalemp.get('/transactions/mine'))).toEqual([]);
    await command(u.legalhead, legalTx.id, 'assign', { userId: ctx.seed.user.legalemp });
    expect(ids(await u.legalemp.get('/transactions/inbox'))).toEqual([legalTx.id]);
    expect(ids(await u.legalemp.get('/transactions/mine'))).toEqual([legalTx.id]);
    expect(ids(await u.legalhead.get('/transactions/inbox'))).toEqual([]);
  });

  it('overdueClock=admin only lists items held by me that exceed the target', async () => {
    expect((await u.legalemp.get('/transactions?overdueClock=admin')).body.pagination.total).toBe(0);
  });
});

describe('option endpoints', () => {
  it('types and departments return the minimal catalog incl. inactive flags', async () => {
    const types = await u.clerk.get('/transactions/options/types');
    expect(types.body.data.map((t: { name: string; isActive: boolean }) => [t.name, t.isActive])).toEqual([['استشارة قانونية', true], ['معاملة مالية', true], ['نوع متوقف', false]]);
    const depts = await u.dirmgr.get('/transactions/options/departments?search=' + encodeURIComponent('الشؤون'));
    expect(depts.body.data.map((d: { name: string }) => d.name)).toEqual(['الشؤون القانونية', 'الشؤون المالية']);
  });

  it('initial assignee options require transaction.create and a department that receives a type', async () => {
    const res = await u.clerk.get(`/transactions/options/assignees?departmentId=${ctx.seed.dept.legal}`);
    expect(res.body.data.map((x: { id: string }) => x.id).sort()).toEqual([ctx.seed.user.legalemp, ctx.seed.user.legalemp2, ctx.seed.user.legalhead].sort());
    expect((await u.clerk.get(`/transactions/options/assignees?departmentId=${ctx.seed.dept.archive}`)).status).toBe(403);
    expect((await u.clerk.get('/transactions/options/assignees')).status).toBe(422);
    expect((await u.legalhead.get(`/transactions/options/assignees?departmentId=${ctx.seed.dept.legal}`)).status).toBe(403);
  });

  it('current-users lists distinct holders inside the read scope', async () => {
    expect((await u.admin.get('/transactions/options/current-users')).body.data).toEqual([{ id: ctx.seed.user.legalemp, name: 'موظف القانونية' }]);
    expect((await u.finemp.get('/transactions/options/current-users')).body.data).toEqual([]);
  });

  it('lifecycle assignee options validate the action and destination', async () => {
    expect((await u.legalemp.get(`/transactions/${legalTx.id}/assignee-options?departmentId=${ctx.seed.dept.legal}&action=delete`)).status).toBe(422);
    expect((await u.legalemp.get(`/transactions/${legalTx.id}/assignee-options?departmentId=${ctx.seed.dept.finance}`)).status).toBe(403); // not received yet
  });
});

describe('citizen transaction history', () => {
  it('is scoped and requires citizen.manage ALL', async () => {
    const res = await u.clerk.get(`/citizens/${ctx.seed.citizen.owner}/transactions`);
    expect(ids(res)).toEqual([legalTx.id]);
    expect((await u.legalemp.get(`/citizens/${ctx.seed.citizen.owner}/transactions`)).status).toBe(403);
    expect((await u.clerk.get('/citizens/00000000-0000-4000-8000-000000000009/transactions')).status).toBe(404);
  });
});
