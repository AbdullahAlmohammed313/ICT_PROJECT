import {
  computeDurations,
  projectEvents,
  type ProjectionEvent,
} from '../../src/database/projections/projection';
import { actions } from './actions';
import { createTestDb, errorOf, inTx, type TestDb } from './db';
import { insertUser, seedFixture, type Fixture } from './fixtures';

let db: TestDb;
let f: Fixture;
let a: ReturnType<typeof actions>;

beforeAll(async () => {
  db = await createTestDb();
  f = await seedFixture(db.app);
  a = actions(db.app);
});
afterAll(() => db.drop());

const H = 3600 * 1000;
const base = new Date('2026-12-13T06:00:00Z');
const at = (h: number) => new Date(base.getTime() + h * H);

async function loadEvents(tx: string): Promise<ProjectionEvent[]> {
  const r = await db.app.query(
    `SELECT id, type, to_status, actor_user_id, to_department_id, to_user_id, occurred_at
     FROM transaction_events WHERE transaction_id = $1 ORDER BY id`,
    [tx],
  );
  return r.rows.map((e) => ({
    id: Number(e.id),
    type: e.type,
    toStatus: e.to_status,
    actorUserId: e.actor_user_id,
    toDepartmentId: e.to_department_id,
    toUserId: e.to_user_id,
    occurredAt: e.occurred_at,
  }));
}

describe('full lifecycle on PostgreSQL', () => {
  let tx: string;

  it('runs create -> assign -> receive -> internal move -> wait -> resume -> other dept -> back -> external -> window -> complete -> reopen -> complete', async () => {
    tx = (
      await a.create({
        citizenId: f.citizen.owner,
        typeId: f.typeId,
        clerk: f.user.clerk,
        at: at(0),
      })
    ).id;
    await a.assign(tx, f.user.legalHead, f.user.ahmad, at(1));
    await a.receive(tx, f.user.ahmad, { at: at(2) });
    await a.transfer(tx, f.user.ahmad, f.dept.legal, f.user.sara, at(3)); // inside Legal
    await a.receive(tx, f.user.sara, { at: at(4) });
    await a.setStatus(
      tx,
      f.user.sara,
      'WAITING_CITIZEN',
      'Missing ID copy',
      at(5),
    );
    await a.setStatus(tx, f.user.sara, 'IN_PROGRESS', null, at(29));
    await a.transfer(tx, f.user.sara, f.dept.finance, null, at(30)); // to Finance head
    await a.receive(tx, f.user.financeHead, { at: at(31) }); // head receives himself
    await a.transfer(
      tx,
      f.user.financeHead,
      f.dept.legal,
      f.user.ahmad,
      at(32),
    ); // back to Legal
    await a.receive(tx, f.user.ahmad, { at: at(33) });
    await a.sendExternal(tx, f.user.ahmad, f.externalEntityId, at(34));
    await a.returnExternal(tx, f.user.ahmad, at(44));
    await a.transfer(tx, f.user.ahmad, f.dept.window, f.user.clerk, at(45));
    await a.receive(tx, f.user.clerk, { at: at(46) });
    await a.setStatus(tx, f.user.clerk, 'COMPLETED', null, at(47));
    await a.reopen(tx, f.user.admin, 'Wrong certificate issued', at(100));
    await a.setStatus(tx, f.user.windowHead, 'COMPLETED', null, at(101));

    const t = await db.app.query(
      `SELECT status, reopen_count, closed_at FROM transactions WHERE id = $1`,
      [tx],
    );
    expect(t.rows[0]).toMatchObject({ status: 'COMPLETED', reopen_count: 1 });
  });

  it('numbers department visits per CORE-03 (same inside a department, +1 on return)', async () => {
    const r = await db.app.query(
      `SELECT d.name, v.visit_no FROM department_visits v JOIN departments d ON d.id = v.department_id
       WHERE v.transaction_id = $1 ORDER BY v.id`,
      [tx],
    );
    expect(r.rows.map((x) => [x.name, x.visit_no])).toEqual([
      ['Legal', 1],
      ['Finance', 1],
      ['Legal', 2],
      ['Single Window', 1],
      ['Single Window', 2], // reopened there (window head)
    ]);
  });

  it('rebuilding the projections from the events gives exactly the stored rows', async () => {
    const p = projectEvents(await loadEvents(tx));
    const visits = await db.app.query(
      `SELECT department_id, visit_no, arrived_at, left_at, arrival_event_id, departure_event_id
       FROM department_visits WHERE transaction_id = $1 ORDER BY id`,
      [tx],
    );
    expect(
      visits.rows.map((v) => ({
        departmentId: v.department_id,
        visitNo: v.visit_no,
        arrivedAt: v.arrived_at,
        leftAt: v.left_at,
        arrivalEventId: Number(v.arrival_event_id),
        departureEventId:
          v.departure_event_id === null ? null : Number(v.departure_event_id),
      })),
    ).toEqual(p.visits);

    const asg = await db.app.query(
      `SELECT user_id, assigned_at, received_at, ended_at, assign_event_id, receive_event_id, end_event_id
       FROM assignments WHERE transaction_id = $1 ORDER BY id`,
      [tx],
    );
    const num = (x: string | null) => (x === null ? null : Number(x));
    expect(
      asg.rows.map((x) => ({
        userId: x.user_id,
        assignedAt: x.assigned_at,
        receivedAt: x.received_at,
        endedAt: x.ended_at,
        assignEventId: Number(x.assign_event_id),
        receiveEventId: num(x.receive_event_id),
        endEventId: num(x.end_event_id),
      })),
    ).toEqual(p.assignments.map(({ visitIndex: _v, ...rest }) => rest));

    const ints = await db.app.query(
      `SELECT status, started_at, ended_at, start_event_id, end_event_id
       FROM status_intervals WHERE transaction_id = $1 ORDER BY id`,
      [tx],
    );
    expect(
      ints.rows.map((x) => ({
        status: x.status,
        startedAt: x.started_at,
        endedAt: x.ended_at,
        startEventId: Number(x.start_event_id),
        endEventId: num(x.end_event_id),
      })),
    ).toEqual(p.intervals);
  });

  it('computes durations from status intervals (closed period before reopen excluded)', async () => {
    const t = (
      await db.app.query(
        `SELECT created_at, closed_at, target_days FROM transactions WHERE id = $1`,
        [tx],
      )
    ).rows[0];
    const ints = (
      await db.app.query(
        `SELECT status, started_at AS "startedAt", ended_at AS "endedAt" FROM status_intervals WHERE transaction_id = $1`,
        [tx],
      )
    ).rows;
    const d = computeDurations(
      {
        createdAt: t.created_at,
        closedAt: t.closed_at,
        targetDays: t.target_days,
        intervals: ints,
      },
      at(200),
    );
    expect(d.elapsedSeconds).toBe(101 * 3600);
    expect(d.activeElapsedSeconds).toBe((101 - 53) * 3600); // closed 47h -> 100h
    expect(d.citizenWaitSeconds).toBe(24 * 3600);
    expect(d.externalSeconds).toBe(10 * 3600);
    expect(d.adminSeconds).toBe((48 - 24 - 10) * 3600);
    expect(d.lateByElapsed).toBe(false); // 48h is not > 48h
    expect(d.lateByAdmin).toBe(false);
  });

  it('department and assignment waits are separate, never double counted', async () => {
    // Finance visit: arrived 30h, head received 31h -> assignment wait 1h, no receipt wait.
    const r = await db.app.query(
      `SELECT v.arrived_at, a.assigned_at, a.received_at
       FROM department_visits v JOIN assignments a ON a.visit_id = v.id
       WHERE v.transaction_id = $1 AND v.department_id = $2`,
      [tx, f.dept.finance],
    );
    const row = r.rows[0];
    expect(row.assigned_at.getTime() - row.arrived_at.getTime()).toBe(1 * H);
    expect(row.received_at.getTime() - row.assigned_at.getTime()).toBe(0);
  });
});

describe('cross-table invariants (deferred, checked at COMMIT)', () => {
  let tx: string;
  beforeEach(async () => {
    tx = (
      await a.create({
        citizenId: f.citizen.owner,
        typeId: f.typeId,
        clerk: f.user.clerk,
      })
    ).id;
  });

  const commit = (sql: string, params: unknown[] = []) =>
    errorOf(inTx(db.app, (c) => c.query(sql, params)));

  it('a status change without its status interval is rolled back', async () => {
    expect(
      await commit(
        `UPDATE transactions SET status = 'CANCELLED', close_reason = 'x', closed_at = now(), closed_by = $2,
        closed_department_id = current_department_id, current_department_id = NULL WHERE id = $1`,
        [tx, f.user.clerk],
      ),
    ).toMatch(/open status interval|last_event_at/);
  });
  it('setting a current user without an assignment is rolled back', async () => {
    expect(
      await commit(
        `UPDATE transactions SET current_user_id = $2 WHERE id = $1`,
        [tx, f.user.ahmad],
      ),
    ).toMatch(/open assignment does not match/);
  });
  it('AT_EXTERNAL without an external transfer is rolled back', async () => {
    expect(
      await commit(
        `UPDATE transactions SET status = 'AT_EXTERNAL', current_user_id = $2 WHERE id = $1`,
        [tx, f.user.ahmad],
      ),
    ).not.toBeNull();
  });
  it('NEW can never be committed', async () => {
    expect(
      await commit(`UPDATE transactions SET status = 'NEW' WHERE id = $1`, [
        tx,
      ]),
    ).toMatch(/NEW is momentary/);
  });
  it('a second open visit or overlapping status intervals are rejected', async () => {
    const e = (
      await db.app.query(
        `SELECT max(id) AS id FROM transaction_events WHERE transaction_id = $1`,
        [tx],
      )
    ).rows[0].id;
    expect(
      await commit(
        `INSERT INTO department_visits (transaction_id, department_id, arrived_at, arrival_event_id) VALUES ($1, $2, now(), $3)`,
        [tx, f.dept.finance, e],
      ),
    ).toMatch(/department_visits_one_open_per_transaction/);
    expect(
      await commit(
        `INSERT INTO status_intervals (transaction_id, status, started_at, ended_at, start_event_id, end_event_id)
                    SELECT $1, 'IN_PROGRESS', created_at, created_at + interval '1 minute', $2, $2 FROM transactions WHERE id = $1`,
        [tx, e],
      ),
    ).toMatch(/status_intervals_no_overlap/);
  });
  it('status intervals with a gap or starting before creation are rolled back', async () => {
    expect(
      await commit(
        `UPDATE status_intervals SET started_at = started_at + interval '1 minute'
                    WHERE transaction_id = $1 AND ended_at IS NULL`,
        [tx],
      ),
    ).toMatch(/contiguous/);
  });
  it('event time cannot go backwards', async () => {
    expect(
      await commit(
        `INSERT INTO transaction_events (transaction_id, type, actor_type, actor_user_id, note, occurred_at)
                    VALUES ($1, 'NOTE_ADDED', 'USER', $2, 'late note', now() - interval '1 day')`,
        [tx, f.user.clerk],
      ),
    ).toMatch(/before the previous event/);
  });
  it('assignment to a user of another department, or a disabled user, is rejected', async () => {
    expect(
      await errorOf(a.assign(tx, f.user.legalHead, f.user.financeEmp)),
    ).toMatch(/does not belong to the visit department/);
    const idle = await inTx(db.app, (c) =>
      insertUser(c, `idle_${Date.now()}`, 'DEPT_EMPLOYEE', f.dept.legal),
    );
    await db.app.query(`UPDATE users SET banned = true WHERE id = $1`, [idle]);
    expect(await errorOf(a.assign(tx, f.user.legalHead, idle))).toMatch(
      /disabled user/,
    );
  });
  it('reasons are required for reject, cancel, reopen and notes', async () => {
    await a.assign(tx, f.user.legalHead, f.user.ahmad);
    await a.receive(tx, f.user.ahmad);
    expect(
      await errorOf(a.setStatus(tx, f.user.ahmad, 'REJECTED', '  ')),
    ).toMatch(/reason_required/);
    expect(
      await errorOf(a.setStatus(tx, f.user.ahmad, 'CANCELLED', null)),
    ).toMatch(/reason_required/);
    expect(
      await commit(
        `INSERT INTO transaction_events (transaction_id, type, actor_type, actor_user_id, note, occurred_at)
                    SELECT $1, 'NOTE_ADDED', 'USER', $2, '', last_event_at FROM transactions WHERE id = $1`,
        [tx, f.user.ahmad],
      ),
    ).toMatch(/reason_required/);
    await a.setStatus(tx, f.user.ahmad, 'REJECTED', 'Forged document');
    expect(await errorOf(a.reopen(tx, f.user.admin, ' '))).toMatch(
      /reason_required/,
    );
  });
  it('a failed action leaves nothing behind (rollback)', async () => {
    const before = (
      await db.app.query(
        `SELECT count(*)::int n FROM transaction_events WHERE transaction_id = $1`,
        [tx],
      )
    ).rows[0].n;
    const counter = (
      await db.app.query(`SELECT last_value FROM tracking_counters`)
    ).rows[0].last_value;
    expect(
      await errorOf(a.assign(tx, f.user.legalHead, f.user.financeEmp)),
    ).not.toBeNull();
    expect(
      await errorOf(
        a.create({
          citizenId: f.citizen.owner,
          typeId: f.typeId,
          clerk: f.user.clerk,
          hold: async () => {
            throw new Error('boom');
          },
        }),
      ),
    ).toBe('boom');
    expect(
      (
        await db.app.query(
          `SELECT count(*)::int n FROM transaction_events WHERE transaction_id = $1`,
          [tx],
        )
      ).rows[0].n,
    ).toBe(before);
    expect(
      (await db.app.query(`SELECT last_value FROM tracking_counters`)).rows[0]
        .last_value,
    ).toBe(counter);
  });
});
