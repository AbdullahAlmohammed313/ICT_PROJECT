/** Concurrent HTTP requests against the real service + database locks. */
import { Api, loginAll, q, register, startApp, type TestContext } from '../../helpers/test-app';

let ctx: TestContext;
let u: Record<'clerk' | 'clerk2' | 'legalhead' | 'admin', Api>;
beforeAll(async () => {
  ctx = await startApp();
  u = await loginAll(ctx, ['clerk', 'clerk2', 'legalhead', 'admin']);
});
afterAll(async () => { await ctx?.close(); });

const version = async (id: string) => (await u.admin.get(`/transactions/${id}`)).body.data.lastEventAt as string;

it('two simultaneous receives with the same version: exactly one wins, the other is STALE', async () => {
  const t = (await register(u.clerk, { citizenId: ctx.seed.citizen.owner, typeId: ctx.seed.type.legal, subject: 'سباق' })).transaction;
  const v = await version(t.id);
  const results = await Promise.all([1, 2].map(() => u.legalhead.post(`/transactions/${t.id}/receive`, { expectedLastEventAt: v })));
  expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409]);
  // The loser waits for the lock, then fails the state check (now IN_PROGRESS) before the version check.
  expect(['STALE_TRANSACTION', 'INVALID_TRANSITION']).toContain(results.find((r) => r.status === 409)!.body.code);
  expect(await q(ctx.db.owner, `select count(*)::int n from transaction_events where transaction_id=$1 and type='RECEIVED'`, [t.id])).toEqual([{ n: 1 }]);
  expect(await q(ctx.db.owner, `select count(*)::int n from assignments where transaction_id=$1 and ended_at is null`, [t.id])).toEqual([{ n: 1 }]);
});

it('competing assignments to different employees never produce two holders', async () => {
  const t = (await register(u.clerk, { citizenId: ctx.seed.citizen.other, typeId: ctx.seed.type.legal, subject: 'تعيين متزامن' })).transaction;
  const v = await version(t.id);
  const results = await Promise.all([ctx.seed.user.legalemp, ctx.seed.user.legalemp2].map((userId) => u.legalhead.post(`/transactions/${t.id}/assign`, { expectedLastEventAt: v, userId })));
  expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409]);
  const holder = (await q<{ current_user_id: string }>(ctx.db.owner, `select current_user_id from transactions where id=$1`, [t.id]))[0].current_user_id;
  expect(holder).toBe(results.find((r) => r.status === 200)!.body.data.currentUser.id);
});

it('parallel registrations for one citizen never exceed the daily limit (3) and keep numbers unique', async () => {
  const body = { citizenId: ctx.seed.citizen.submitter, typeId: ctx.seed.type.finance, subject: 'تسجيل متزامن' };
  const results = await Promise.all([u.clerk, u.clerk2, u.clerk, u.clerk2, u.clerk].map((api) => api.post('/transactions', body)));
  const ok = results.filter((r) => r.status === 201);
  expect(ok).toHaveLength(3);
  expect(results.filter((r) => r.status === 409).every((r) => r.body.code === 'DAILY_LIMIT_REACHED')).toBe(true);
  expect(new Set(ok.map((r) => r.body.data.transaction.trackingNo)).size).toBe(3);
  expect(await q(ctx.db.owner, `select count from daily_transaction_counters where citizen_id=$1`, [ctx.seed.citizen.submitter])).toEqual([{ count: 3 }]);
  const nos = (await q<{ tracking_no: string }>(ctx.db.owner, `select tracking_no from transactions order by tracking_no`)).map((r) => Number(r.tracking_no.slice(-6)));
  expect(nos).toEqual(nos.map((_n, i) => i + 1)); // gap-free despite rolled-back attempts
});

it('parallel citizen creation with the same national ID: one 201, one 409', async () => {
  const body = { fullName: 'مواطن متزامن', nationalId: '77777777777', phone: '0966666666' };
  const results = await Promise.all([u.clerk.post('/citizens', body), u.clerk2.post('/citizens', body)]);
  expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([201, 409]);
  expect(results.find((r) => r.status === 409)!.body.code).toBe('DUPLICATE_NATIONAL_ID');
});

it('a command that fails after writing its event rolls back completely', async () => {
  const t = (await register(u.clerk, { citizenId: ctx.seed.citizen.owner, typeId: ctx.seed.type.legal, subject: 'تراجع' })).transaction;
  await u.legalhead.post(`/transactions/${t.id}/receive`, { expectedLastEventAt: await version(t.id) });
  const before = await q(ctx.db.owner, `select (select count(*) from transaction_events where transaction_id=$1)::int ev, (select count(*) from status_intervals where transaction_id=$1)::int si, (select last_event_at from transactions where id=$1) lea`, [t.id]);
  // The SENT_EXTERNAL event is inserted before the entity check fails.
  const res = await u.legalhead.post(`/transactions/${t.id}/send-external`, { expectedLastEventAt: await version(t.id), externalEntityId: '00000000-0000-4000-8000-00000000abcd', reason: 'x' });
  expect(res.body.code).toBe('INACTIVE_DESTINATION');
  expect(await q(ctx.db.owner, `select (select count(*) from transaction_events where transaction_id=$1)::int ev, (select count(*) from status_intervals where transaction_id=$1)::int si, (select last_event_at from transactions where id=$1) lea`, [t.id])).toEqual(before);
});

it('concurrent communication logs both persist with strictly increasing event times', async () => {
  const t = (await register(u.clerk, { citizenId: ctx.seed.citizen.other, typeId: ctx.seed.type.legal, subject: 'تواصل' })).transaction;
  await u.legalhead.post(`/transactions/${t.id}/receive`, { expectedLastEventAt: await version(t.id) });
  const results = await Promise.all([1, 2, 3].map(() => u.legalhead.post(`/transactions/${t.id}/communications`, { channel: 'PHONE', outcome: 'NO_ANSWER' })));
  expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
  const times = (await q<{ occurred_at: Date }>(ctx.db.owner, `select occurred_at from transaction_events where transaction_id=$1 and type in ('RECEIVED','COMMUNICATION_LOGGED') order by id`, [t.id])).map((r) => r.occurred_at.getTime());
  expect(times).toHaveLength(4);
  for (let i = 1; i < times.length; i++) expect(times[i]).toBeGreaterThan(times[i - 1]);
});
