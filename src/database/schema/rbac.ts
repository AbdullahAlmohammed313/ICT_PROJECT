import { relations } from 'drizzle-orm';
import {
  boolean,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { permissionScope, roleAnchor } from './enums.js';

const tz = { withTimezone: true } as const;

/**
 * Roles (dynamic RBAC, CORE-06). One role per user: users.role is a FK to
 * roles.code, so Better Auth's role field and RBAC are one source of truth.
 */
export const roles = pgTable('roles', {
  code: text('code').primaryKey(),
  nameAr: text('name_ar').notNull(),
  description: text('description'),
  anchor: roleAnchor('anchor').notNull(),
  /** System roles cannot be deleted or renamed. */
  isSystem: boolean('is_system').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', tz).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', tz)
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

/** Permission catalogue. Codes are defined in code and seeded by migrations, e.g. `transaction.transfer`. */
export const permissions = pgTable('permissions', {
  code: text('code').primaryKey(),
  nameAr: text('name_ar').notNull(),
  category: text('category').notNull(),
  description: text('description'),
});

/** Grants a permission to a role together with its data scope. */
export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleCode: text('role_code')
      .notNull()
      .references(() => roles.code, { onDelete: 'cascade' }),
    permissionCode: text('permission_code')
      .notNull()
      .references(() => permissions.code, { onDelete: 'restrict' }),
    scope: permissionScope('scope').notNull(),
  },
  (t) => [primaryKey({ columns: [t.roleCode, t.permissionCode] })],
);

export const rolesRelations = relations(roles, ({ many }) => ({
  permissions: many(rolePermissions),
  users: many(users),
}));

export const rolePermissionsRelations = relations(
  rolePermissions,
  ({ one }) => ({
    role: one(roles, {
      fields: [rolePermissions.roleCode],
      references: [roles.code],
    }),
    permission: one(permissions, {
      fields: [rolePermissions.permissionCode],
      references: [permissions.code],
    }),
  }),
);
