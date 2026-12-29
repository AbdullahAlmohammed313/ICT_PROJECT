/** Direct tests of shared services/helpers against the real database (no HTTP). */
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Client } from 'pg';
import { DatabaseService } from '../../../src/database/database.service';
import { PrincipalService } from '../../../src/modules/auth/principal.service';
import { loadTransactionActor } from '../../../src/modules/transactions/transaction-actor';
import { eligibleRecipient } from '../../../src/modules/transactions/transaction-recipient';
import { createStaffNotification, createTransactionNotification } from '../../../src/modules/notifications/notification-writer';
import { lockAdmin } from '../../../src/common/auth/admin-transaction';
import type { StaffPrincipal } from '../../../src/common/auth/principal';
import { loginAll, q, register, startApp, type TestContext } from '../../helpers/test-app';

let ctx: TestContext;
let database: DatabaseService;
let principals: PrincipalService;
beforeAll(async () => {
  ctx = await startApp();
  database = ctx.app.get(DatabaseService);
  principals = ctx.app.get(PrincipalService);
});
afterAll(async () => { await ctx?.close(); });

const restore = (sql: string, v: unknown[]) => q(ctx.db.owner, sql, v);

describe('PrincipalService.load / loadTransactionActor', () => {
  it('loads role, placement (directorate derived from department) and ordered grants', async () => {
    const p = await principals.load(ctx.seed.user.legalemp);
    expect(p).toMatchObject({ id: ctx.seed.user.legalemp, roleCode: 'DEPT_EMPLOYEE', departmentId: ctx.seed.dept.legal, directorateId: ctx.seed.dir.services });
    const codes = p.permissions.map((g) => g.code);
    expect(codes).toEqual([...codes].sort());
    const live = await database.db.transaction((tx) => loadTransactionActor(tx, p));
    expect(live.permissions.map((g) => g.code).sort()).toEqual(codes);
  });

  it.each([
    ['banned user', `update users set banned=true where id=$1`, `update users set banned=false where id=$1`],
    ['DEPARTMENT anchor with an extra directorate', `update users set directorate_id=(select directorate_id from departments where id=department_id) where id=$1`, `update users set directorate_id=null where id=$1`],
    ['inactive department', `update departments set is_active=false where id=(select department_id from users where id=$1)`, `update departments set is_active=true where id=(select department_id from users where id=$1)`],
    ['inactive role', `update roles set is_active=false where code=(select role from users where id=$1)`, `update roles set is_active=true where code=(select role from users where id=$1)`],
  ])('rejects a %s (401 for sessions, 403 inside commands)', async (_name, breakSql, fixSql) => {
    const id = ctx.seed.user.legalemp2;
    const p = await principals.load(id);
    // The archive/legal department must be free of open visits to deactivate it.
    await q(ctx.db.owner, breakSql, [id]);
    try {
      await expect(principals.load(id)).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(database.db.transaction((tx) => loadTransactionActor(tx, p))).rejects.toBeInstanceOf(ForbiddenException);
    } finally {
      await restore(fixSql, [id]);
    }
    await expect(principals.load(id)).resolves.toMatchObject({ id });
  });

  it('lockAdmin re-checks the live grant inside the lock', async () => {
    const p = await principals.load(ctx.seed.user.admin);
    await expect(database.db.transaction((tx) => lockAdmin(tx, p, 'user.manage'))).resolves.toBeUndefined();
    const forged: StaffPrincipal = { ...(await principals.load(ctx.seed.user.legalemp)), permissions: [{ code: 'user.manage', scope: 'ALL' }] };
    await expect(database.db.transaction((tx) => lockAdmin(tx, forged, 'user.manage'))).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('eligibleRecipient', () => {
  it('requires membership, active account, view and receive (queue needs non-OWN view)', async () => {
    const check = (dept: string, user: string, queue: boolean) => database.db.transaction((tx) => eligibleRecipient(tx, dept, user, queue));
    expect(await check(ctx.seed.dept.legal, ctx.seed.user.legalemp, false)).toBe(true);
    expect(await check(ctx.seed.dept.legal, ctx.seed.user.legalhead, true)).toBe(true);
    expect(await check(ctx.seed.dept.finance, ctx.seed.user.legalemp, false)).toBe(false);
    expect(await check(ctx.seed.dept.legal, ctx.seed.user.dirmgr, false)).toBe(false);
    await q(ctx.db.owner, `update users set banned=true where id=$1`, [ctx.seed.user.legalemp2]);
    expect(await check(ctx.seed.dept.legal, ctx.seed.user.legalemp2, false)).toBe(false);
    await q(ctx.db.owner, `update users set banned=false where id=$1`, [ctx.seed.user.legalemp2]);
  });
});

describe('notification writer', () => {
  it('deduplicates transaction notifications by type:event:recipient and skips empty recipients', async () => {
    const u = await loginAll(ctx, ['clerk']);
    const t = (await register(u.clerk, { citizenId: ctx.seed.citizen.owner, typeId: ctx.seed.type.legal, subject: 'إشعار' })).transaction;
    const [ev] = await q<{ id: string }>(ctx.db.owner, `select id from transaction_events where transaction_id=$1 order by id limit 1`, [t.id]);
    const input = { recipientUserId: ctx.seed.user.finemp, type: 'transaction.test', transactionId: t.id, eventId: Number(ev.id), trackingNo: t.trackingNo };
    await database.db.transaction(async (tx) => {
      await createTransactionNotification(tx, input);
      await createTransactionNotification(tx, input);
      await createTransactionNotification(tx, { ...input, recipientUserId: null });
      await createStaffNotification(tx, ctx.seed.user.finemp, 'security.password_reset');
    });
    expect(await q(ctx.db.owner, `select type, dedupe_key, payload from notifications where recipient_user_id=$1 order by type`, [ctx.seed.user.finemp])).toEqual([
      { type: 'security.password_reset', dedupe_key: null, payload: {} },
      { type: 'transaction.test', dedupe_key: `transaction.test:${ev.id}:${ctx.seed.user.finemp}`, payload: { trackingNo: t.trackingNo } },
    ]);
  });
});

describe('DatabaseService and runtime privileges', () => {
  it('ping succeeds; the LISTEN helper delivers payloads and can be released', async () => {
    await expect(database.ping()).resolves.toBeUndefined();
    const got: string[] = [];
    const release = await database.listenStaffUpdates((id) => got.push(id));
    await q(ctx.db.owner, `select pg_notify('masar_staff_updates','abc')`);
    await new Promise((r) => setTimeout(r, 200));
    release();
    expect(got).toEqual(['abc']);
  });

  it('reports a dropped LISTEN connection once, but not a deliberate release (M-1)', async () => {
    const lost = jest.fn();
    const release = await database.listenStaffUpdates(() => undefined, lost);
    const admin = new Client({ connectionString: ctx.adminUrl }); // masar_app cannot see other sessions
    await admin.connect();
    try {
      const killed = await admin.query(`select pg_terminate_backend(pid) from pg_stat_activity where datname=current_database() and query='LISTEN masar_staff_updates'`);
      expect(killed.rowCount).toBe(2); // the app's own listener and this one
      await new Promise((r) => setTimeout(r, 300));
      expect(lost).toHaveBeenCalledTimes(1);
      await new Promise((r) => setTimeout(r, 1500));
      const back = await admin.query(`select 1 from pg_stat_activity where datname=current_database() and query='LISTEN masar_staff_updates'`);
      expect(back.rowCount).toBe(1); // NotificationStreamService reconnected by itself
    } finally { release(); await admin.end(); }
    const quiet = jest.fn();
    (await database.listenStaffUpdates(() => undefined, quiet))();
    await new Promise((r) => setTimeout(r, 200));
    expect(quiet).not.toHaveBeenCalled();
  });

  it('citizen search and the submitter daily count can use their indexes (M-2, M-3)', async () => {
    const plan = async (sql: string) => {
      const c = await ctx.db.owner.connect();
      try { await c.query('BEGIN'); await c.query('SET LOCAL enable_seqscan=off'); return JSON.stringify((await c.query('EXPLAIN (FORMAT JSON) ' + sql)).rows); }
      finally { await c.query('ROLLBACK'); c.release(); }
    };
    const search = await plan(`select 1 from citizens where full_name_normalized like '%احمد%' or national_id='01234567890' or phone='0933000000' or whatsapp_phone='0933000000'`);
    for (const index of ['citizens_full_name_trgm_idx', 'citizens_whatsapp_phone_idx']) expect(search).toContain(index);
    expect(search).not.toContain('Seq Scan');
    expect(await plan(`select count(*) from transactions where submitter_citizen_id='${ctx.seed.citizen.owner}' and created_at>=now()-interval '1 day'`)).toContain('transactions_submitter_idx');
  });

  it('the runtime role cannot rewrite history or delete business rows', async () => {
    const asApp = (sql: string) => q(ctx.db.app, sql).then(() => 'ok', (e: Error) => e.message);
    expect(await asApp(`delete from transaction_events`)).toMatch(/permission denied|append-only/);
    expect(await asApp(`update audit_logs set action='x'`)).toMatch(/permission denied|append-only/);
    expect(await asApp(`delete from citizens`)).toMatch(/permission denied/);
    expect(await asApp(`delete from users`)).toMatch(/permission denied/);
    expect(await asApp(`alter table transactions disable trigger all`)).toMatch(/must be owner/);
  });

  it('all 9 migrations are recorded and the 30 tables exist', async () => {
    expect(await q(ctx.db.owner, `select count(*)::int n from drizzle.__drizzle_migrations`)).toEqual([{ n: 9 }]);
    expect(await q(ctx.db.owner, `select count(*)::int n from information_schema.tables where table_schema='public'`)).toEqual([{ n: 30 }]);
  });
});
