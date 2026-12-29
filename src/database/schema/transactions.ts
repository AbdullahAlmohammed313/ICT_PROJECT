import { relations, sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { citizenAccessTokens } from './access.js';
import { users } from './auth.js';
import { citizens } from './citizens.js';
import { actorType, transactionEventType, transactionStatus } from './enums.js';
import { departments } from './organization.js';
import { transactionTypes } from './transaction-types.js';

const tz = { withTimezone: true } as const;
const CLOSED = sql.raw(`'COMPLETED','REJECTED','CANCELLED'`);

/**
 * Yearly tracking-number counter: HMS-2026-000123.
 * Incremented with INSERT ... ON CONFLICT DO UPDATE ... RETURNING inside the
 * creating DB transaction: unique, and gap-free because a rollback also rolls
 * the counter back. The year is the Asia/Damascus local year.
 */
export const trackingCounters = pgTable(
  'tracking_counters',
  {
    year: smallint('year').primaryKey(),
    lastValue: integer('last_value').notNull().default(0),
  },
  (t) => [check('tracking_counters_non_negative', sql`${t.lastValue} >= 0`)],
);

/**
 * A citizen transaction: CURRENT state only (FR-03, FR-07).
 * History lives in transaction_events. Durations come from the projections
 * department_visits, assignments and status_intervals (all rebuildable from events).
 */
export const transactions = pgTable(
  'transactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    trackingNo: text('tracking_no').notNull().unique(),
    citizenId: uuid('citizen_id')
      .notNull()
      .references(() => citizens.id, { onDelete: 'restrict' }),
    /**
     * The person who physically submitted it, when different from the owner
     * (anti-"broker" policy, pending decision). NULL = the owner submitted it.
     */
    submitterCitizenId: uuid('submitter_citizen_id').references(
      () => citizens.id,
      { onDelete: 'restrict' },
    ),
    typeId: uuid('type_id')
      .notNull()
      .references(() => transactionTypes.id, { onDelete: 'restrict' }),
    subject: text('subject').notNull(),
    description: text('description'),
    notes: text('notes'),
    /** Snapshot of the type's target at creation, so editing a type never re-judges old transactions. */
    targetDays: integer('target_days').notNull(),

    status: transactionStatus('status').notNull(),
    /** Current holder department. NULL only when closed. */
    currentDepartmentId: uuid('current_department_id').references(
      () => departments.id,
      { onDelete: 'restrict' },
    ),
    /** Current holder user. NULL = waiting for the department head to assign, or closed. */
    currentUserId: uuid('current_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),

    /** Number of times it was reopened; each closure cycle is visible in the events. */
    reopenCount: smallint('reopen_count').notNull().default(0),
    /** Time of the latest event. New actions use greatest(clock_timestamp(), last_event_at) so time never goes backwards. */
    lastEventAt: timestamp('last_event_at', tz).notNull(),

    /** Daily-limit exception granted at creation (who and why). */
    limitOverrideBy: uuid('limit_override_by').references(() => users.id, {
      onDelete: 'restrict',
    }),
    limitOverrideReason: text('limit_override_reason'),

    createdAt: timestamp('created_at', tz).notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdDepartmentId: uuid('created_department_id')
      .notNull()
      .references(() => departments.id, { onDelete: 'restrict' }),

    /** Latest closure. Cleared on reopen; earlier closures stay in the events. */
    closedAt: timestamp('closed_at', tz),
    closedBy: uuid('closed_by').references(() => users.id, {
      onDelete: 'restrict',
    }),
    /** Department where it was closed; decides which department head may reopen it. */
    closedDepartmentId: uuid('closed_department_id').references(
      () => departments.id,
      { onDelete: 'restrict' },
    ),
    /** Reason for the latest rejection or cancellation. */
    closeReason: text('close_reason'),

    /** Last write to this row (any action). */
    updatedAt: timestamp('updated_at', tz)
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    // Single-row rules. Rules that span tables (open visit / assignment /
    // status interval match this row) are deferred constraint triggers in
    // src/database/sql/consistency.sql.
    check(
      'transactions_closed_consistency',
      sql`(${t.status} IN (${CLOSED}))
          = (${t.closedAt} IS NOT NULL AND ${t.closedBy} IS NOT NULL
             AND ${t.closedDepartmentId} IS NOT NULL
             AND ${t.currentDepartmentId} IS NULL AND ${t.currentUserId} IS NULL)`,
    ),
    check(
      'transactions_open_has_department',
      sql`${t.status} IN (${CLOSED}) OR ${t.currentDepartmentId} IS NOT NULL`,
    ),
    // Only TRANSFERRED may sit at department level (waiting for the head).
    check(
      'transactions_holder_user_required',
      sql`${t.status} IN (${CLOSED}) OR ${t.status} IN ('NEW','TRANSFERRED') OR ${t.currentUserId} IS NOT NULL`,
    ),
    check(
      'transactions_close_reason_required',
      sql`${t.status} NOT IN ('REJECTED','CANCELLED')
          OR (${t.closeReason} IS NOT NULL AND length(trim(${t.closeReason})) > 0)`,
    ),
    check(
      'transactions_limit_override_consistency',
      sql`(${t.limitOverrideBy} IS NULL AND ${t.limitOverrideReason} IS NULL)
          OR (${t.limitOverrideBy} IS NOT NULL AND length(trim(${t.limitOverrideReason})) > 0)`,
    ),
    check(
      'transactions_submitter_differs',
      sql`${t.submitterCitizenId} IS NULL OR ${t.submitterCitizenId} <> ${t.citizenId}`,
    ),
    check('transactions_target_days_positive', sql`${t.targetDays} > 0`),
    check('transactions_reopen_count_non_negative', sql`${t.reopenCount} >= 0`),
    check(
      'transactions_time_order',
      sql`${t.lastEventAt} >= ${t.createdAt} AND (${t.closedAt} IS NULL OR ${t.closedAt} >= ${t.createdAt})`,
    ),
    index('transactions_status_idx').on(t.status),
    index('transactions_current_user_idx').on(t.currentUserId, t.status),
    index('transactions_current_department_idx').on(
      t.currentDepartmentId,
      t.status,
    ),
    index('transactions_citizen_idx').on(t.citizenId, t.createdAt),
    index('transactions_submitter_idx').on(t.submitterCitizenId, t.createdAt),
    index('transactions_type_created_idx').on(t.typeId, t.createdAt),
    index('transactions_created_at_idx').on(t.createdAt),
    index('transactions_closed_at_idx').on(t.closedAt),
  ],
);

/**
 * Movement log: the single source of truth (FR-08, FR-14).
 * Append-only: triggers reject UPDATE / DELETE / TRUNCATE, and the runtime DB
 * role has no such privileges (src/database/sql/roles.sql).
 * Order by id: all events of one action share the same occurred_at.
 */
export const transactionEvents = pgTable(
  'transaction_events',
  {
    id: bigint('id', { mode: 'number' })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    transactionId: uuid('transaction_id')
      .notNull()
      .references(() => transactions.id, { onDelete: 'restrict' }),
    type: transactionEventType('type').notNull(),
    fromStatus: transactionStatus('from_status'),
    toStatus: transactionStatus('to_status'),

    actorType: actorType('actor_type').notNull(),
    /** Set when actor_type = USER. */
    actorUserId: uuid('actor_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    /** Set when actor_type = CITIZEN: the access token used (never the raw token). */
    actorAccessTokenId: uuid('actor_access_token_id').references(
      () => citizenAccessTokens.id,
      { onDelete: 'restrict' },
    ),
    /** Actor's department at event time (snapshot; the user may move departments later). */
    actorDepartmentId: uuid('actor_department_id').references(
      () => departments.id,
      { onDelete: 'restrict' },
    ),

    fromDepartmentId: uuid('from_department_id').references(
      () => departments.id,
      { onDelete: 'restrict' },
    ),
    fromUserId: uuid('from_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    toDepartmentId: uuid('to_department_id').references(() => departments.id, {
      onDelete: 'restrict',
    }),
    toUserId: uuid('to_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    /** Transfer note, or the reason for reject / cancel / reopen / redirect / override, or the note text. */
    note: text('note'),
    /** Event-specific references, e.g. {"documentRequestId": "...", "externalTransferId": "..."}. */
    details: jsonb('details'),
    /** Business time of the action: one clock_timestamp() taken after the row lock (ERD 7). */
    occurredAt: timestamp('occurred_at', tz).notNull(),
    /** Insert time, for diagnostics. */
    recordedAt: timestamp('recorded_at', tz)
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (t) => [
    check(
      'transaction_events_actor_consistency',
      sql`(${t.actorType} = 'USER' AND ${t.actorUserId} IS NOT NULL AND ${t.actorAccessTokenId} IS NULL)
          OR (${t.actorType} = 'CITIZEN' AND ${t.actorUserId} IS NULL AND ${t.actorAccessTokenId} IS NOT NULL)
          OR (${t.actorType} = 'SYSTEM' AND ${t.actorUserId} IS NULL AND ${t.actorAccessTokenId} IS NULL)`,
    ),
    check(
      'transaction_events_reason_required',
      sql`NOT (${t.type} IN ('REOPENED','REDIRECTED','LIMIT_OVERRIDDEN')
               OR (${t.type} = 'STATUS_CHANGED' AND ${t.toStatus} IN ('REJECTED','CANCELLED'))
               OR ${t.type} = 'NOTE_ADDED')
          OR (${t.note} IS NOT NULL AND length(trim(${t.note})) > 0)`,
    ),
    index('transaction_events_transaction_idx').on(t.transactionId, t.id),
    index('transaction_events_actor_idx').on(t.actorUserId, t.occurredAt),
  ],
);

/**
 * Department visits (projection, CORE-03): one row per stay of the
 * transaction in a department, from arrival until it leaves.
 * visit_no stays the same while it moves between people inside the
 * department and increases only when it comes back after leaving.
 * visit_no is set by a trigger (max + 1), never by the application.
 */
export const departmentVisits = pgTable(
  'department_visits',
  {
    id: bigint('id', { mode: 'number' })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    transactionId: uuid('transaction_id')
      .notNull()
      .references(() => transactions.id, { onDelete: 'restrict' }),
    departmentId: uuid('department_id')
      .notNull()
      .references(() => departments.id, { onDelete: 'restrict' }),
    visitNo: smallint('visit_no').notNull().default(0),
    arrivedAt: timestamp('arrived_at', tz).notNull(),
    leftAt: timestamp('left_at', tz),
    arrivalEventId: bigint('arrival_event_id', { mode: 'number' })
      .notNull()
      .references(() => transactionEvents.id, { onDelete: 'restrict' }),
    departureEventId: bigint('departure_event_id', {
      mode: 'number',
    }).references(() => transactionEvents.id, { onDelete: 'restrict' }),
  },
  (t) => [
    unique('department_visits_number_unique').on(
      t.transactionId,
      t.departmentId,
      t.visitNo,
    ),
    uniqueIndex('department_visits_one_open_per_transaction')
      .on(t.transactionId)
      .where(sql`${t.leftAt} IS NULL`),
    check(
      'department_visits_time_order',
      sql`${t.leftAt} IS NULL OR ${t.leftAt} >= ${t.arrivedAt}`,
    ),
    check(
      'department_visits_departure_consistency',
      sql`(${t.leftAt} IS NULL) = (${t.departureEventId} IS NULL)`,
    ),
    check('department_visits_visit_positive', sql`${t.visitNo} > 0`),
    index('department_visits_transaction_idx').on(t.transactionId, t.arrivedAt),
    index('department_visits_department_idx').on(t.departmentId, t.arrivedAt),
  ],
);

/**
 * Assignments (projection, CORE-03): one row per user being responsible
 * inside a visit. Assignment wait = visit.arrived_at to the first assigned_at
 * (no user yet). Receipt wait = assigned_at to received_at. Responsibility =
 * received_at to ended_at. A head who receives himself gets a new row
 * (assigned_at = received_at), so the assignment wait is never overwritten.
 */
export const assignments = pgTable(
  'assignments',
  {
    id: bigint('id', { mode: 'number' })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    /** Denormalized from the visit for indexes and the one-open rule. */
    transactionId: uuid('transaction_id')
      .notNull()
      .references(() => transactions.id, { onDelete: 'restrict' }),
    visitId: bigint('visit_id', { mode: 'number' })
      .notNull()
      .references(() => departmentVisits.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    assignedAt: timestamp('assigned_at', tz).notNull(),
    receivedAt: timestamp('received_at', tz),
    endedAt: timestamp('ended_at', tz),
    assignEventId: bigint('assign_event_id', { mode: 'number' })
      .notNull()
      .references(() => transactionEvents.id, { onDelete: 'restrict' }),
    receiveEventId: bigint('receive_event_id', { mode: 'number' }).references(
      () => transactionEvents.id,
      { onDelete: 'restrict' },
    ),
    endEventId: bigint('end_event_id', { mode: 'number' }).references(
      () => transactionEvents.id,
      { onDelete: 'restrict' },
    ),
  },
  (t) => [
    uniqueIndex('assignments_one_open_per_transaction')
      .on(t.transactionId)
      .where(sql`${t.endedAt} IS NULL`),
    check(
      'assignments_time_order',
      sql`(${t.receivedAt} IS NULL OR ${t.receivedAt} >= ${t.assignedAt})
          AND (${t.endedAt} IS NULL OR ${t.endedAt} >= COALESCE(${t.receivedAt}, ${t.assignedAt}))`,
    ),
    check(
      'assignments_receive_consistency',
      sql`(${t.receivedAt} IS NULL) = (${t.receiveEventId} IS NULL)`,
    ),
    check(
      'assignments_end_consistency',
      sql`(${t.endedAt} IS NULL) = (${t.endEventId} IS NULL)`,
    ),
    index('assignments_visit_idx').on(t.visitId),
    index('assignments_user_idx').on(t.userId, t.assignedAt),
    index('assignments_transaction_idx').on(t.transactionId, t.assignedAt),
  ],
);

/**
 * Status intervals (projection, CORE-03): one row per period in a status.
 * The basis for citizen-wait, external, review and closed-period durations.
 * Overlap is impossible: EXCLUDE constraint in src/database/sql/consistency.sql.
 */
export const statusIntervals = pgTable(
  'status_intervals',
  {
    id: bigint('id', { mode: 'number' })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    transactionId: uuid('transaction_id')
      .notNull()
      .references(() => transactions.id, { onDelete: 'restrict' }),
    status: transactionStatus('status').notNull(),
    startedAt: timestamp('started_at', tz).notNull(),
    endedAt: timestamp('ended_at', tz),
    startEventId: bigint('start_event_id', { mode: 'number' })
      .notNull()
      .references(() => transactionEvents.id, { onDelete: 'restrict' }),
    endEventId: bigint('end_event_id', { mode: 'number' }).references(
      () => transactionEvents.id,
      { onDelete: 'restrict' },
    ),
  },
  (t) => [
    uniqueIndex('status_intervals_one_open_per_transaction')
      .on(t.transactionId)
      .where(sql`${t.endedAt} IS NULL`),
    check(
      'status_intervals_time_order',
      sql`${t.endedAt} IS NULL OR ${t.endedAt} >= ${t.startedAt}`,
    ),
    check(
      'status_intervals_end_consistency',
      sql`(${t.endedAt} IS NULL) = (${t.endEventId} IS NULL)`,
    ),
    index('status_intervals_transaction_idx').on(t.transactionId, t.startedAt),
    index('status_intervals_status_idx').on(t.status, t.startedAt),
  ],
);

export const transactionsRelations = relations(
  transactions,
  ({ one, many }) => ({
    citizen: one(citizens, {
      fields: [transactions.citizenId],
      references: [citizens.id],
      relationName: 'transaction_owner',
    }),
    type: one(transactionTypes, {
      fields: [transactions.typeId],
      references: [transactionTypes.id],
    }),
    currentDepartment: one(departments, {
      fields: [transactions.currentDepartmentId],
      references: [departments.id],
    }),
    currentUser: one(users, {
      fields: [transactions.currentUserId],
      references: [users.id],
    }),
    events: many(transactionEvents),
    visits: many(departmentVisits),
    assignments: many(assignments),
    statusIntervals: many(statusIntervals),
  }),
);

export const transactionEventsRelations = relations(
  transactionEvents,
  ({ one }) => ({
    transaction: one(transactions, {
      fields: [transactionEvents.transactionId],
      references: [transactions.id],
    }),
    actorUser: one(users, {
      fields: [transactionEvents.actorUserId],
      references: [users.id],
    }),
  }),
);

export const departmentVisitsRelations = relations(
  departmentVisits,
  ({ one, many }) => ({
    transaction: one(transactions, {
      fields: [departmentVisits.transactionId],
      references: [transactions.id],
    }),
    department: one(departments, {
      fields: [departmentVisits.departmentId],
      references: [departments.id],
    }),
    assignments: many(assignments),
  }),
);

export const assignmentsRelations = relations(assignments, ({ one }) => ({
  transaction: one(transactions, {
    fields: [assignments.transactionId],
    references: [transactions.id],
  }),
  visit: one(departmentVisits, {
    fields: [assignments.visitId],
    references: [departmentVisits.id],
  }),
  user: one(users, { fields: [assignments.userId], references: [users.id] }),
}));

export const statusIntervalsRelations = relations(
  statusIntervals,
  ({ one }) => ({
    transaction: one(transactions, {
      fields: [statusIntervals.transactionId],
      references: [transactions.id],
    }),
  }),
);
