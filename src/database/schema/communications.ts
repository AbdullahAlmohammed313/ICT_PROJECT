import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { communicationChannel, communicationOutcome } from './enums.js';
import { transactionEvents, transactions } from './transactions.js';

const tz = { withTimezone: true } as const;

/**
 * Contact attempts with the citizen (call, WhatsApp...). Records the attempt
 * and what the employee observed; WHATSAPP_OPENED never claims delivery.
 */
export const communications = pgTable(
  'communications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    transactionId: uuid('transaction_id')
      .notNull()
      .references(() => transactions.id, { onDelete: 'restrict' }),
    actorUserId: uuid('actor_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    channel: communicationChannel('channel').notNull(),
    outcome: communicationOutcome('outcome').notNull(),
    /** The number actually used (snapshot). */
    contactValue: text('contact_value'),
    note: text('note'),
    occurredAt: timestamp('occurred_at', tz).notNull(),
    recordedAt: timestamp('recorded_at', tz)
      .notNull()
      .default(sql`clock_timestamp()`),
    eventId: bigint('event_id', { mode: 'number' }).references(
      () => transactionEvents.id,
      { onDelete: 'restrict' },
    ),
  },
  (t) => [
    check(
      'communications_time_order',
      sql`${t.occurredAt} <= ${t.recordedAt} + interval '1 minute'`,
    ),
    index('communications_transaction_idx').on(t.transactionId, t.occurredAt),
  ],
);
