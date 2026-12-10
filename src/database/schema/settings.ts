import { jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './auth.js';

/**
 * Business settings. Only keys declared in code are accepted, and each value
 * is validated by its Zod schema before saving; every change is written to
 * audit_logs. Never store secrets here (they belong in .env).
 * Examples: daily_limit.per_owner, daily_limit.per_submitter,
 * access_token.tracking_ttl_days, uploads.max_size_bytes.
 */
export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  description: text('description'),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedBy: uuid('updated_by').references(() => users.id, {
    onDelete: 'restrict',
  }),
});
