import { relations, sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { citizenAccessTokens } from './access.js';
import { users } from './auth.js';
import {
  documentRequestStatus,
  requestedDocumentStatus,
  uploadReviewStatus,
  uploadScanStatus,
  uploadSource,
} from './enums.js';
import { transactionTypes } from './transaction-types.js';
import { transactions } from './transactions.js';

const tz = { withTimezone: true } as const;

/** Document catalogue, e.g. "national ID copy", "family statement". */
export const documentTypes = pgTable(
  'document_types',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull().unique(),
    description: text('description'),
    /** Allowed MIME types, e.g. {application/pdf,image/jpeg}. */
    allowedMimeTypes: text('allowed_mime_types').array().notNull(),
    maxSizeBytes: integer('max_size_bytes').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', tz).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', tz)
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check('document_types_max_size_positive', sql`${t.maxSizeBytes} > 0`),
    check(
      'document_types_mime_not_empty',
      sql`cardinality(${t.allowedMimeTypes}) > 0`,
    ),
  ],
);

/** Documents a transaction type requires (type 1:N requirements). */
export const typeRequirements = pgTable(
  'type_requirements',
  {
    transactionTypeId: uuid('transaction_type_id')
      .notNull()
      .references(() => transactionTypes.id, { onDelete: 'cascade' }),
    documentTypeId: uuid('document_type_id')
      .notNull()
      .references(() => documentTypes.id, { onDelete: 'restrict' }),
    isMandatory: boolean('is_mandatory').notNull().default(true),
    notes: text('notes'),
    sortOrder: smallint('sort_order').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.transactionTypeId, t.documentTypeId] })],
);

/** A request to the citizen for missing documents (transaction 1:N requests). */
export const documentRequests = pgTable(
  'document_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    transactionId: uuid('transaction_id')
      .notNull()
      .references((): any => transactions.id, { onDelete: 'restrict' }),
    status: documentRequestStatus('status').notNull().default('OPEN'),
    /** What the citizen is told. */
    message: text('message').notNull(),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    requestedAt: timestamp('requested_at', tz).notNull(),
    dueAt: timestamp('due_at', tz),
    closedAt: timestamp('closed_at', tz),
    closedBy: uuid('closed_by').references(() => users.id, {
      onDelete: 'restrict',
    }),
  },
  (t) => [
    check(
      'document_requests_closed_consistency',
      sql`(${t.status} IN ('COMPLETED','CANCELLED')) = (${t.closedAt} IS NOT NULL)`,
    ),
    check(
      'document_requests_message_not_blank',
      sql`length(trim(${t.message})) > 0`,
    ),
    index('document_requests_transaction_idx').on(
      t.transactionId,
      t.requestedAt,
    ),
  ],
);

/**
 * One requested item. The name and mandatory flag are snapshots taken when the
 * request was made, so later catalogue edits never change history.
 */
export const requestedDocuments = pgTable(
  'requested_documents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => documentRequests.id, { onDelete: 'restrict' }),
    /** NULL for an ad-hoc item not in the catalogue. */
    documentTypeId: uuid('document_type_id').references(
      () => documentTypes.id,
      { onDelete: 'restrict' },
    ),
    titleSnapshot: text('title_snapshot').notNull(),
    isMandatory: boolean('is_mandatory').notNull(),
    status: requestedDocumentStatus('status').notNull().default('PENDING'),
  },
  (t) => [
    check(
      'requested_documents_title_not_blank',
      sql`length(trim(${t.titleSnapshot})) > 0`,
    ),
    index('requested_documents_request_idx').on(t.requestId),
  ],
);

/**
 * Upload attempts (item 1:N uploads). A re-upload adds a row; nothing is
 * overwritten. Files live in private storage under storage_key; the database
 * never holds file content.
 */
export const documentUploads = pgTable(
  'document_uploads',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    requestedDocumentId: uuid('requested_document_id')
      .notNull()
      .references(() => requestedDocuments.id, { onDelete: 'restrict' }),
    source: uploadSource('source').notNull(),
    uploadedByUserId: uuid('uploaded_by_user_id').references(() => users.id, {
      onDelete: 'restrict',
    }),
    accessTokenId: uuid('access_token_id').references(
      () => citizenAccessTokens.id,
      { onDelete: 'restrict' },
    ),
    uploadedAt: timestamp('uploaded_at', tz).notNull(),
    storageKey: text('storage_key').notNull().unique(),
    originalFilename: text('original_filename').notNull(),
    /** Detected from content, not trusted from the client. */
    mimeType: text('mime_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    sha256: char('sha256', { length: 64 }).notNull(),
    scanStatus: uploadScanStatus('scan_status').notNull().default('PENDING'),
    reviewStatus: uploadReviewStatus('review_status')
      .notNull()
      .default('PENDING'),
    reviewedBy: uuid('reviewed_by').references(() => users.id, {
      onDelete: 'restrict',
    }),
    reviewedAt: timestamp('reviewed_at', tz),
    rejectionReason: text('rejection_reason'),
  },
  (t) => [
    check(
      'document_uploads_source_consistency',
      sql`(${t.source} = 'STAFF' AND ${t.uploadedByUserId} IS NOT NULL AND ${t.accessTokenId} IS NULL)
          OR (${t.source} = 'CITIZEN_LINK' AND ${t.uploadedByUserId} IS NULL AND ${t.accessTokenId} IS NOT NULL)`,
    ),
    check('document_uploads_size_positive', sql`${t.sizeBytes} > 0`),
    check(
      'document_uploads_review_consistency',
      sql`(${t.reviewStatus} = 'PENDING') = (${t.reviewedAt} IS NULL AND ${t.reviewedBy} IS NULL)`,
    ),
    check(
      'document_uploads_rejection_reason',
      sql`${t.reviewStatus} <> 'REJECTED'
          OR (${t.rejectionReason} IS NOT NULL AND length(trim(${t.rejectionReason})) > 0)`,
    ),
    check(
      'document_uploads_time_order',
      sql`${t.reviewedAt} IS NULL OR ${t.reviewedAt} >= ${t.uploadedAt}`,
    ),
    index('document_uploads_item_idx').on(t.requestedDocumentId, t.uploadedAt),
  ],
);

export const documentRequestsRelations = relations(
  documentRequests,
  ({ one, many }) => ({
    transaction: one(transactions, {
      fields: [documentRequests.transactionId],
      references: [transactions.id],
    }),
    items: many(requestedDocuments),
  }),
);

export const requestedDocumentsRelations = relations(
  requestedDocuments,
  ({ one, many }) => ({
    request: one(documentRequests, {
      fields: [requestedDocuments.requestId],
      references: [documentRequests.id],
    }),
    documentType: one(documentTypes, {
      fields: [requestedDocuments.documentTypeId],
      references: [documentTypes.id],
    }),
    uploads: many(documentUploads),
  }),
);

export const documentUploadsRelations = relations(
  documentUploads,
  ({ one }) => ({
    item: one(requestedDocuments, {
      fields: [documentUploads.requestedDocumentId],
      references: [requestedDocuments.id],
    }),
  }),
);
