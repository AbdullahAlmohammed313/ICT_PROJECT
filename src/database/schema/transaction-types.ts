import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { departments } from './organization.js';

const tz = { withTimezone: true } as const;

/** Transaction types and their target duration (FR-02). */
export const transactionTypes = pgTable(
  'transaction_types',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull().unique(),
    description: text('description'),
    /** Target duration in calendar days (1 day = 86400 s, see ERD 6). */
    targetDays: integer('target_days').notNull(),
    /**
     * First department the transaction is routed to automatically at creation (V1.2).
     * It lands with that department's head for assignment. Creation fails with a
     * clear error if this department is inactive.
     */
    initialDepartmentId: uuid('initial_department_id')
      .notNull()
      .references(() => departments.id, { onDelete: 'restrict' }),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', tz).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', tz)
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check('transaction_types_target_days_positive', sql`${t.targetDays} > 0`),
  ],
);

export const transactionTypesRelations = relations(
  transactionTypes,
  ({ one }) => ({
    initialDepartment: one(departments, {
      fields: [transactionTypes.initialDepartmentId],
      references: [departments.id],
    }),
  }),
);
