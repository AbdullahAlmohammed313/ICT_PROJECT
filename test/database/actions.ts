/**
 * Reference write path used by the schema tests. Each action is ONE database
 * transaction: lock the transaction row, take one action time, write the event,
 * the projections and the current state, then commit. The deferred invariant
 * triggers verify everything at COMMIT. The NestJS services will follow the
 * same steps.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { inTx } from './db';

type Status =
  | 'NEW'
  | 'TRANSFERRED'
  | 'IN_PROGRESS'
  | 'WAITING_CITIZEN'
  | 'DOCUMENTS_REVIEW'
  | 'AT_EXTERNAL'
  | 'REOPENED_REVIEW'
  | 'COMPLETED'
  | 'REJECTED'
  | 'CANCELLED';

const CLOSED = new Set<Status>(['COMPLETED', 'REJECTED', 'CANCELLED']);

export class ActionError extends Error {}

interface Locked {
  id: string;
  status: Status;
  currentDepartmentId: string | null;
  currentUserId: string | null;
  at: Date;
}

async function deptOf(c: PoolClient, userId: string): Promise<string | null> {
  const r = await c.query(`SELECT department_id FROM users WHERE id = $1`, [
    userId,
  ]);
  return r.rows[0]?.department_id ?? null;
}

async function addEvent(
  c: PoolClient,
  e: {
    tx: string;
    type: string;
    from?: Status | null;
    to?: Status | null;
    actor: string;
    at: Date;
    toDept?: string | null;
    toUser?: string | null;
    fromDept?: string | null;
    fromUser?: string | null;
    note?: string | null;
    details?: unknown;
  },
): Promise<number> {
  const r = await c.query(
    `INSERT INTO transaction_events
      (transaction_id, type, from_status, to_status, actor_type, actor_user_id, actor_department_id,
       from_department_id, from_user_id, to_department_id, to_user_id, note, details, occurred_at)
     VALUES ($1, $2, $3, $4, 'USER', $5, (SELECT department_id FROM users WHERE id = $5),
       $6, $7, $8, $9, $10, $11, $12)
     RETURNING id`,
    [
      e.tx,
      e.type,
      e.from ?? null,
      e.to ?? null,
      e.actor,
      e.fromDept ?? null,
      e.fromUser ?? null,
      e.toDept ?? null,
      e.toUser ?? null,
      e.note ?? null,
      e.details ?? null,
      e.at,
    ],
  );
  return Number(r.rows[0].id);
}

async function switchStatus(
  c: PoolClient,
  tx: string,
  status: Status,
  at: Date,
  eventId: number,
) {
  await c.query(
    `UPDATE status_intervals SET ended_at = $2, end_event_id = $3 WHERE transaction_id = $1 AND ended_at IS NULL`,
    [tx, at, eventId],
  );
  await c.query(
    `INSERT INTO status_intervals (transaction_id, status, started_at, start_event_id) VALUES ($1, $2, $3, $4)`,
    [tx, status, at, eventId],
  );
}

async function endAssignment(
  c: PoolClient,
  tx: string,
  at: Date,
  eventId: number,
) {
  await c.query(
    `UPDATE assignments SET ended_at = $2, end_event_id = $3 WHERE transaction_id = $1 AND ended_at IS NULL`,
    [tx, at, eventId],
  );
}

async function endVisit(c: PoolClient, tx: string, at: Date, eventId: number) {
  await c.query(
    `UPDATE department_visits SET left_at = $2, departure_event_id = $3 WHERE transaction_id = $1 AND left_at IS NULL`,
    [tx, at, eventId],
  );
}

async function openVisit(
  c: PoolClient,
  tx: string,
  dept: string,
  at: Date,
  eventId: number,
): Promise<number> {
  const r = await c.query(
    `INSERT INTO department_visits (transaction_id, department_id, arrived_at, arrival_event_id)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [tx, dept, at, eventId],
  );
  return Number(r.rows[0].id);
}

async function openAssignment(
  c: PoolClient,
  tx: string,
  user: string,
  at: Date,
  eventId: number,
  received: boolean,
) {
  await c.query(
    `INSERT INTO assignments (transaction_id, visit_id, user_id, assigned_at, received_at, assign_event_id, receive_event_id)
     VALUES ($1, (SELECT id FROM department_visits WHERE transaction_id = $1 AND left_at IS NULL), $2, $3, $4, $5, $6)`,
    [tx, user, at, received ? at : null, eventId, received ? eventId : null],
  );
}

/** Lock the row and take the action time: greatest(clock_timestamp(), last_event_at). */
async function lock(c: PoolClient, tx: string, at?: Date): Promise<Locked> {
  const r = await c.query(
    `SELECT id, status, current_department_id, current_user_id,
            GREATEST(clock_timestamp(), last_event_at) AS at
     FROM transactions WHERE id = $1 FOR UPDATE`,
    [tx],
  );
  const row = r.rows[0];
  if (!row) throw new ActionError('not found');
  return {
    id: row.id,
    status: row.status,
    currentDepartmentId: row.current_department_id,
    currentUserId: row.current_user_id,
    at: at ?? row.at,
  };
}

async function touch(
  c: PoolClient,
  tx: string,
  at: Date,
  set: Record<string, unknown> = {},
) {
  const cols = Object.keys(set);
  const assignments = cols.map((k, i) => `${k} = $${i + 3}`);
  await c.query(
    `UPDATE transactions SET last_event_at = $2${assignments.length ? ', ' + assignments.join(', ') : ''} WHERE id = $1`,
    [tx, at, ...cols.map((k) => set[k])],
  );
}

export function actions(pool: Pool) {
  return {
    /** Create: counters, transaction, CREATED + TRANSFERRED events, NEW + TRANSFERRED intervals, first visit, QR token. */
    async create(o: {
      citizenId: string;
      typeId: string;
      clerk: string;
      at?: Date;
      dailyLimit?: number;
      submitterId?: string;
      override?: { by: string; reason: string };
      hold?: (c: PoolClient) => Promise<void>;
    }) {
      return inTx(pool, async (c) => {
        const local = await c.query(
          `SELECT EXTRACT(YEAR FROM (clock_timestamp() AT TIME ZONE 'Asia/Damascus'))::int AS y,
                  (clock_timestamp() AT TIME ZONE 'Asia/Damascus')::date AS d`,
        );
        const { y, d } = local.rows[0];
        const counter = await c.query(
          `INSERT INTO tracking_counters (year, last_value) VALUES ($1, 1)
           ON CONFLICT (year) DO UPDATE SET last_value = tracking_counters.last_value + 1
           RETURNING last_value`,
          [y],
        );
        const daily = await c.query(
          `INSERT INTO daily_transaction_counters (citizen_id, local_date, role, count) VALUES ($1, $2, 'OWNER', 1)
           ON CONFLICT (citizen_id, local_date, role) DO UPDATE SET count = daily_transaction_counters.count + 1
           RETURNING count`,
          [o.citizenId, d],
        );
        if (
          o.dailyLimit !== undefined &&
          daily.rows[0].count > o.dailyLimit &&
          !o.override
        ) {
          throw new ActionError('DAILY_LIMIT_REACHED');
        }
        if (o.hold) await o.hold(c);
        const at: Date =
          o.at ?? (await c.query(`SELECT clock_timestamp() AS t`)).rows[0].t;
        const trackingNo = `HMS-${y}-${String(counter.rows[0].last_value).padStart(6, '0')}`;
        const type = (
          await c.query(
            `SELECT t.target_days, t.initial_department_id, d.is_active
           FROM transaction_types t JOIN departments d ON d.id = t.initial_department_id WHERE t.id = $1`,
            [o.typeId],
          )
        ).rows[0];
        if (!type.is_active)
          throw new ActionError('INITIAL_DEPARTMENT_INACTIVE');
        const clerkDept = await deptOf(c, o.clerk);
        const tx = (
          await c.query(
            `INSERT INTO transactions (tracking_no, citizen_id, submitter_citizen_id, type_id, subject, target_days, status,
             current_department_id, last_event_at, created_at, created_by, created_department_id,
             limit_override_by, limit_override_reason)
           VALUES ($1, $2, $3, $4, 'Request', $5, 'TRANSFERRED', $6, $7, $7, $8, $9, $10, $11) RETURNING id`,
            [
              trackingNo,
              o.citizenId,
              o.submitterId ?? null,
              o.typeId,
              type.target_days,
              type.initial_department_id,
              at,
              o.clerk,
              clerkDept,
              o.override?.by ?? null,
              o.override?.reason ?? null,
            ],
          )
        ).rows[0].id as string;
        const e1 = await addEvent(c, {
          tx,
          type: 'CREATED',
          to: 'NEW',
          actor: o.clerk,
          at,
        });
        const e2 = await addEvent(c, {
          tx,
          type: 'TRANSFERRED',
          from: 'NEW',
          to: 'TRANSFERRED',
          actor: o.clerk,
          at,
          fromDept: clerkDept,
          toDept: type.initial_department_id,
        });
        if (o.override) {
          await addEvent(c, {
            tx,
            type: 'LIMIT_OVERRIDDEN',
            actor: o.override.by,
            at,
            note: o.override.reason,
          });
        }
        await c.query(
          `INSERT INTO status_intervals (transaction_id, status, started_at, ended_at, start_event_id, end_event_id)
           VALUES ($1, 'NEW', $2, $2, $3, $4), ($1, 'TRANSFERRED', $2, NULL, $4, NULL)`,
          [tx, at, e1, e2],
        );
        await openVisit(c, tx, type.initial_department_id, at, e2);
        // QR / tracking token: only the hash is stored.
        const raw = randomBytes(32);
        await c.query(
          `INSERT INTO citizen_access_tokens (purpose, transaction_id, citizen_id, token_hash, issued_by, issued_at)
           VALUES ('TRACKING', $1, $2, $3, $4, $5)`,
          [
            tx,
            o.citizenId,
            createHash('sha256').update(raw).digest(),
            o.clerk,
            at,
          ],
        );
        await addEvent(c, {
          tx,
          type: 'ACCESS_TOKEN_ISSUED',
          actor: o.clerk,
          at,
        });
        return { id: tx, trackingNo, token: raw.toString('base64url'), at };
      });
    },

    async assign(tx: string, head: string, toUser: string, at?: Date) {
      return inTx(pool, async (c) => {
        const t = await lock(c, tx, at);
        if (t.status !== 'TRANSFERRED' || t.currentUserId)
          throw new ActionError('NOT_WAITING_ASSIGNMENT');
        const e = await addEvent(c, {
          tx,
          type: 'ASSIGNED',
          from: t.status,
          to: 'TRANSFERRED',
          actor: head,
          at: t.at,
          toDept: t.currentDepartmentId,
          toUser,
        });
        await openAssignment(c, tx, toUser, t.at, e, false);
        await touch(c, tx, t.at, { current_user_id: toUser });
      });
    },

    async receive(
      tx: string,
      user: string,
      o: { at?: Date; pause?: (c: PoolClient) => Promise<void> } = {},
    ) {
      return inTx(pool, async (c) => {
        const t = await lock(c, tx, o.at);
        if (o.pause) await o.pause(c);
        const headOfCurrent =
          (
            await c.query(
              `SELECT 1 FROM departments WHERE id = $1 AND head_user_id = $2`,
              [t.currentDepartmentId, user],
            )
          ).rowCount === 1;
        const mine =
          t.currentUserId === user ||
          (t.currentUserId === null && headOfCurrent);
        if (t.status !== 'TRANSFERRED' || !mine)
          throw new ActionError('CANNOT_RECEIVE');
        const e = await addEvent(c, {
          tx,
          type: 'RECEIVED',
          from: t.status,
          to: 'IN_PROGRESS',
          actor: user,
          at: t.at,
        });
        if (t.currentUserId === user) {
          await c.query(
            `UPDATE assignments SET received_at = $2, receive_event_id = $3 WHERE transaction_id = $1 AND ended_at IS NULL`,
            [tx, t.at, e],
          );
        } else {
          await openAssignment(c, tx, user, t.at, e, true);
        }
        await switchStatus(c, tx, 'IN_PROGRESS', t.at, e);
        await touch(c, tx, t.at, {
          status: 'IN_PROGRESS',
          current_user_id: user,
        });
        return t.at;
      });
    },

    async transfer(
      tx: string,
      user: string,
      toDept: string,
      toUser: string | null = null,
      at?: Date,
    ) {
      return inTx(pool, async (c) => {
        const t = await lock(c, tx, at);
        if (t.status !== 'IN_PROGRESS' || t.currentUserId !== user)
          throw new ActionError('CANNOT_TRANSFER');
        const e = await addEvent(c, {
          tx,
          type: 'TRANSFERRED',
          from: t.status,
          to: 'TRANSFERRED',
          actor: user,
          at: t.at,
          fromDept: t.currentDepartmentId,
          fromUser: user,
          toDept,
          toUser,
        });
        await endAssignment(c, tx, t.at, e);
        if (toDept !== t.currentDepartmentId) {
          await endVisit(c, tx, t.at, e);
          await openVisit(c, tx, toDept, t.at, e);
        }
        if (toUser) await openAssignment(c, tx, toUser, t.at, e, false);
        await switchStatus(c, tx, 'TRANSFERRED', t.at, e);
        await touch(c, tx, t.at, {
          status: 'TRANSFERRED',
          current_department_id: toDept,
          current_user_id: toUser,
        });
      });
    },

    async setStatus(
      tx: string,
      user: string,
      to: Status,
      note: string | null = null,
      at?: Date,
    ) {
      return inTx(pool, async (c) => {
        const t = await lock(c, tx, at);
        if (t.currentUserId !== user) throw new ActionError('NOT_HOLDER');
        const e = await addEvent(c, {
          tx,
          type: 'STATUS_CHANGED',
          from: t.status,
          to,
          actor: user,
          at: t.at,
          note,
        });
        await switchStatus(c, tx, to, t.at, e);
        if (CLOSED.has(to)) {
          const dept = t.currentDepartmentId;
          await endAssignment(c, tx, t.at, e);
          await endVisit(c, tx, t.at, e);
          await touch(c, tx, t.at, {
            status: to,
            current_department_id: null,
            current_user_id: null,
            closed_at: t.at,
            closed_by: user,
            closed_department_id: dept,
            close_reason: to === 'COMPLETED' ? null : note,
          });
        } else {
          await touch(c, tx, t.at, { status: to });
        }
      });
    },

    async sendExternal(tx: string, user: string, entityId: string, at?: Date) {
      return inTx(pool, async (c) => {
        const t = await lock(c, tx, at);
        if (t.status !== 'IN_PROGRESS' || t.currentUserId !== user)
          throw new ActionError('CANNOT_SEND');
        const e = await addEvent(c, {
          tx,
          type: 'SENT_EXTERNAL',
          from: t.status,
          to: 'AT_EXTERNAL',
          actor: user,
          at: t.at,
        });
        await c.query(
          `INSERT INTO external_transfers (transaction_id, external_entity_id, reason, internal_owner_id, sent_at, sent_by, send_event_id)
           VALUES ($1, $2, 'Court opinion needed', $3, $4, $3, $5)`,
          [tx, entityId, user, t.at, e],
        );
        await switchStatus(c, tx, 'AT_EXTERNAL', t.at, e);
        await touch(c, tx, t.at, { status: 'AT_EXTERNAL' });
      });
    },

    async returnExternal(tx: string, user: string, at?: Date) {
      return inTx(pool, async (c) => {
        const t = await lock(c, tx, at);
        if (t.status !== 'AT_EXTERNAL') throw new ActionError('NOT_EXTERNAL');
        const e = await addEvent(c, {
          tx,
          type: 'RETURNED_EXTERNAL',
          from: t.status,
          to: 'IN_PROGRESS',
          actor: user,
          at: t.at,
        });
        await c.query(
          `UPDATE external_transfers SET returned_at = $2, returned_by = $3, return_event_id = $4
           WHERE transaction_id = $1 AND returned_at IS NULL`,
          [tx, t.at, user, e],
        );
        await switchStatus(c, tx, 'IN_PROGRESS', t.at, e);
        await touch(c, tx, t.at, { status: 'IN_PROGRESS' });
      });
    },

    async reopen(tx: string, actor: string, reason: string, at?: Date) {
      return inTx(pool, async (c) => {
        const t = await lock(c, tx, at);
        if (!CLOSED.has(t.status)) throw new ActionError('NOT_CLOSED');
        const d = (
          await c.query(
            `SELECT d.id, d.head_user_id FROM transactions t JOIN departments d ON d.id = t.closed_department_id WHERE t.id = $1`,
            [tx],
          )
        ).rows[0];
        if (!d.head_user_id) throw new ActionError('NO_HEAD');
        const e = await addEvent(c, {
          tx,
          type: 'REOPENED',
          from: t.status,
          to: 'REOPENED_REVIEW',
          actor,
          at: t.at,
          toDept: d.id,
          toUser: d.head_user_id,
          note: reason,
        });
        await openVisit(c, tx, d.id, t.at, e);
        await openAssignment(c, tx, d.head_user_id, t.at, e, true);
        await switchStatus(c, tx, 'REOPENED_REVIEW', t.at, e);
        await c.query(
          `UPDATE transactions SET status = 'REOPENED_REVIEW', current_department_id = $2, current_user_id = $3,
             closed_at = NULL, closed_by = NULL, closed_department_id = NULL, close_reason = NULL,
             reopen_count = reopen_count + 1, last_event_at = $4
           WHERE id = $1`,
          [tx, d.id, d.head_user_id, t.at],
        );
      });
    },
  };
}
