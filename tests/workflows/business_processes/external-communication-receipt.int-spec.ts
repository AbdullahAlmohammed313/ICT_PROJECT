import { randomBytes, randomUUID } from 'node:crypto';
import { Api, command, loginAll, q, register, startApp, type TestContext } from '../../helpers/test-app';

let ctx: TestContext;
let u: Record<'admin' | 'clerk' | 'legalhead' | 'legalemp' | 'finemp' | 'dirmgr', Api>;
let id: string;
let token: string;
const pub = () => new Api(ctx.server, null, null, null);
const version = async (txId = id) => (await u.admin.get(`/transactions/${txId}`)).body.data.lastEventAt as string;

beforeAll(async () => {
  ctx = await startApp();
  u = await loginAll(ctx, ['admin', 'clerk', 'legalhead', 'legalemp', 'finemp', 'dirmgr']);
  const r = await register(u.clerk, { citizenId: ctx.seed.citizen.owner, typeId: ctx.seed.type.legal, subject: 'موضوع سري للمواطن' });
  id = r.transaction.id;
  token = r.receipt.trackingToken;
  await command(u.legalhead, id, 'receive');
});
afterAll(async () => { await ctx?.close(); });

describe('external transfers', () => {
  it('reports available external actions per actor', async () => {
    expect((await u.legalhead.get(`/transactions/${id}/external-actions`)).body.data).toEqual({ send: true, return: false });
    expect((await u.legalemp.get(`/transactions/${id}/external-actions`)).body.data).toEqual({ send: false, return: false });
    expect((await u.legalhead.get('/external-entities/options')).body.data).toEqual([{ id: ctx.seed.externalEntity, name: 'المحكمة الابتدائية' }]);
    expect((await u.dirmgr.get('/external-entities/options')).status).toBe(403);
  });

  it('rejects an unknown entity and validates the body', async () => {
    expect((await u.legalhead.post(`/transactions/${id}/send-external`, { expectedLastEventAt: await version(), externalEntityId: randomUUID(), reason: 'إحالة' })).body.code).toBe('INACTIVE_DESTINATION');
    expect((await u.legalhead.post(`/transactions/${id}/send-external`, { expectedLastEventAt: await version(), externalEntityId: ctx.seed.externalEntity, reason: '' })).status).toBe(422);
  });

  it('sends it out: AT_EXTERNAL, internal responsibility kept, creator notified', async () => {
    const res = await u.legalhead.post(`/transactions/${id}/send-external`, { expectedLastEventAt: await version(), externalEntityId: ctx.seed.externalEntity, reason: 'رأي المحكمة', referenceNo: 'ك/12', location: 'مكتب 3' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'AT_EXTERNAL', currentUser: { id: ctx.seed.user.legalhead } });
    expect(await q(ctx.db.owner, `select count(*)::int n from assignments where transaction_id=$1 and ended_at is null`, [id])).toEqual([{ n: 1 }]);
    expect(await q(ctx.db.owner, `select recipient_user_id from notifications where transaction_id=$1 and type='transaction.external_sent'`, [id])).toEqual([{ recipient_user_id: ctx.seed.user.clerk }]);
    expect((await u.legalhead.get(`/transactions/${id}/external-actions`)).body.data).toEqual({ send: false, return: true });
  });

  it('blocks cancellation while external and deactivating the entity with an open transfer', async () => {
    expect((await command(u.clerk, id, 'cancel', { reason: 'إلغاء' })).body.code).toBe('INVALID_TRANSITION');
    expect((await u.admin.patch(`/external-entities/${ctx.seed.externalEntity}`, { isActive: false })).body.code).toBe('ACTIVE_DEPENDENCIES');
  });

  it('lists transfers within scope', async () => {
    const list = await u.admin.get('/external-transfers');
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ transactionId: id, entityName: 'المحكمة الابتدائية', referenceNo: 'ك/12', location: 'مكتب 3', internalOwnerName: 'رئيس القانونية', returnedAt: null });
    expect((await u.admin.get(`/external-transfers/${list.body.data[0].id}`)).body.data.id).toBe(list.body.data[0].id);
    expect((await u.legalemp.get(`/transactions/${id}/external-transfers`)).body.pagination.total).toBe(1);
    expect((await u.finemp.get('/external-transfers')).body.pagination.total).toBe(0);
    expect((await u.finemp.get(`/external-transfers/${list.body.data[0].id}`)).status).toBe(404);
  });

  it('only the internal owner can record the return', async () => {
    expect((await u.legalemp.post(`/transactions/${id}/return-external`, { expectedLastEventAt: await version() })).status).toBe(404);
    const res = await u.legalhead.post(`/transactions/${id}/return-external`, { expectedLastEventAt: await version(), note: 'عاد مع الرأي' });
    expect(res.body.data.status).toBe('IN_PROGRESS');
    expect(await q(ctx.db.owner, `select return_note, returned_by from external_transfers where transaction_id=$1`, [id])).toEqual([{ return_note: 'عاد مع الرأي', returned_by: ctx.seed.user.legalhead }]);
    const time = await u.admin.get(`/transactions/${id}/time-summary`);
    expect(time.body.data.externalSeconds).toBeGreaterThanOrEqual(0);
    expect(time.body.data.adminSeconds).toBeLessThanOrEqual(time.body.data.activeElapsedSeconds - time.body.data.externalSeconds);
  });
});

describe('communications log', () => {
  it('shows contact numbers only to actors with communication.log in the current scope', async () => {
    expect((await u.legalhead.get(`/transactions/${id}/communication-actions`)).body.data).toEqual({ canLog: true, contacts: { phone: '0912345678', whatsapp: '0998765432' } });
    expect((await u.legalemp.get(`/transactions/${id}/communication-actions`)).body.data).toEqual({ canLog: false, contacts: { phone: null, whatsapp: null } });
    expect((await u.finemp.get(`/transactions/${id}/communication-actions`)).status).toBe(404);
  });

  it('validates channel/outcome pairs', async () => {
    expect((await u.legalhead.post(`/transactions/${id}/communications`, { channel: 'SMS', outcome: 'REACHED' })).body.code).toBe('INVALID_COMMUNICATION_OUTCOME');
    expect((await u.legalhead.post(`/transactions/${id}/communications`, { channel: 'FAX', outcome: 'REACHED' })).status).toBe(422);
    expect((await u.legalhead.post(`/transactions/${id}/communications`, { channel: 'PHONE', outcome: 'REACHED', note: 'x'.repeat(1001) })).status).toBe(422);
  });

  it('logs an attempt with a contact snapshot, an event and a PII-free audit row', async () => {
    const before = await version();
    const res = await u.legalhead.post(`/transactions/${id}/communications`, { channel: 'WHATSAPP', outcome: 'WHATSAPP_OPENED', note: ' أبلغ بالحضور ' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ channel: 'WHATSAPP', outcome: 'WHATSAPP_OPENED', contactValue: '0998765432', note: 'أبلغ بالحضور', actorName: 'رئيس القانونية' });
    expect(new Date(await version()).getTime()).toBeGreaterThan(new Date(before).getTime());
    const ev = await q<{ details: { channel: string } }>(ctx.db.owner, `select details from transaction_events where transaction_id=$1 and type='COMMUNICATION_LOGGED'`, [id]);
    expect(ev[0].details).toMatchObject({ channel: 'WHATSAPP', outcome: 'WHATSAPP_OPENED', communicationId: res.body.data.id });
    const audit = await q<{ after: object }>(ctx.db.owner, `select after from audit_logs where action='communication.log'`);
    expect(audit[0].after).toEqual({ channel: 'WHATSAPP', outcome: 'WHATSAPP_OPENED', contactRecorded: true });
    const inPerson = await u.legalhead.post(`/transactions/${id}/communications`, { channel: 'IN_PERSON', outcome: 'REACHED' });
    expect(inPerson.body.data.contactValue).toBeNull();
  });

  it('hides the contact value in the history for readers without write scope; outsiders cannot log', async () => {
    expect((await u.legalhead.get(`/transactions/${id}/communications`)).body.data.map((c: { contactValue: string | null }) => c.contactValue)).toEqual([null, '0998765432']);
    expect((await u.legalemp.get(`/transactions/${id}/communications`)).body.data.map((c: { contactValue: string | null }) => c.contactValue)).toEqual([null, null]);
    expect((await u.legalemp.post(`/transactions/${id}/communications`, { channel: 'PHONE', outcome: 'NO_ANSWER' })).status).toBe(404);
  });
});

describe('receipt reissue / tracking revoke and public tracking', () => {
  it('public tracking returns only the allowlisted projection', async () => {
    const res = await pub().post('/public/tracking', { token });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store, private');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(Object.keys(res.body.data).sort()).toEqual(['closedAt', 'createdAt', 'currentDepartmentName', 'history', 'historyTruncated', 'lastEventAt', 'missingDocuments', 'missingTruncated', 'status', 'trackingNo', 'typeName']);
    const text = JSON.stringify(res.body);
    for (const secret of ['أحمد', '01234567890', '0912345678', 'موضوع سري', 'رأي المحكمة', 'مكتب 3', 'رئيس القانونية', id, ctx.seed.user.legalhead]) expect(text).not.toContain(secret);
    expect(res.body.data.history.map((h: { type: string }) => h.type)).not.toContain('COMMUNICATION_LOGGED');
    expect(res.body.data.history.every((h: object) => Object.keys(h).sort().join() === 'departmentName,occurredAt,status,type')).toBe(true);
    expect(await q(ctx.db.owner, `select use_count from citizen_access_tokens where transaction_id=$1`, [id])).toEqual([{ use_count: 1 }]);
  });

  it('rejects malformed, non-canonical, unknown and expired tokens without distinguishing them', async () => {
    expect((await pub().post('/public/tracking', { token: 'short' })).status).toBe(422);
    const nonCanonical = 'A'.repeat(42) + 'B';
    const unknown = randomBytes(32).toString('base64url');
    const bodies: string[] = [];
    for (const t of [nonCanonical, unknown]) {
      const res = await pub().post('/public/tracking', { token: t });
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('TRACKING_LINK_INVALID');
      bodies.push(res.body.message);
    }
    expect(new Set(bodies).size).toBe(1);
  });

  it('reissue needs access_token.issue and the current version, revokes the old token and returns a new one once', async () => {
    expect((await u.legalhead.post(`/transactions/${id}/receipt/reissue`, { expectedLastEventAt: await version() })).status).toBe(403);
    expect((await u.clerk.post(`/transactions/${id}/receipt/reissue`, { expectedLastEventAt: '2020-01-01T00:00:00Z' })).body.code).toBe('STALE_TRANSACTION');
    const res = await u.clerk.post(`/transactions/${id}/receipt/reissue`, { expectedLastEventAt: await version() });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const fresh = res.body.data.receipt.trackingToken;
    expect(fresh).not.toBe(token);
    expect((await pub().post('/public/tracking', { token })).status).toBe(404);
    expect((await pub().post('/public/tracking', { token: fresh })).status).toBe(200);
    expect(await q(ctx.db.owner, `select count(*)::int n from citizen_access_tokens where transaction_id=$1 and revoked_at is null`, [id])).toEqual([{ n: 1 }]);
    token = fresh;
  });

  it('an expired token stops working', async () => {
    await q(ctx.db.owner, `update citizen_access_tokens set issued_at=issued_at-interval '40 days', expires_at=now()-interval '1 second' where transaction_id=$1 and revoked_at is null`, [id]);
    expect((await pub().post('/public/tracking', { token })).status).toBe(404);
  });

  it('revoke needs a reason, works once, then reports NO_ACTIVE_TRACKING_TOKEN', async () => {
    expect((await u.clerk.post(`/transactions/${id}/tracking/revoke`, { expectedLastEventAt: await version() })).status).toBe(422);
    const ok = await u.clerk.post(`/transactions/${id}/tracking/revoke`, { expectedLastEventAt: await version(), reason: 'فقدان الوصل' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.id).toBe(id);
    const again = await u.clerk.post(`/transactions/${id}/tracking/revoke`, { expectedLastEventAt: await version(), reason: 'مرة أخرى' });
    expect(again.body.code).toBe('NO_ACTIVE_TRACKING_TOKEN');
    const types = (await q<{ type: string }>(ctx.db.owner, `select type from transaction_events where transaction_id=$1 and type::text like 'ACCESS_TOKEN%' order by id`, [id])).map((e) => e.type);
    expect(types).toEqual(['ACCESS_TOKEN_ISSUED', 'ACCESS_TOKEN_REVOKED', 'ACCESS_TOKEN_ISSUED', 'ACCESS_TOKEN_REVOKED']);
  });
});

describe('document requests (legacy rows; creation endpoints were removed — H-1)', () => {
  let t2: string;
  let requestId: string;
  beforeAll(async () => {
    t2 = (await register(u.clerk, { citizenId: ctx.seed.citizen.other, typeId: ctx.seed.type.legal, subject: 'نواقص' })).transaction.id;
    await command(u.legalhead, t2, 'receive');
    await command(u.legalhead, t2, 'wait-citizen', { reason: 'نقص وثائق' });
    requestId = randomUUID();
    await q(ctx.db.owner, `insert into document_requests (id, transaction_id, message, requested_by, requested_at) values ($1,$2,'يرجى إحضار صورة الهوية',$3,clock_timestamp())`, [requestId, t2, ctx.seed.user.legalhead]);
    await q(ctx.db.owner, `insert into requested_documents (request_id, document_type_id, title_snapshot, is_mandatory) values ($1,$2,'صورة الهوية',true)`, [requestId, ctx.seed.docType]);
    await q(ctx.db.owner, `insert into citizen_access_tokens (purpose, transaction_id, citizen_id, document_request_id, token_hash, issued_by, issued_at, expires_at) values ('UPLOAD',$1,$2,$3,$4,$5,clock_timestamp(),clock_timestamp()+interval '1 day')`, [t2, ctx.seed.citizen.other, requestId, randomBytes(32), ctx.seed.user.legalhead]);
  });

  it('an open request blocks resume/close-type commands (409 OPEN_DOCUMENT_REQUEST)', async () => {
    expect((await command(u.legalhead, t2, 'resume')).body.code).toBe('OPEN_DOCUMENT_REQUEST');
    expect((await u.legalhead.get(`/transactions/${t2}/actions`)).body.data).not.toContain('resume');
  });

  it('list and detail are scoped; management flags reflect the holder', async () => {
    expect((await u.legalhead.get('/document-requests')).body.data.map((r: { id: string }) => r.id)).toEqual([requestId]);
    expect((await u.finemp.get('/document-requests')).body.pagination.total).toBe(0);
    expect((await u.legalemp.get(`/transactions/${t2}/document-requests`)).body.pagination.total).toBe(1);
    const detail = await u.legalhead.get(`/document-requests/${requestId}`);
    expect(detail.body.data).toMatchObject({ id: requestId, status: 'OPEN', transactionStatus: 'WAITING_CITIZEN', canManage: true, canReview: false, canDownload: false, items: [{ title: 'صورة الهوية', mandatory: true, status: 'PENDING', allowedMimeTypes: null, maxSizeBytes: null }] });
    expect((await u.legalemp.get(`/document-requests/${requestId}`)).body.data.canManage).toBe(false);
    expect((await u.finemp.get(`/document-requests/${requestId}`)).status).toBe(404);
  });

  it('cancel needs the holder and a reason; it revokes upload links and resumes processing', async () => {
    const v = await version(t2);
    expect((await u.legalemp.post(`/document-requests/${requestId}/cancel`, { expectedLastEventAt: v, reason: 'x' })).status).toBe(404);
    expect((await u.legalhead.post(`/document-requests/${requestId}/cancel`, { expectedLastEventAt: v })).status).toBe(422);
    const res = await u.legalhead.post(`/document-requests/${requestId}/cancel`, { expectedLastEventAt: v, reason: 'أحضر الوثائق شخصياً' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ id: requestId, uploadLink: null });
    expect(await q(ctx.db.owner, `select status, closed_by from document_requests where id=$1`, [requestId])).toEqual([{ status: 'CANCELLED', closed_by: ctx.seed.user.legalhead }]);
    expect(await q(ctx.db.owner, `select count(*)::int n from citizen_access_tokens where document_request_id=$1 and revoked_at is null`, [requestId])).toEqual([{ n: 0 }]);
    expect((await u.admin.get(`/transactions/${t2}`)).body.data.status).toBe('IN_PROGRESS');
    expect((await u.legalhead.post(`/document-requests/${requestId}/cancel`, { expectedLastEventAt: await version(t2), reason: 'x' })).body.code).toBe('INVALID_TRANSITION');
  });
});

describe('public tracking rate limit (single process)', () => {
  it('returns 429 after 60 requests per minute from one IP', async () => {
    let first429 = -1;
    for (let i = 0; i < 65 && first429 < 0; i++) if ((await pub().post('/public/tracking', { token: randomBytes(32).toString('base64url') })).status === 429) first429 = i;
    expect(first429).toBeGreaterThan(40); // earlier tests in this file already used part of the minute's budget
    expect(first429).toBeLessThan(61);
  });
});
