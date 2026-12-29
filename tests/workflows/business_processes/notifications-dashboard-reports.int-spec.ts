import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from 'pg';
import { DatabaseService } from '../../../src/database/database.service';
import { DeadlineNotificationsService } from '../../../src/modules/notifications/deadline-notifications.service';
import { Api, STAFF_ORIGIN, backdate, command, loginAll, q, register, startApp, type TestContext } from '../../helpers/test-app';

let ctx: TestContext;
let u: Record<'admin' | 'clerk' | 'legalhead' | 'winhead' | 'finhead' | 'dirmgr' | 'legalemp' | 'finemp', Api>;
const T: Record<'t1' | 't2' | 't3' | 't4' | 't5', { id: string; trackingNo: string }> = {} as never;
const DAY = 86400;

beforeAll(async () => {
  ctx = await startApp();
  u = await loginAll(ctx, ['admin', 'clerk', 'legalhead', 'winhead', 'finhead', 'dirmgr', 'legalemp', 'finemp']);
  const reg = async (citizenId: string, typeId: string, subject: string) => (await register(u.clerk, { citizenId, typeId, subject })).transaction;
  // t1: completed today via the window
  T.t1 = await reg(ctx.seed.citizen.owner, ctx.seed.type.legal, 'منجزة');
  await command(u.legalhead, T.t1.id, 'receive');
  await command(u.legalhead, T.t1.id, 'return');
  await command(u.winhead, T.t1.id, 'assign', { userId: ctx.seed.user.clerk });
  await command(u.clerk, T.t1.id, 'receive');
  await command(u.clerk, T.t1.id, 'close');
  // t2: rejected in finance
  T.t2 = await reg(ctx.seed.citizen.other, ctx.seed.type.finance, 'مرفوضة');
  await command(u.finhead, T.t2.id, 'receive');
  await command(u.finhead, T.t2.id, 'reject', { reason: 'ناقصة' });
  // t3: waiting in the legal head's queue for 6 days (overdue, receipt delayed)
  T.t3 = await reg(ctx.seed.citizen.submitter, ctx.seed.type.legal, 'متأخرة');
  // t4: went external and came back today
  T.t4 = await reg(ctx.seed.citizen.owner, ctx.seed.type.legal, 'خارجية');
  await command(u.legalhead, T.t4.id, 'receive');
  const v4 = (await u.admin.get(`/transactions/${T.t4.id}`)).body.data.lastEventAt;
  await u.legalhead.post(`/transactions/${T.t4.id}/send-external`, { expectedLastEventAt: v4, externalEntityId: ctx.seed.externalEntity, reason: 'رأي' });
  const v4b = (await u.admin.get(`/transactions/${T.t4.id}`)).body.data.lastEventAt;
  await u.legalhead.post(`/transactions/${T.t4.id}/return-external`, { expectedLastEventAt: v4b });
  // t5: in progress for 4.5 days (≥ 80% of 5 target days)
  T.t5 = await reg(ctx.seed.citizen.other, ctx.seed.type.legal, 'قاربت');
  await command(u.legalhead, T.t5.id, 'receive');
  await backdate(ctx, T.t3.id, 6 * DAY);
  await backdate(ctx, T.t5.id, 4.5 * DAY);
});
afterAll(async () => { await ctx?.close(); });

describe('staff notifications', () => {
  it('lists the caller\'s own notifications with an allowlisted payload', async () => {
    const res = await u.legalhead.get('/notifications?pageSize=100');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store, private');
    const types = res.body.data.map((n: { type: string }) => n.type);
    // legalhead performed the external send/return himself, so he is not notified of it (actor exclusion).
    expect(types).toEqual(['transaction.awaiting_assignment', 'transaction.awaiting_assignment', 'transaction.awaiting_assignment', 'transaction.awaiting_assignment']);
    const clerkTypes = (await u.clerk.get('/notifications?pageSize=100')).body.data.map((n: { type: string }) => n.type);
    expect(clerkTypes).toEqual(expect.arrayContaining(['transaction.external_sent', 'transaction.external_returned']));
    for (const n of res.body.data) expect(Object.keys(n.payload)).toEqual(['trackingNo']);
    expect(res.body.data.every((n: { transactionId: string }) => n.transactionId)).toBe(true);
    const unread = (await u.legalhead.get('/notifications/unread-count')).body.data.unreadCount;
    expect(unread).toBe(res.body.pagination.total);
  });

  it('mark-read is idempotent and owner-only; read-all clears the rest', async () => {
    const list = (await u.legalhead.get('/notifications')).body.data;
    const first = await u.legalhead.post(`/notifications/${list[0].id}/read`);
    expect(first.body.data.readAt).toEqual(expect.any(String));
    const again = await u.legalhead.post(`/notifications/${list[0].id}/read`);
    expect(again.body.data.readAt).toBe(first.body.data.readAt);
    expect((await u.finhead.post(`/notifications/${list[0].id}/read`)).status).toBe(404);
    expect((await u.legalhead.post('/notifications/00000000-0000-4000-8000-000000000001/read')).status).toBe(404);
    expect((await u.legalhead.get('/notifications?unreadOnly=true')).body.data.map((n: { id: string }) => n.id)).not.toContain(list[0].id);
    const all = await u.legalhead.post('/notifications/read-all');
    expect(all.body.data.updatedCount).toBeGreaterThan(0);
    expect((await u.legalhead.get('/notifications/unread-count')).body.data.unreadCount).toBe(0);
    expect((await u.legalhead.get('/notifications?unreadOnly=maybe')).status).toBe(422);
  });

  it('hides notifications for transactions outside the reader\'s current scope', async () => {
    await q(ctx.db.owner, `insert into notifications (recipient_user_id, type, transaction_id, payload) values ($1,'transaction.assigned',$2,'{"trackingNo":"leak","nationalId":"x"}'), ($1,'security.password_reset',null,'{}')`, [ctx.seed.user.finemp, T.t3.id]);
    const res = await u.finemp.get('/notifications');
    expect(res.body.data.map((n: { type: string }) => n.type)).toEqual(['security.password_reset']);
    expect((await u.finemp.get('/notifications/unread-count')).body.data.unreadCount).toBe(1);
  });

  it('streams an SSE update when PostgreSQL NOTIFYs this user (and not for others)', async () => {
    const server = http.createServer(ctx.app.getHttpAdapter().getInstance());
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    const chunks: string[] = [];
    try {
      await new Promise<void>((resolve, reject) => {
        const req = http.get({ host: '127.0.0.1', port, path: '/notifications/stream', headers: { Cookie: u.legalemp.cookie!, Origin: STAFF_ORIGIN } }, (res) => {
          expect(res.statusCode).toBe(200);
          expect(res.headers['content-type']).toContain('text/event-stream');
          res.setEncoding('utf8');
          res.on('data', async (c: string) => {
            chunks.push(c);
            if (c.includes('event: ready')) {
              const n = new Client({ connectionString: ctx.adminUrl });
              await n.connect();
              await n.query(`select pg_notify('masar_staff_updates', $1)`, [ctx.seed.user.finemp]);
              await n.query(`select pg_notify('masar_staff_updates', $1)`, [ctx.seed.user.legalemp]);
              await n.end();
            }
            if (c.includes('event: update')) { req.destroy(); resolve(); }
          });
        });
        req.on('error', (e) => (e.message.includes('aborted') || e.message.includes('socket hang up') ? resolve() : reject(e)));
        setTimeout(() => reject(new Error('no SSE update within 10s')), 10_000);
      });
    } finally {
      server.close();
    }
    const text = chunks.join('');
    expect(text).toContain('event: ready\ndata: {}');
    expect(text.match(/event: update/g)).toHaveLength(1);
  });
});

describe('deadline scanner (direct service call)', () => {
  const scanner = () => new DeadlineNotificationsService(ctx.app.get(DatabaseService));
  const deadlineRows = () => q<{ type: string; transaction_id: string; recipient_user_id: string }>(ctx.db.owner, `select type, transaction_id, recipient_user_id from notifications where type in ('transaction.overdue','transaction.deadline_warning','transaction.receipt_delayed') order by type, transaction_id`);

  it('does nothing while another instance holds the scan lock', async () => {
    const holder = new Client({ connectionString: ctx.adminUrl });
    await holder.connect();
    await holder.query('BEGIN');
    await holder.query('select pg_advisory_xact_lock(873202602)');
    await scanner().scan();
    await holder.query('ROLLBACK');
    await holder.end();
    expect(await deadlineRows()).toEqual([]);
  });

  it('creates overdue, warning and receipt-delayed notifications once (deduplicated)', async () => {
    await scanner().scan();
    await scanner().scan();
    const rows = await deadlineRows();
    expect(rows).toEqual(expect.arrayContaining([
      { type: 'transaction.overdue', transaction_id: T.t3.id, recipient_user_id: ctx.seed.user.legalhead },
      { type: 'transaction.receipt_delayed', transaction_id: T.t3.id, recipient_user_id: ctx.seed.user.legalhead },
      { type: 'transaction.deadline_warning', transaction_id: T.t5.id, recipient_user_id: ctx.seed.user.legalhead },
    ]));
    expect(rows).toHaveLength(3);
  });

  it('the overdue list filter uses the administrative clock for the holder/head', async () => {
    const res = await u.legalhead.get('/transactions?overdueClock=admin');
    expect(res.body.data.map((t: { id: string }) => t.id)).toEqual([T.t3.id]);
    const time = (await u.legalhead.get(`/transactions/${T.t3.id}/time-summary`)).body.data;
    expect(time.lateByAdmin).toBe(true);
    expect(time.adminSeconds).toBeGreaterThanOrEqual(6 * DAY - 5);
  });
});

describe('dashboard summary', () => {
  it('computes scoped KPIs for an ALL-scope user', async () => {
    const res = await u.admin.get('/dashboard/summary');
    expect(res.status).toBe(200);
    expect(res.body.data.period.timeZone).toBe('Asia/Damascus');
    expect(res.body.data.metrics).toMatchObject({ incomingToday: 3, inProgress: 2, completedToday: 1, openTransactions: 3, overdue: 1, overdueByElapsed: 1, incomingInPeriod: 5 });
    expect(res.body.data.metrics.averageCompletionSeconds).toBeGreaterThanOrEqual(0);
    expect(res.body.data.byType).toEqual([{ id: ctx.seed.type.legal, name: 'استشارة قانونية', count: 4 }, { id: ctx.seed.type.finance, name: 'معاملة مالية', count: 1 }]);
    expect(res.body.data.latestTransactions).toHaveLength(5);
    expect(res.body.data.myTasks).toEqual([]);
    expect(JSON.stringify(res.body)).not.toContain('أحمد');
  });

  it('restricts aggregates to the department / directorate scope', async () => {
    const head = (await u.legalhead.get('/dashboard/summary')).body.data;
    expect(head.metrics.incomingInPeriod).toBe(4);
    expect(head.byType.map((t: { id: string }) => t.id)).toEqual([ctx.seed.type.legal]);
    expect(head.myTasks.map((t: { id: string }) => t.id).sort()).toEqual([T.t3.id, T.t4.id, T.t5.id].sort());
    expect((await u.dirmgr.get('/dashboard/summary')).body.data.metrics.incomingInPeriod).toBe(4);
    expect((await u.finhead.get('/dashboard/summary')).body.data.metrics.incomingInPeriod).toBe(1);
    expect((await u.legalemp.get('/dashboard/summary')).status).toBe(403);
  });

  it('validates the date window', async () => {
    const future = new Date(Date.now() + 3 * DAY * 1000).toISOString().slice(0, 10);
    for (const qs of [`to=${future}`, 'from=2026-12-10&to=2026-12-01', 'from=2024-01-01&to=2026-12-01'])
      expect({ qs, code: (await u.admin.get(`/dashboard/summary?${qs}`)).body.code }).toEqual({ qs, code: 'REPORT_FILTER_INVALID' });
    for (const qs of ['from=12/01/2026', 'from=2026-02-30']) expect((await u.admin.get(`/dashboard/summary?${qs}`)).body.code).toBe('VALIDATION_ERROR');
  });
});

describe('reports (15 kinds)', () => {
  const report = async (api: Api, qs: string) => { const r = await api.get(`/reports?${qs}`); expect({ qs, status: r.status }).toEqual({ qs, status: 200 }); return r.body; };

  it('incoming / types / completed with additive totals', async () => {
    expect((await report(u.admin, 'kind=incoming')).totalCount).toBe(5);
    expect((await report(u.admin, 'kind=types')).data.map((r: { label: string; count: number }) => [r.label, r.count])).toEqual([['استشارة قانونية', 4], ['معاملة مالية', 1]]);
    const completed = await report(u.admin, 'kind=completed');
    expect(completed.totalCount).toBe(1);
    expect(completed.data[0].averageSeconds).toBeGreaterThanOrEqual(0);
  });

  it('overdue supports both clocks and both cohorts', async () => {
    expect((await report(u.admin, 'kind=overdue')).data.map((r: { transactionId: string }) => r.transactionId)).toEqual([T.t3.id]);
    expect((await report(u.admin, 'kind=overdue&overdueClock=admin')).data).toHaveLength(1);
    expect((await report(u.admin, 'kind=overdue&overdueState=completed')).data).toEqual([]);
  });

  it('performance reports by department, directorate, employee and drill-downs', async () => {
    const depts = (await report(u.admin, 'kind=departments')).data.map((r: { key: string; count: number }) => [r.key, r.count]);
    expect(depts).toEqual(expect.arrayContaining([[ctx.seed.dept.legal, 4], [ctx.seed.dept.finance, 1], [ctx.seed.dept.window, 1]]));
    const dirs = (await report(u.admin, 'kind=directorates')).data.map((r: { key: string; count: number }) => [r.key, r.count]);
    expect(dirs).toEqual(expect.arrayContaining([[ctx.seed.dir.services, 4], [ctx.seed.dir.finance, 1]]));
    const emps = (await report(u.admin, 'kind=employees')).data;
    // legalhead holds assignments on t1, t4, t5 (t3 is still unassigned in the queue)
    expect(emps.find((r: { key: string }) => r.key === ctx.seed.user.legalhead)).toMatchObject({ count: 3, receivedAssignments: 3 });
    expect(emps.find((r: { key: string }) => r.key === ctx.seed.user.clerk)).toMatchObject({ count: 1, completed: 1 });
    expect((await report(u.admin, `kind=employee-detail&entityId=${ctx.seed.user.legalhead}`)).pagination.total).toBe(3);
    expect((await report(u.admin, `kind=department-detail&entityId=${ctx.seed.dept.legal}`)).pagination.total).toBe(4);
  });

  it('occurredAt is ISO 8601 as the contract requires (N-2)', async () => {
    for (const qs of [`kind=movement&transactionId=${T.t1.id}`, `kind=employee-detail&entityId=${ctx.seed.user.legalhead}`, `kind=department-detail&entityId=${ctx.seed.dept.legal}`]) {
      const rows = (await report(u.admin, qs)).data as { occurredAt: string }[];
      expect(rows.length).toBeGreaterThan(0);
      for (const r of rows) expect(r.occurredAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    }
  });
  it('citizen reports pseudonymize names without citizen.view_full', async () => {
    const full = await report(u.admin, 'kind=citizens');
    expect(full.data.map((r: { label: string }) => r.label)).toEqual(expect.arrayContaining(['أحمد محمد العلي']));
    const masked = await report(u.legalhead, 'kind=citizens');
    expect(masked.data.length).toBeGreaterThan(0);
    for (const r of masked.data) expect(r.label).toMatch(/^مواطن — [0-9a-f]{12}$/);
    expect((await report(u.admin, 'kind=daily-citizens')).totalCount).toBe(5);
  });

  it('timing, external, missing and movement', async () => {
    expect((await report(u.admin, 'kind=timing')).data.map((r: { key: string }) => r.key)).toEqual(expect.arrayContaining(['TRANSFERRED', 'IN_PROGRESS', 'AT_EXTERNAL']));
    expect((await report(u.admin, 'kind=external')).data).toEqual([expect.objectContaining({ key: ctx.seed.externalEntity, count: 1, completed: 1 })]);
    expect((await report(u.admin, 'kind=missing')).data).toEqual([]);
    const mv = await report(u.admin, `kind=movement&trackingNo=${T.t1.trackingNo.toLowerCase()}`);
    expect(mv.data.map((r: { label: string }) => r.label)).toEqual(['CREATED', 'TRANSFERRED', 'RECEIVED', 'TRANSFERRED', 'ASSIGNED', 'RECEIVED', 'STATUS_CHANGED']);
    expect(mv.data[0].elapsedSeconds).toBeGreaterThanOrEqual(0);
  });

  it('scopes report rows and clamps out-of-range pages', async () => {
    expect((await report(u.legalhead, 'kind=types')).data.map((r: { key: string }) => r.key)).toEqual([ctx.seed.type.legal]);
    const clamped = await report(u.admin, 'kind=incoming&pageSize=1&page=99');
    expect(clamped.pagination.page).toBe(clamped.pagination.totalPages);
  });

  it('rejects invalid filter combinations', async () => {
    for (const qs of ['kind=movement', `kind=incoming&entityId=${ctx.seed.user.admin}`, 'kind=incoming&overdueClock=admin', 'kind=employee-detail', `kind=types&transactionId=${T.t1.id}`])
      expect({ qs, code: (await u.admin.get(`/reports?${qs}`)).body.code }).toEqual({ qs, code: 'REPORT_FILTER_INVALID' });
    expect((await u.admin.get('/reports?kind=everything')).status).toBe(422);
    expect((await u.legalemp.get('/reports?kind=incoming')).status).toBe(403);
  });
});

describe('audit log reader', () => {
  it('lists actor-attributed rows with filters (failed sign-ins without actor are excluded)', async () => {
    await q(ctx.db.owner, `insert into audit_logs (action, entity_type) values ('auth.sign_in_failed','auth')`);
    const res = await u.admin.get('/audit-logs?pageSize=100');
    expect(res.status).toBe(200);
    expect(res.body.data.every((r: { actorId: string | null }) => r.actorId)).toBe(true);
    expect(res.body.data.map((r: { action: string }) => r.action)).not.toContain('auth.sign_in_failed');
    const creates = await u.admin.get('/audit-logs?action=transaction.create');
    expect(creates.body.pagination.total).toBe(5);
    expect((await u.admin.get(`/audit-logs?actorId=${ctx.seed.user.clerk}&entityType=transaction`)).body.pagination.total).toBeGreaterThanOrEqual(5);
    expect((await u.admin.get('/audit-logs?search=external')).body.data.map((r: { action: string }) => r.action)).toEqual(expect.arrayContaining(['external.send', 'external.return']));
    expect((await u.admin.get('/audit-logs?from=2026-12-10T00:00:00Z&to=2026-12-01T00:00:00Z')).body.code).toBe('AUDIT_FILTER_INVALID');
    expect((await u.legalhead.get('/audit-logs')).status).toBe(403);
  });

  it('redacts sensitive keys and token-like values in detail', async () => {
    const [row] = await q<{ id: string }>(ctx.db.owner, `insert into audit_logs (actor_id, action, entity_type, entity_id, before, after) values ($1,'test.redaction','test',$2,$3,$4) returning id`, [
      ctx.seed.user.admin, 'A'.repeat(43),
      JSON.stringify({ password: 'p', nationalId: '01234567890', nested: { phone: '0912345678', ok: 'visible' } }),
      JSON.stringify({ link: 'https://x/t?token=abc', list: ['B'.repeat(43), 'fine'], contactValue: '0999' }),
    ]);
    const res = await u.admin.get(`/audit-logs/${row.id}`);
    expect(res.status).toBe(200);
    const R = '[محجوب]';
    expect(res.body.data.entityId).toBe(R);
    expect(res.body.data.before).toEqual({ password: R, nationalId: R, nested: { phone: R, ok: 'visible' } });
    expect(res.body.data.after).toEqual({ link: R, list: [R, 'fine'], contactValue: R });
    expect((await u.admin.get('/audit-logs/999999')).status).toBe(404);
    expect((await u.admin.get('/audit-logs/abc')).status).toBe(400);
  });
});
