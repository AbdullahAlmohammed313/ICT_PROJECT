/**
 * End-to-end backend workflow: register → assign → receive → wait/resume → note →
 * transfer → return to window → complete → reopen → transfer back, verifying
 * every response and the final database state, including projection rebuild.
 */
import { createHash } from 'node:crypto';
import { projectEvents, type ProjectionEvent } from '../../../src/database/projections/projection';
import { Api, command, loginAll, q, register, startApp, type TestContext } from '../../helpers/test-app';

let ctx: TestContext;
let u: Record<'clerk' | 'winhead' | 'legalhead' | 'legalemp' | 'finhead' | 'finemp' | 'dirmgr' | 'admin', Api>;
let id: string;
let token: string;
const idOf = (o: { id: string | null } | null | undefined) => o?.id ?? null;

beforeAll(async () => {
  ctx = await startApp();
  u = await loginAll(ctx, ['clerk', 'winhead', 'legalhead', 'legalemp', 'finhead', 'finemp', 'dirmgr', 'admin']);
});
afterAll(async () => { await ctx?.close(); });

describe('full transaction lifecycle', () => {
  it('1. registration routes to the initial department queue and writes every row atomically', async () => {
    const res = await u.clerk.post('/transactions', { citizenId: ctx.seed.citizen.owner, typeId: ctx.seed.type.legal, subject: '  طلب استشارة قانونية  ', description: 'تفاصيل' });
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    const { transaction: t, receipt } = res.body.data;
    id = t.id;
    token = receipt.trackingToken;
    const year = new Date().getUTCFullYear();
    expect(t.trackingNo).toMatch(new RegExp(`^HMS-(${year}|${year + 1})-000001$`));
    expect(t).toMatchObject({ subject: 'طلب استشارة قانونية', status: 'TRANSFERRED', targetDays: 5, reopenCount: 0, description: 'تفاصيل', submitterCitizenId: null, closeReason: null, citizen: { id: ctx.seed.citizen.owner, fullName: 'أحمد محمد العلي' }, type: { id: ctx.seed.type.legal } });
    expect(idOf(t.currentDepartment)).toBe(ctx.seed.dept.legal);
    expect(idOf(t.currentUser)).toBeNull();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const ttl = new Date(receipt.expiresAt).getTime() - new Date(t.createdAt).getTime();
    expect(ttl).toBe(30 * 86400_000);

    const events = await q<{ type: string; to_status: string | null }>(ctx.db.owner, `select type, to_status from transaction_events where transaction_id=$1 order by id`, [id]);
    expect(events).toEqual([{ type: 'CREATED', to_status: 'NEW' }, { type: 'TRANSFERRED', to_status: 'TRANSFERRED' }, { type: 'ACCESS_TOKEN_ISSUED', to_status: null }]);
    const tokens = await q<{ token_hash: Buffer; purpose: string; revoked_at: Date | null }>(ctx.db.owner, `select token_hash, purpose, revoked_at from citizen_access_tokens where transaction_id=$1`, [id]);
    expect(tokens).toHaveLength(1);
    expect(tokens[0].token_hash.equals(createHash('sha256').update(Buffer.from(token, 'base64url')).digest())).toBe(true);
    expect(await q(ctx.db.owner, `select status, ended_at is not null as closed from status_intervals where transaction_id=$1 order by id`, [id])).toEqual([{ status: 'NEW', closed: true }, { status: 'TRANSFERRED', closed: false }]);
    expect(await q(ctx.db.owner, `select recipient_user_id, type from notifications where transaction_id=$1`, [id])).toEqual([{ recipient_user_id: ctx.seed.user.legalhead, type: 'transaction.awaiting_assignment' }]);
    expect(await q(ctx.db.owner, `select count from daily_transaction_counters where citizen_id=$1 and role='OWNER'`, [ctx.seed.citizen.owner])).toEqual([{ count: 1 }]);
    expect(await q(ctx.db.owner, `select action from audit_logs where entity_id=$1`, [id])).toEqual([{ action: 'transaction.create' }]);
  });

  it('2. the head sees it in the inbox and assigns it to an employee', async () => {
    const inbox = await u.legalhead.get('/transactions/inbox');
    expect(inbox.body.data.map((x: { id: string }) => x.id)).toEqual([id]);
    const opts = await u.legalhead.get(`/transactions/${id}/assignee-options?departmentId=${ctx.seed.dept.legal}&action=assign`);
    expect(opts.body.data.map((x: { id: string }) => x.id).sort()).toEqual([ctx.seed.user.legalemp, ctx.seed.user.legalemp2, ctx.seed.user.legalhead].sort());
    const res = await command(u.legalhead, id, 'assign', { userId: ctx.seed.user.legalemp });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('TRANSFERRED');
    expect(idOf(res.body.data.currentUser)).toBe(ctx.seed.user.legalemp);
    expect(await q(ctx.db.owner, `select type from notifications where recipient_user_id=$1 and transaction_id=$2`, [ctx.seed.user.legalemp, id])).toEqual([{ type: 'transaction.assigned' }]);
  });

  it('3. a stale version is rejected with 409 STALE_TRANSACTION and changes nothing', async () => {
    const before = await q(ctx.db.owner, `select count(*)::int n from transaction_events where transaction_id=$1`, [id]);
    const res = await u.legalemp.post(`/transactions/${id}/receive`, { expectedLastEventAt: '2020-01-01T00:00:00.000Z' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('STALE_TRANSACTION');
    expect(await q(ctx.db.owner, `select count(*)::int n from transaction_events where transaction_id=$1`, [id])).toEqual(before);
    const bad = await u.legalemp.post(`/transactions/${id}/receive`, { expectedLastEventAt: '2026-12-19 10:00' });
    expect(bad.status).toBe(422);
  });

  it('4. the assignee receives it (IN_PROGRESS) and the assigning head is notified', async () => {
    const res = await command(u.legalemp, id, 'receive', { note: 'تم الاستلام' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('IN_PROGRESS');
    expect(await q(ctx.db.owner, `select type from notifications where recipient_user_id=$1 and transaction_id=$2 order by created_at`, [ctx.seed.user.legalhead, id])).toEqual([{ type: 'transaction.awaiting_assignment' }, { type: 'transaction.received' }]);
    const mine = await u.legalemp.get('/transactions/mine');
    expect(mine.body.data.map((x: { id: string }) => x.id)).toEqual([id]);
    const actions = await u.legalemp.get(`/transactions/${id}/actions`);
    expect(actions.body.data).toEqual(['finish-and-transfer', 'return', 'wait-citizen', 'reject', 'notes']);
  });

  it('5. wait-citizen requires a reason; resume returns to IN_PROGRESS', async () => {
    expect((await command(u.legalemp, id, 'wait-citizen')).status).toBe(422);
    const wait = await command(u.legalemp, id, 'wait-citizen', { reason: 'نقص وثيقة' });
    expect(wait.body.data.status).toBe('WAITING_CITIZEN');
    expect((await u.legalemp.get(`/transactions/${id}/actions`)).body.data).toEqual(['resume', 'notes']);
    const resume = await command(u.legalemp, id, 'resume');
    expect(resume.body.data.status).toBe('IN_PROGRESS');
  });

  it('6. notes are recorded without a status change; completion outside the single window is invalid', async () => {
    const before = (await u.legalemp.get(`/transactions/${id}`)).body.data;
    const note = await command(u.legalemp, id, 'notes', { note: 'ملاحظة داخلية' });
    expect(note.status).toBe(200);
    expect(note.body.data.status).toBe('IN_PROGRESS');
    expect(new Date(note.body.data.lastEventAt).getTime()).toBeGreaterThan(new Date(before.lastEventAt).getTime());
    const events = await u.legalemp.get(`/transactions/${id}/events?eventType=NOTE_ADDED`);
    expect(events.body.pagination.total).toBe(1);
    expect(events.body.data[0]).toMatchObject({ type: 'NOTE_ADDED', note: 'ملاحظة داخلية', actorName: 'موظف القانونية', id: expect.any(String) });
    expect((await command(u.legalhead, id, 'close')).status).toBe(403); // head holds no transaction.complete
  });

  it('7. finish-and-transfer moves it to another department and user', async () => {
    const options = await u.legalemp.get(`/transactions/${id}/assignee-options?departmentId=${ctx.seed.dept.finance}&action=finish-and-transfer`);
    expect(options.body.data.map((x: { name: string }) => x.name)).toEqual(['رئيس المالية', 'موظف المالية']);
    const res = await command(u.legalemp, id, 'finish-and-transfer', { departmentId: ctx.seed.dept.finance, userId: ctx.seed.user.finemp, note: 'للتدقيق المالي' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'TRANSFERRED', currentDepartment: { id: ctx.seed.dept.finance }, currentUser: { id: ctx.seed.user.finemp } });
    expect((await command(u.legalemp, id, 'notes', { note: 'x' })).status).toBe(403);
  });

  it('8. the receiver processes it and returns it to the single window head queue', async () => {
    expect((await command(u.finemp, id, 'receive')).body.data.status).toBe('IN_PROGRESS');
    const res = await command(u.finemp, id, 'return');
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('TRANSFERRED');
    expect(idOf(res.body.data.currentDepartment)).toBe(ctx.seed.dept.window);
    expect(idOf(res.body.data.currentUser)).toBeNull();
    expect(await q(ctx.db.owner, `select type from notifications where recipient_user_id=$1 and transaction_id=$2`, [ctx.seed.user.winhead, id])).toEqual([{ type: 'transaction.returned' }]);
  });

  it('9. the window head assigns a clerk, who completes it; closure fields are set', async () => {
    expect((await command(u.winhead, id, 'assign', { userId: ctx.seed.user.clerk })).status).toBe(200);
    expect((await command(u.clerk, id, 'receive')).body.data.status).toBe('IN_PROGRESS');
    const res = await command(u.clerk, id, 'close');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'COMPLETED', closeReason: null });
    expect(res.body.data.closedAt).toEqual(expect.any(String));
    expect(idOf(res.body.data.currentDepartment)).toBeNull();
    const row = (await q<{ closed_department_id: string; closed_by: string }>(ctx.db.owner, `select closed_department_id, closed_by from transactions where id=$1`, [id]))[0];
    expect(row).toEqual({ closed_department_id: ctx.seed.dept.window, closed_by: ctx.seed.user.clerk });
    expect(await q(ctx.db.owner, `select recipient_user_id from notifications where transaction_id=$1 and type='transaction.completed'`, [id])).toEqual([{ recipient_user_id: ctx.seed.user.winhead }]);
    // No holder after closure: OWN scope fails before the state check (403, not 409).
    expect((await command(u.clerk, id, 'notes', { note: 'بعد الإغلاق' })).body.code).toBe('FORBIDDEN');
    expect((await command(u.admin, id, 'notes', { note: 'بعد الإغلاق' })).body.code).toBe('INVALID_TRANSITION');
  });

  it('10. reopen follows the closing department and scope (DEPARTMENT head of another dept is denied)', async () => {
    expect((await command(u.legalhead, id, 'reopen', { reason: 'مراجعة' })).status).toBe(403);
    expect((await command(u.dirmgr, id, 'reopen')).status).toBe(422);
    const res = await command(u.dirmgr, id, 'reopen', { reason: 'اعتراض المواطن' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'REOPENED_REVIEW', reopenCount: 1, closedAt: null, currentDepartment: { id: ctx.seed.dept.window }, currentUser: { id: ctx.seed.user.winhead } });
  });

  it('11. the reviewing head sends it back to legal (second visit)', async () => {
    const res = await command(u.winhead, id, 'finish-and-transfer', { departmentId: ctx.seed.dept.legal });
    expect(res.status).toBe(200);
    const visits = await u.admin.get(`/transactions/${id}/visits`);
    expect(visits.body.pagination.total).toBe(5);
    expect(visits.body.data.map((v: { departmentId: string; visitNo: number }) => [v.departmentId, v.visitNo])).toEqual([
      [ctx.seed.dept.legal, 1], [ctx.seed.dept.finance, 1], [ctx.seed.dept.window, 1], [ctx.seed.dept.window, 2], [ctx.seed.dept.legal, 2],
    ]);
    for (const v of visits.body.data) for (const k of ['departmentSeconds', 'assignmentWaitSeconds', 'receiptWaitSeconds', 'responsibilitySeconds']) expect(v[k]).toBeGreaterThanOrEqual(0);
  });

  it('12. history endpoints are consistent (events, assignments, time summary)', async () => {
    const events = await u.admin.get(`/transactions/${id}/events?pageSize=100`);
    const types = (events.body.data as { type: string }[]).map((e) => e.type).reverse();
    expect(types).toEqual(['CREATED', 'TRANSFERRED', 'ACCESS_TOKEN_ISSUED', 'ASSIGNED', 'RECEIVED', 'STATUS_CHANGED', 'STATUS_CHANGED', 'NOTE_ADDED', 'TRANSFERRED', 'RECEIVED', 'TRANSFERRED', 'ASSIGNED', 'RECEIVED', 'STATUS_CHANGED', 'REOPENED', 'TRANSFERRED']);
    expect(events.body.pagination).toEqual({ page: 1, pageSize: 100, total: 16, totalPages: 1 });
    const page2 = await u.admin.get(`/transactions/${id}/events?pageSize=10&page=2`);
    expect(page2.body.data).toHaveLength(6);
    const assignments = await u.admin.get(`/transactions/${id}/assignments`);
    expect(assignments.body.pagination.total).toBe(4);
    for (const a of assignments.body.data) expect(a.receiptWaitSeconds).toBeGreaterThanOrEqual(0);
    const time = await u.admin.get(`/transactions/${id}/time-summary`);
    expect(time.status).toBe(200);
    expect(time.body.data).toMatchObject({ targetSeconds: 5 * 86400, lateByAdmin: false, lateByElapsed: false, externalSeconds: 0 });
    expect(time.body.data.adminSeconds).toBeLessThanOrEqual(time.body.data.activeElapsedSeconds);
  });

  it('13. the stored projections equal a rebuild from the append-only event log', async () => {
    const events = await q<{ id: string; type: ProjectionEvent['type']; to_status: ProjectionEvent['toStatus']; actor_user_id: string | null; to_department_id: string | null; to_user_id: string | null; occurred_at: Date }>(
      ctx.db.owner, `select id, type, to_status, actor_user_id, to_department_id, to_user_id, occurred_at from transaction_events where transaction_id=$1 order by id`, [id]);
    expect(events).toHaveLength(16); // guard against a vacuous comparison of empty projections
    const p = projectEvents(events.map((e) => ({ id: Number(e.id), type: e.type, toStatus: e.to_status, actorUserId: e.actor_user_id, toDepartmentId: e.to_department_id, toUserId: e.to_user_id, occurredAt: e.occurred_at })));
    const visits = await q<{ department_id: string; visit_no: number; arrival_event_id: string; departure_event_id: string | null }>(ctx.db.owner, `select department_id, visit_no, arrival_event_id, departure_event_id from department_visits where transaction_id=$1 order by id`, [id]);
    expect(visits.map((v) => [v.department_id, v.visit_no, Number(v.arrival_event_id), v.departure_event_id && Number(v.departure_event_id)])).toEqual(p.visits.map((v) => [v.departmentId, v.visitNo, v.arrivalEventId, v.departureEventId]));
    const assignments = await q<{ user_id: string; assign_event_id: string; receive_event_id: string | null; end_event_id: string | null }>(ctx.db.owner, `select user_id, assign_event_id, receive_event_id, end_event_id from assignments where transaction_id=$1 order by id`, [id]);
    expect(assignments.map((a) => [a.user_id, Number(a.assign_event_id), a.receive_event_id && Number(a.receive_event_id), a.end_event_id && Number(a.end_event_id)])).toEqual(p.assignments.map((a) => [a.userId, a.assignEventId, a.receiveEventId, a.endEventId]));
    const intervals = await q<{ status: string; start_event_id: string }>(ctx.db.owner, `select status, start_event_id from status_intervals where transaction_id=$1 order by id`, [id]);
    expect(intervals.map((i) => [i.status, Number(i.start_event_id)])).toEqual(p.intervals.map((i) => [i.status, i.startEventId]));
  });

  it('14. every command was audited once and the citizen token still works', async () => {
    const actions = (await q<{ action: string }>(ctx.db.owner, `select action from audit_logs where entity_id=$1 order by id`, [id])).map((a) => a.action);
    expect(actions).toEqual(['transaction.create', 'transaction.assign', 'transaction.receive', 'transaction.wait-citizen', 'transaction.resume', 'transaction.notes', 'transaction.finish-and-transfer', 'transaction.receive', 'transaction.return', 'transaction.assign', 'transaction.receive', 'transaction.close', 'transaction.reopen', 'transaction.finish-and-transfer']);
    const pub = await new Api(ctx.server, null, null, null).post('/public/tracking', { token });
    expect(pub.status).toBe(200);
    expect(pub.body.data.status).toBe('TRANSFERRED');
  });
});

describe('rejection branch', () => {
  it('requires a reason and closes the transaction with it', async () => {
    const t = (await register(u.clerk, { citizenId: ctx.seed.citizen.other, typeId: ctx.seed.type.finance, subject: 'معاملة مالية' })).transaction;
    expect((await command(u.finhead, t.id, 'receive')).body.data.status).toBe('IN_PROGRESS');
    expect((await command(u.finhead, t.id, 'reject')).status).toBe(422);
    const res = await command(u.finhead, t.id, 'reject', { reason: 'غير مستوفية' });
    expect(res.body.data).toMatchObject({ status: 'REJECTED', closeReason: 'غير مستوفية' });
    expect((await command(u.finhead, t.id, 'reject', { reason: 'مرة ثانية' })).body.code).toBe('FORBIDDEN');
    expect((await command(u.admin, t.id, 'reject', { reason: 'مرة ثانية' })).body.code).toBe('INVALID_TRANSITION');
  });
});
