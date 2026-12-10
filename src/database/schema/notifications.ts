import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { transactionEvents, transactions } from './transactions.js';

const tz = { withTimezone: true } as const;

/** In-app notifications for staff. The API returns only the caller's own rows. */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    recipientUserId: uuid('recipient_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    /** e.g. transaction.assigned, transaction.returned, document.uploaded */
    type: text('type').notNull(),
    transactionId: uuid('transaction_id').references(() => transactions.id, {
      onDelete: 'restrict',
    }),
    eventId: bigint('event_id', { mode: 'number' }).references(
      () => transactionEvents.id,
      { onDelete: 'restrict' },
    ),
    /** Small display payload; never personal data beyond what the recipient may see. */
    payload: jsonb('payload'),
    /** Prevents duplicates, e.g. `${type}:${eventId}:${recipientUserId}`. */
    dedupeKey: text('dedupe_key').unique(),
    createdAt: timestamp('created_at', tz).notNull().defaultNow(),
    readAt: timestamp('read_at', tz),
  },
  (t) => [
    check(
      'notifications_time_order',
      sql`${t.readAt} IS NULL OR ${t.readAt} >= ${t.createdAt}`,
    ),
    index('notifications_recipient_unread_idx')
      .on(t.recipientUserId, t.createdAt)
      .where(sql`${t.readAt} IS NULL`),
    index('notifications_recipient_idx').on(t.recipientUserId, t.createdAt),
  ],
);
