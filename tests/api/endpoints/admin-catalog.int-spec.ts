import { randomUUID } from 'node:crypto';
import { Api, loginAll, q, register, startApp, type TestContext } from '../../helpers/test-app';

let ctx: TestContext;
let u: Record<'admin' | 'clerk' | 'legalhead', Api>;
beforeAll(async () => {
  ctx = await startApp();
  u = await loginAll(ctx, ['admin', 'clerk', 'legalhead']);
});
afterAll(async () => { await ctx?.close(); });

const names = (res: { body: { data: { name: string }[] } }) => res.body.data.map((x) => x.name);

describe('directorates', () => {
  let created: string;
  it('lists, searches and paginates', async () => {
    const res = await u.admin.get('/directorates');
    expect(names(res)).toEqual(['مديرية الخدمات', 'مديرية المالية']);
    expect(res.body.pagination.total).toBe(2);
    expect(names(await u.admin.get('/directorates?search=' + encodeURIComponent('المالية')))).toEqual(['مديرية المالية']);
  });
  it('creates (201) with audit, rejects duplicates (409) and invalid bodies (422)', async () => {
    const res = await u.admin.post('/directorates', { name: '  مديرية التخطيط  ', isActive: true });
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ id: expect.any(String), name: 'مديرية التخطيط', isActive: true });
    created = res.body.data.id;
    expect((await u.admin.post('/directorates', { name: 'مديرية التخطيط', isActive: true })).body).toMatchObject({ statusCode: 409, code: 'DUPLICATE_RECORD' });
    expect((await u.admin.post('/directorates', { name: '', isActive: 'yes' })).status).toBe(422);
    expect(await q(ctx.db.owner, `select action from audit_logs where entity_id=$1`, [created])).toEqual([{ action: 'directorate.create' }]);
  });
  it('get: 404 for unknown, 400 for malformed id; empty patch is a no-op', async () => {
    expect((await u.admin.get(`/directorates/${randomUUID()}`)).status).toBe(404);
    expect((await u.admin.get('/directorates/not-a-uuid')).status).toBe(400);
    expect((await u.admin.patch(`/directorates/${created}`, {})).body.data.name).toBe('مديرية التخطيط');
    expect(await q(ctx.db.owner, `select count(*)::int n from audit_logs where entity_id=$1`, [created])).toEqual([{ n: 1 }]);
  });
  it('deactivation is blocked by active departments, allowed when empty (before/after audited)', async () => {
    expect((await u.admin.patch(`/directorates/${ctx.seed.dir.services}`, { isActive: false })).body.code).toBe('ACTIVE_DEPENDENCIES');
    const ok = await u.admin.patch(`/directorates/${created}`, { isActive: false });
    expect(ok.body.data.isActive).toBe(false);
    expect(await q(ctx.db.owner, `select before->>'isActive' b, after->>'isActive' a from audit_logs where entity_id=$1 and action='directorate.update'`, [created])).toEqual([{ b: 'true', a: 'false' }]);
  });
});

describe('departments', () => {
  it('filters by directorate and enforces structural rules', async () => {
    expect(names(await u.admin.get(`/departments?directorateId=${ctx.seed.dir.finance}`))).toEqual(['الشؤون المالية']);
    const base = { directorateId: ctx.seed.dir.services, headUserId: null, isSingleWindow: false, isActive: true };
    expect((await u.admin.post('/departments', { ...base, name: 'قسم', headUserId: ctx.seed.user.legalemp })).body.code).toBe('INVALID_DEPARTMENT_HEAD');
    expect((await u.admin.post('/departments', { ...base, name: 'نافذة ثانية', isSingleWindow: true })).body.code).toBe('DUPLICATE_RECORD');
    expect((await u.admin.post('/departments', { ...base, name: 'الشؤون القانونية' })).body.code).toBe('DUPLICATE_RECORD');
    const inactiveDir = (await u.admin.post('/directorates', { name: 'مديرية متوقفة', isActive: false })).body.data.id;
    expect((await u.admin.post('/departments', { ...base, name: 'قسم تابع', directorateId: inactiveDir })).body.code).toBe('INACTIVE_DESTINATION');
    expect((await u.admin.post('/departments', { ...base, name: 'قسم الديوان' })).status).toBe(201);
  });
  it('head must be an eligible member; deactivation is blocked by members/types/head', async () => {
    expect((await u.admin.patch(`/departments/${ctx.seed.dept.legal}`, { headUserId: ctx.seed.user.finemp })).body.code).toBe('INVALID_DEPARTMENT_HEAD');
    expect((await u.admin.patch(`/departments/${ctx.seed.dept.legal}`, { headUserId: ctx.seed.user.legalemp })).status).toBe(200);
    expect((await u.admin.patch(`/departments/${ctx.seed.dept.legal}`, { headUserId: ctx.seed.user.legalhead })).status).toBe(200);
    expect((await u.admin.patch(`/departments/${ctx.seed.dept.legal}`, { isActive: false })).body.code).toBe('ACTIVE_DEPENDENCIES');
    expect((await u.admin.patch(`/departments/${ctx.seed.dept.window}`, { isSingleWindow: false })).body.code).toBe('ACTIVE_DEPENDENCIES');
    expect((await u.admin.patch(`/departments/${ctx.seed.dept.archive}`, { isActive: false })).body.data.isActive).toBe(false);
  });
  it('the head cannot be removed while unassigned transfers wait in the queue', async () => {
    await register(u.clerk, { citizenId: ctx.seed.citizen.owner, typeId: ctx.seed.type.legal, subject: 'في الطابور' });
    expect((await u.admin.patch(`/departments/${ctx.seed.dept.legal}`, { headUserId: null })).body.code).toBe('ACTIVE_DEPENDENCIES');
  });
});

describe('transaction types and requirements', () => {
  let typeId: string;
  it('validates SLA days and destination; creates and updates', async () => {
    const base = { name: 'طلب ترخيص', description: null, targetDays: 10, initialDepartmentId: ctx.seed.dept.legal, isActive: true };
    expect((await u.admin.post('/transaction-types', { ...base, targetDays: 0 })).status).toBe(422);
    expect((await u.admin.post('/transaction-types', { ...base, targetDays: 3651 })).status).toBe(422);
    expect((await u.admin.post('/transaction-types', { ...base, initialDepartmentId: ctx.seed.dept.archive })).body.code).toBe('INACTIVE_DESTINATION');
    const res = await u.admin.post('/transaction-types', base);
    expect(res.status).toBe(201);
    typeId = res.body.data.id;
    expect((await u.admin.post('/transaction-types', base)).body.code).toBe('DUPLICATE_RECORD');
    expect((await u.admin.patch(`/transaction-types/${typeId}`, { targetDays: 7 })).body.data.targetDays).toBe(7);
    expect(names(await u.admin.get('/transaction-types?search=' + encodeURIComponent('ترخيص')))).toEqual(['طلب ترخيص']);
  });
  it('document types validate MIME list and size', async () => {
    const base = { name: 'شهادة', description: null, allowedMimeTypes: ['application/pdf'], maxSizeBytes: 1000, isActive: true };
    expect((await u.admin.post('/document-types', { ...base, allowedMimeTypes: ['image/gif'] })).status).toBe(422);
    expect((await u.admin.post('/document-types', { ...base, allowedMimeTypes: ['image/png', 'image/png'] })).status).toBe(422);
    expect((await u.admin.post('/document-types', { ...base, allowedMimeTypes: [] })).status).toBe(422);
    expect((await u.admin.post('/document-types', { ...base, maxSizeBytes: 104857601 })).status).toBe(422);
    expect((await u.admin.post('/document-types', base)).status).toBe(201);
  });
  it('requirements are replaced atomically and validated', async () => {
    expect((await u.admin.put(`/transaction-types/${typeId}/requirements`, [{ documentTypeId: ctx.seed.docType, isMandatory: true, notes: null, sortOrder: 1 }, { documentTypeId: ctx.seed.docType, isMandatory: false, notes: null, sortOrder: 2 }])).body.code).toBe('INVALID_REQUIREMENTS');
    expect((await u.admin.put(`/transaction-types/${typeId}/requirements`, [{ documentTypeId: randomUUID(), isMandatory: true, notes: null, sortOrder: 1 }])).body.code).toBe('INACTIVE_DESTINATION');
    expect((await u.admin.put(`/transaction-types/${typeId}/requirements`, { documentTypeId: ctx.seed.docType })).status).toBe(422);
    expect((await u.admin.put(`/transaction-types/${typeId}/requirements`, [{ documentTypeId: ctx.seed.docType, isMandatory: true, notes: null, sortOrder: 1, extra: 1 }])).status).toBe(422);
    const bad = async (body: unknown) => (await u.admin.put(`/transaction-types/${typeId}/requirements`, body)).body.fieldErrors?.map((f: { field: string }) => f.field);
    expect(await bad({ documentTypeId: ctx.seed.docType })).toEqual(['_form']);
    expect(await bad([{ documentTypeId: 'x', isMandatory: true, notes: null, sortOrder: 1 }])).toEqual(['documentTypeId']);
    const ok = await u.admin.put(`/transaction-types/${typeId}/requirements`, [{ documentTypeId: ctx.seed.docType, isMandatory: true, notes: 'أصل وصورة', sortOrder: 1 }]);
    expect(ok.status).toBe(200);
    expect(ok.body.data).toEqual([{ documentTypeId: ctx.seed.docType, isMandatory: true, notes: 'أصل وصورة', sortOrder: 1 }]);
    expect((await u.admin.get(`/transaction-types/${typeId}/requirements`)).body.data).toEqual(ok.body.data);
    expect((await u.admin.patch(`/document-types/${ctx.seed.docType}`, { isActive: false })).body.code).toBe('ACTIVE_DEPENDENCIES');
  });
  it('removal without the migration-0007 DELETE grant fails closed with 503 and keeps the old list', async () => {
    await q(ctx.db.owner, 'REVOKE DELETE ON type_requirements FROM masar_app');
    const res = await u.admin.put(`/transaction-types/${typeId}/requirements`, []);
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('REQUIREMENT_DELETE_UNAVAILABLE');
    expect(await q(ctx.db.owner, `select count(*)::int n from type_requirements where transaction_type_id=$1`, [typeId])).toEqual([{ n: 1 }]);
    await q(ctx.db.owner, 'GRANT DELETE ON type_requirements TO masar_app');
    expect((await u.admin.put(`/transaction-types/${typeId}/requirements`, [])).body.data).toEqual([]);
  });
});

describe('external entities, permissions and roles catalogs', () => {
  it('external entities CRUD', async () => {
    const res = await u.admin.post('/external-entities', { name: 'وزارة العدل', kind: null, contactInfo: '011-000', isActive: true });
    expect(res.status).toBe(201);
    expect((await u.admin.post('/external-entities', { name: 'وزارة العدل', kind: null, contactInfo: null, isActive: true })).body.code).toBe('DUPLICATE_RECORD');
    expect((await u.admin.patch(`/external-entities/${res.body.data.id}`, { isActive: false })).body.data.isActive).toBe(false);
    expect((await u.admin.get(`/external-entities/${res.body.data.id}`)).body.data.contactInfo).toBe('011-000');
    expect((await u.clerk.get('/external-entities')).status).toBe(403);
  });
  it('permission catalog has the 29 seeded permissions', async () => {
    const res = await u.admin.get('/permissions?pageSize=100');
    expect(res.body.pagination.total).toBe(29);
    expect((await u.admin.get('/permissions?search=audit')).body.data.map((p: { code: string }) => p.code)).toEqual(['audit.view']);
  });
  it('role catalog exposes grants; unknown role is 404', async () => {
    const roles = await u.admin.get('/roles');
    expect(roles.body.data.map((r: { code: string }) => r.code).sort()).toEqual(['ADMIN', 'DEPT_EMPLOYEE', 'DEPT_HEAD', 'DIRECTORATE_MANAGER', 'WINDOW_CLERK']);
    expect((await u.admin.get('/roles/ADMIN')).body.data.permissions).toHaveLength(29);
    expect((await u.admin.get('/roles/NOPE')).status).toBe(404);
  });
});
