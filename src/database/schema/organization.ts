import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth.js';

const tz = { withTimezone: true } as const;

/** Directorates: grouping, reports and the DIRECTORATE data scope; transfers target departments (FR-13). */
export const directorates = pgTable('directorates', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull().unique(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', tz).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', tz)
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

/** Departments: transfer targets. The single window is a department flagged is_single_window (FR-13). */
export const departments = pgTable(
  'departments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    directorateId: uuid('directorate_id')
      .notNull()
      .references(() => directorates.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    /**
     * The department head: receives department-level transfers and assigns them.
     * A column (not a role flag) makes "at most one head" structural.
     * Guard trigger: the head must belong to this department and be active.
     */
    headUserId: uuid('head_user_id')
      .unique()
      .references((): any => users.id, { onDelete: 'restrict' }),
    /** The single-window department; exactly one in the system. */
    isSingleWindow: boolean('is_single_window').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', tz).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', tz)
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    unique('departments_directorate_name_unique').on(t.directorateId, t.name),
    uniqueIndex('departments_single_window_unique')
      .on(t.isSingleWindow)
      .where(sql`${t.isSingleWindow} = true`),
    index('departments_directorate_id_idx').on(t.directorateId),
  ],
);

export const directoratesRelations = relations(directorates, ({ many }) => ({
  departments: many(departments),
}));

export const departmentsRelations = relations(departments, ({ one, many }) => ({
  directorate: one(directorates, {
    fields: [departments.directorateId],
    references: [directorates.id],
  }),
  head: one(users, {
    fields: [departments.headUserId],
    references: [users.id],
    relationName: 'department_head',
  }),
  users: many(users, { relationName: 'department_members' }),
}));
