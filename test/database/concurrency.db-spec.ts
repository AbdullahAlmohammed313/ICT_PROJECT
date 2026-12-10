import { actions } from './actions';
import { createTestDb, type TestDb } from './db';
import { seedFixture, type Fixture } from './fixtures';

let db: TestDb;
let f: Fixture;
let a: ReturnType<typeof actions>;

beforeAll(async () => {
  db = await createTestDb();
  f = await seedFixture(db.app);
  a = actions(db.app);
});
afterAll(() => db.drop());

describe('concurrency on separate connections', () => {
  it('two simultaneous receives: exactly one wins, the other waits for the lock and is refused', async () => {
    const tx = (
      await a.create({
        citizenId: f.citizen.owner,
        typeId: f.typeId,
        clerk: f.user.clerk,
      })
    ).id;
    await a.assign(tx, f.user.legalHead, f.user.ahmad);
    const slow = a.receive(tx, f.user.ahmad, {
      pause: (c) => c.query('SELECT pg_sleep(0.4)').then(() => undefined),
    });
    await new Promise((r) => setTimeout(r, 100));
    const fast = a.receive(tx, f.user.ahmad);
    const [r1, r2] = await Promise.allSettled([slow, fast]);
    expect([r1.status, r2.status].sort()).toEqual(['fulfilled', 'rejected']);
    expect((r2 as PromiseRejectedResult).reason.message).toBe('CANNOT_RECEIVE');
    const n = await db.app.query(
      `SELECT count(*)::int n FROM transaction_events WHERE transaction_id = $1 AND type = 'RECEIVED'`,
      [tx],
    );
    expect(n.rows[0].n).toBe(1);
  });

  it('a request that waited for the lock never records an earlier time than the previous action', async () => {
    const tx = (
      await a.create({
        citizenId: f.citizen.owner,
        typeId: f.typeId,
        clerk: f.user.clerk,
      })
    ).id;
    await a.assign(tx, f.user.legalHead, f.user.ahmad);
    // Second request starts its DB transaction first (now() is earlier) but gets the lock last.
    const first = a.receive(tx, f.user.ahmad, {
      pause: (c) => c.query('SELECT pg_sleep(0.3)').then(() => undefined),
    });
    await new Promise((r) => setTimeout(r, 50));
    const second = a.setStatus(
      tx,
      f.user.ahmad,
      'WAITING_CITIZEN',
      'Missing paper',
    );
    await Promise.all([first, second]);
    const ev = await db.app.query(
      `SELECT type, occurred_at FROM transaction_events WHERE transaction_id = $1 ORDER BY id`,
      [tx],
    );
    const times = ev.rows.map((r) => r.occurred_at.getTime());
    expect([...times].sort((x, y) => x - y)).toEqual(times);
    expect(ev.rows.at(-1).type).toBe('STATUS_CHANGED');
  });

  it('20 parallel creations get unique, gap-free tracking numbers even with rollbacks in between', async () => {
    const before = (
      await db.app.query(
        `SELECT COALESCE(max(last_value), 0) v FROM tracking_counters`,
      )
    ).rows[0].v;
    const jobs = Array.from({ length: 20 }, (_, i) =>
      a.create({
        citizenId: f.citizen.other,
        typeId: f.typeId,
        clerk: f.user.clerk,
        hold:
          i % 5 === 0
            ? async () => {
                throw new Error('rollback');
              }
            : undefined,
      }),
    );
    const results = await Promise.allSettled(jobs);
    const ok = results.filter(
      (r) => r.status === 'fulfilled',
    ) as PromiseFulfilledResult<{ trackingNo: string }>[];
    expect(ok).toHaveLength(16);
    const nums = ok
      .map((r) => Number(r.value.trackingNo.slice(-6)))
      .sort((x, y) => x - y);
    expect(nums).toEqual(Array.from({ length: 16 }, (_, i) => before + i + 1));
  });

  it('daily limit holds under parallel creation for the same citizen', async () => {
    const r = await db.app.query(
      `INSERT INTO citizens (full_name, full_name_normalized, national_id, phone, created_by)
       VALUES ('a b c', 'a b c', '05555555555', '0955555555', $1) RETURNING id`,
      [f.user.clerk],
    );
    const citizenId = r.rows[0].id;
    const jobs = Array.from({ length: 6 }, () =>
      a.create({
        citizenId,
        typeId: f.typeId,
        clerk: f.user.clerk,
        dailyLimit: 3,
      }),
    );
    const results = await Promise.allSettled(jobs);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(3);
    expect(
      results
        .filter((x) => x.status === 'rejected')
        .map((x) => (x as PromiseRejectedResult).reason.message),
    ).toEqual([
      'DAILY_LIMIT_REACHED',
      'DAILY_LIMIT_REACHED',
      'DAILY_LIMIT_REACHED',
    ]);
    const c = await db.app.query(
      `SELECT count FROM daily_transaction_counters WHERE citizen_id = $1`,
      [citizenId],
    );
    expect(c.rows[0].count).toBe(3);
    // An authorized exception is recorded with who and why.
    const over = await a.create({
      citizenId,
      typeId: f.typeId,
      clerk: f.user.clerk,
      dailyLimit: 3,
      override: { by: f.user.admin, reason: 'Urgent medical case' },
    });
    const t = await db.app.query(
      `SELECT limit_override_by, limit_override_reason FROM transactions WHERE id = $1`,
      [over.id],
    );
    expect(t.rows[0]).toEqual({
      limit_override_by: f.user.admin,
      limit_override_reason: 'Urgent medical case',
    });
  });

  it('each transaction has one live QR tracking token stored only as a hash', async () => {
    const c = await a.create({
      citizenId: f.citizen.owner,
      typeId: f.typeId,
      clerk: f.user.clerk,
    });
    const t = await db.app.query(
      `SELECT purpose, citizen_id, issued_by, octet_length(token_hash) len FROM citizen_access_tokens WHERE transaction_id = $1`,
      [c.id],
    );
    expect(t.rows).toEqual([
      {
        purpose: 'TRACKING',
        citizen_id: f.citizen.owner,
        issued_by: f.user.clerk,
        len: 32,
      },
    ]);
    expect(c.token).toHaveLength(43); // 32 random bytes, base64url
  });
});
