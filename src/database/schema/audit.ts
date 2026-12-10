import {
  bigint,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth.js';

/**
 * Administrative audit log (FR-14): admin actions, citizen edits, successful and failed sign-ins.
 * Append-only (trigger + no UPDATE/DELETE grant for the runtime role).
 * before/after are sanitized in code: never passwords, tokens, session data
 * or file contents.
 */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: bigint('id', { mode: 'number' })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    /** NULL for a failed sign-in with an unknown username. */
    actorId: uuid('actor_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    /** e.g. user.create, user.ban, citizen.update, auth.sign_in, auth.sign_in_failed */
    action: text('action').notNull(),
    entityType: text('entity_type'),
    entityId: text('entity_id'),
    before: jsonb('before'),
    after: jsonb('after'),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index('audit_logs_actor_idx').on(t.actorId, t.createdAt),
    index('audit_logs_entity_idx').on(t.entityType, t.entityId, t.createdAt),
    index('audit_logs_created_at_idx').on(t.createdAt),
  ],
);
