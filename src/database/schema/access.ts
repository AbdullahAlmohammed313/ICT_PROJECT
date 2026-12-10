import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  index,
  integer,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './auth.js';
import { citizens } from './citizens.js';
import { documentRequests } from './documents.js';
import { accessTokenPurpose } from './enums.js';
import { transactions } from './transactions.js';

const tz = { withTimezone: true } as const;
const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

/**
 * Citizen access tokens (V1.2): the QR on the receipt and document-upload links.
 *
 * The QR encodes a URL with a random 256-bit token: /t/<token>. The token row
 * links that token to the transaction, the citizen who owns it, and the
 * employee who issued it. The URL itself never contains the transaction id
 * or citizen id, and the tracking number alone grants nothing.
 *
 * Only SHA-256(token) is stored. The raw token exists once, when the receipt is
 * printed; a reprint issues a new token and revokes the old one.
 */
export const citizenAccessTokens = pgTable(
  'citizen_access_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    purpose: accessTokenPurpose('purpose').notNull(),
    transactionId: uuid('transaction_id')
      .notNull()
      .references((): any => transactions.id, { onDelete: 'restrict' }),
    citizenId: uuid('citizen_id')
      .notNull()
      .references(() => citizens.id, { onDelete: 'restrict' }),
    /** Required for UPLOAD tokens: the upload is limited to this one request. */
    documentRequestId: uuid('document_request_id').references(
      (): any => documentRequests.id,
      { onDelete: 'restrict' },
    ),
    tokenHash: bytea('token_hash').notNull().unique(),
    issuedBy: uuid('issued_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    issuedAt: timestamp('issued_at', tz).notNull(),
    /** NULL = no expiry (policy pending, ERD 10). */
    expiresAt: timestamp('expires_at', tz),
    revokedAt: timestamp('revoked_at', tz),
    revokedBy: uuid('revoked_by').references(() => users.id, {
      onDelete: 'restrict',
    }),
    lastUsedAt: timestamp('last_used_at', tz),
    useCount: integer('use_count').notNull().default(0),
  },
  (t) => [
    check(
      'citizen_access_tokens_purpose_consistency',
      sql`(${t.purpose} = 'UPLOAD') = (${t.documentRequestId} IS NOT NULL)`,
    ),
    check(
      'citizen_access_tokens_hash_length',
      sql`octet_length(${t.tokenHash}) = 32`,
    ),
    check(
      'citizen_access_tokens_time_order',
      sql`(${t.expiresAt} IS NULL OR ${t.expiresAt} > ${t.issuedAt})
          AND (${t.revokedAt} IS NULL OR ${t.revokedAt} >= ${t.issuedAt})`,
    ),
    check(
      'citizen_access_tokens_revoke_consistency',
      sql`(${t.revokedAt} IS NULL) = (${t.revokedBy} IS NULL)`,
    ),
    check('citizen_access_tokens_use_count', sql`${t.useCount} >= 0`),
    // One live tracking token per transaction (a reprint revokes the old one).
    uniqueIndex('citizen_access_tokens_one_live_tracking')
      .on(t.transactionId)
      .where(sql`${t.purpose} = 'TRACKING' AND ${t.revokedAt} IS NULL`),
    index('citizen_access_tokens_transaction_idx').on(t.transactionId),
  ],
);
