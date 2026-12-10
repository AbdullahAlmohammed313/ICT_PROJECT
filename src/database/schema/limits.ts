import { sql } from 'drizzle-orm';
import {
  check,
  date,
  integer,
  pgTable,
  primaryKey,
  uuid,
} from 'drizzle-orm/pg-core';
import { citizens } from './citizens.js';
import { counterRole } from './enums.js';

/**
 * Daily transaction counter per person (V1.2 daily limit).
 * Incremented atomically in the creating DB transaction with
 *   INSERT ... ON CONFLICT (citizen_id, local_date, role) DO UPDATE
 *   SET count = count + 1 RETURNING count
 * which also row-locks the counter, so concurrent creations for the same
 * person are serialized. local_date is the Asia/Damascus date.
 * The limit value lives in settings (daily_limit.*); policy pending (ERD 10).
 */
export const dailyTransactionCounters = pgTable(
  'daily_transaction_counters',
  {
    citizenId: uuid('citizen_id')
      .notNull()
      .references(() => citizens.id, { onDelete: 'restrict' }),
    localDate: date('local_date').notNull(),
    role: counterRole('role').notNull(),
    count: integer('count').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.citizenId, t.localDate, t.role] }),
    check('daily_transaction_counters_non_negative', sql`${t.count} >= 0`),
  ],
);
