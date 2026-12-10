import { relations, sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { transactionEvents, transactions } from './transactions.js';

const tz = { withTimezone: true } as const;

/** External entities outside the single-window system (courts, other ministries, banks...). */
export const externalEntities = pgTable('external_entities', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull().unique(),
  kind: text('kind'),
  contactInfo: text('contact_info'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', tz).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', tz)
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

/**
 * A transaction leaving to an external entity and coming back.
 * While out: status AT_EXTERNAL, and the internal owner (assignment) stays
 * open, so someone inside is always responsible. The time is shown separately
 * and is not added on top of the department time (ERD 6).
 */
export const externalTransfers = pgTable(
  'external_transfers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    transactionId: uuid('transaction_id')
      .notNull()
      .references(() => transactions.id, { onDelete: 'restrict' }),
    externalEntityId: uuid('external_entity_id')
      .notNull()
      .references(() => externalEntities.id, { onDelete: 'restrict' }),
    reason: text('reason').notNull(),
    /** Outgoing letter number or the entity's reference. */
    referenceNo: text('reference_no'),
    /** Where the file physically is (office, desk...). */
    location: text('location'),
    /** Internal user responsible while it is out. */
    internalOwnerId: uuid('internal_owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    sentAt: timestamp('sent_at', tz).notNull(),
    sentBy: uuid('sent_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    sendEventId: bigint('send_event_id', { mode: 'number' })
      .notNull()
      .references(() => transactionEvents.id, { onDelete: 'restrict' }),
    returnedAt: timestamp('returned_at', tz),
    returnedBy: uuid('returned_by').references(() => users.id, {
      onDelete: 'restrict',
    }),
    returnNote: text('return_note'),
    returnEventId: bigint('return_event_id', { mode: 'number' }).references(
      () => transactionEvents.id,
      { onDelete: 'restrict' },
    ),
  },
  (t) => [
    check(
      'external_transfers_reason_not_blank',
      sql`length(trim(${t.reason})) > 0`,
    ),
    check(
      'external_transfers_return_consistency',
      sql`(${t.returnedAt} IS NULL) = (${t.returnedBy} IS NULL)
          AND (${t.returnedAt} IS NULL) = (${t.returnEventId} IS NULL)`,
    ),
    check(
      'external_transfers_time_order',
      sql`${t.returnedAt} IS NULL OR ${t.returnedAt} >= ${t.sentAt}`,
    ),
    uniqueIndex('external_transfers_one_open_per_transaction')
      .on(t.transactionId)
      .where(sql`${t.returnedAt} IS NULL`),
    index('external_transfers_transaction_idx').on(t.transactionId, t.sentAt),
    index('external_transfers_entity_idx').on(t.externalEntityId, t.sentAt),
  ],
);

export const externalTransfersRelations = relations(
  externalTransfers,
  ({ one }) => ({
    transaction: one(transactions, {
      fields: [externalTransfers.transactionId],
      references: [transactions.id],
    }),
    entity: one(externalEntities, {
      fields: [externalTransfers.externalEntityId],
      references: [externalEntities.id],
    }),
  }),
);
