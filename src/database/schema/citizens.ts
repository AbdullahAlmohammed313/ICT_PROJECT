import { relations, sql } from 'drizzle-orm';
import {
  char,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { transactions } from './transactions.js';

const tz = { withTimezone: true } as const;

/** Citizens (FR-01). Never hard-deleted. */
export const citizens = pgTable(
  'citizens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    /** Full (three-part) name as entered. */
    fullName: text('full_name').notNull(),
    /** Normalized copy for search (unified alef / teh marbuta / yeh, no diacritics); computed in the app. */
    fullNameNormalized: text('full_name_normalized').notNull(),
    /** Exactly 11 Latin digits; uniqueness is guaranteed by the database constraint. */
    nationalId: char('national_id', { length: 11 }).notNull().unique(),
    /** 09XXXXXXXX after normalization; not unique. */
    phone: text('phone').notNull(),
    /** WhatsApp number when different from phone; NULL = same as phone or none (policy pending, ERD 10). */
    whatsappPhone: text('whatsapp_phone'),
    createdAt: timestamp('created_at', tz).notNull().defaultNow(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    updatedAt: timestamp('updated_at', tz)
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    updatedBy: uuid('updated_by').references(() => users.id, {
      onDelete: 'restrict',
    }),
  },
  (t) => [
    check('citizens_national_id_format', sql`${t.nationalId} ~ '^[0-9]{11}$'`),
    check('citizens_phone_format', sql`${t.phone} ~ '^09[0-9]{8}$'`),
    check(
      'citizens_whatsapp_format',
      sql`${t.whatsappPhone} IS NULL OR ${t.whatsappPhone} ~ '^09[0-9]{8}$'`,
    ),
    check(
      'citizens_full_name_not_blank',
      sql`length(trim(${t.fullName})) > 0 AND length(trim(${t.fullNameNormalized})) > 0`,
    ),
    // Partial name search (needs the pg_trgm extension, created in the first migration).
    index('citizens_full_name_trgm_idx').using(
      'gin',
      t.fullNameNormalized.op('gin_trgm_ops'),
    ),
    index('citizens_phone_idx').on(t.phone),
    // Every branch of the citizen search OR needs an index, or PostgreSQL scans the table.
    index('citizens_whatsapp_phone_idx').on(t.whatsappPhone),
  ],
);

export const citizensRelations = relations(citizens, ({ many }) => ({
  transactions: many(transactions, { relationName: 'transaction_owner' }),
}));
