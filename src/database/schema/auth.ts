/**
 * Better Auth tables.
 * Generated with: npx auth generate --config scripts/better-auth-schema.config.ts
 * then edited by hand (edits are marked with "EDITED"):
 *   - timestamptz instead of timestamp (all times are UTC)
 *   - department_id: uuid + foreign key instead of text
 *   - directorate_id: additional field for directorate-anchored roles
 *   - role: NOT NULL + foreign key to roles.code (single source for RBAC)
 *   - username / banned: NOT NULL
 * Any change to the Better Auth config (plugins / additionalFields) requires
 * regenerating and comparing the output with this file.
 */
import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { departments, directorates } from './organization.js';
import { roles } from './rbac.js';

const tz = { withTimezone: true } as const; // EDITED

export const users = pgTable(
  'users',
  {
    id: uuid('id')
      .default(sql`pg_catalog.gen_random_uuid()`)
      .primaryKey(),
    /** Employee full name. */
    name: text('name').notNull(),
    /** Required by Better Auth; generated as <username>@masar.local and never shown in the UI. */
    email: text('email').notNull().unique(),
    emailVerified: boolean('email_verified').default(false).notNull(),
    image: text('image'),
    createdAt: timestamp('created_at', tz).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', tz)
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    // username plugin
    username: text('username').notNull().unique(), // EDITED: NOT NULL
    displayUsername: text('display_username'),
    // admin plugin
    role: text('role')
      .notNull()
      .references(() => roles.code, { onDelete: 'restrict' }), // EDITED
    banned: boolean('banned').default(false).notNull(), // EDITED: true = account disabled
    banReason: text('ban_reason'),
    banExpires: timestamp('ban_expires', tz),
    // additional fields
    departmentId: uuid('department_id').references(() => departments.id, {
      onDelete: 'restrict',
    }), // EDITED
    directorateId: uuid('directorate_id').references(() => directorates.id, {
      onDelete: 'restrict',
    }), // EDITED
  },
  // Role-anchor rules, last-admin and head protection are enforced by
  // triggers in src/database/sql/guards.sql (they need other tables).
  (t) => [
    index('users_department_id_idx').on(t.departmentId),
    index('users_directorate_id_idx').on(t.directorateId),
    index('users_role_idx').on(t.role),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id')
      .default(sql`pg_catalog.gen_random_uuid()`)
      .primaryKey(),
    expiresAt: timestamp('expires_at', tz).notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('created_at', tz).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', tz)
      .$onUpdate(() => new Date())
      .notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    impersonatedBy: text('impersonated_by'),
  },
  (t) => [index('sessions_userId_idx').on(t.userId)],
);

export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id')
      .default(sql`pg_catalog.gen_random_uuid()`)
      .primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', tz),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', tz),
    scope: text('scope'),
    /** Password hash. Never returned by the API. */
    password: text('password'),
    createdAt: timestamp('created_at', tz).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', tz)
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [index('accounts_userId_idx').on(t.userId)],
);

/** Unused for now (no email verification), but required by Better Auth. */
export const verifications = pgTable(
  'verifications',
  {
    id: uuid('id')
      .default(sql`pg_catalog.gen_random_uuid()`)
      .primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', tz).notNull(),
    createdAt: timestamp('created_at', tz).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', tz)
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [index('verifications_identifier_idx').on(t.identifier)],
);

export const usersRelations = relations(users, ({ one, many }) => ({
  department: one(departments, {
    fields: [users.departmentId],
    references: [departments.id],
    relationName: 'department_members',
  }),
  directorate: one(directorates, {
    fields: [users.directorateId],
    references: [directorates.id],
  }),
  roleRef: one(roles, { fields: [users.role], references: [roles.code] }),
  sessions: many(sessions),
  accounts: many(accounts),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
}));

export const accountsRelations = relations(accounts, ({ one }) => ({
  user: one(users, { fields: [accounts.userId], references: [users.id] }),
}));
