import { pgEnum } from 'drizzle-orm/pg-core';

/**
 * System role codes seeded by the first migration. Roles live in the `roles`
 * table (dynamic RBAC); these codes are referenced by seeds and tests only.
 */
export const SYSTEM_ROLES = [
  'ADMIN',
  'DIRECTORATE_MANAGER',
  'DEPT_HEAD',
  'DEPT_EMPLOYEE',
  'WINDOW_CLERK',
] as const;
export type SystemRole = (typeof SYSTEM_ROLES)[number];

/** Which organizational unit a role is anchored to (decides the user's data scope). */
export const roleAnchor = pgEnum('role_anchor', [
  'NONE', // global (e.g. ADMIN)
  'DEPARTMENT', // user must have department_id
  'DIRECTORATE', // user must have directorate_id
]);

/** Data scope granted together with a permission. */
export const permissionScope = pgEnum('permission_scope', [
  'OWN', // records the user holds or touched
  'DEPARTMENT', // records that are / were in the user's department
  'DIRECTORATE', // records in any department of the user's directorate
  'ALL',
]);

/** Transaction statuses (DECISIONS.md section 3, ERD.md section 4). Lateness is an indicator, never a status. */
export const transactionStatus = pgEnum('transaction_status', [
  'NEW', // momentary: recorded at creation, then immediately TRANSFERRED
  'TRANSFERRED', // waiting to be assigned (no user) or received (user set)
  'IN_PROGRESS', // received and being processed
  'WAITING_CITIZEN', // waiting for the citizen (missing documents / information)
  'DOCUMENTS_REVIEW', // citizen submitted documents; staff reviewing them
  'AT_EXTERNAL', // sent to an external entity; internal owner unchanged
  'REOPENED_REVIEW', // reopened after closing; with the department head
  'COMPLETED', // closed: done
  'REJECTED', // closed: rejected (reason required)
  'CANCELLED', // closed: cancelled (reason required)
]);
export type TransactionStatus = (typeof transactionStatus.enumValues)[number];

export const CLOSED_STATUSES = [
  'COMPLETED',
  'REJECTED',
  'CANCELLED',
] as const satisfies readonly TransactionStatus[];

/** Movement-log event types. */
export const transactionEventType = pgEnum('transaction_event_type', [
  'CREATED',
  'TRANSFERRED', // sent to a department or a user
  'ASSIGNED', // department head assigned it to an employee
  'RECEIVED',
  'STATUS_CHANGED', // wait for citizen, resume, complete, reject, cancel
  'NOTE_ADDED',
  'REOPENED',
  'REDIRECTED', // emergency redirect by an authorized user
  'DOCUMENTS_REQUESTED',
  'DOCUMENT_UPLOADED',
  'DOCUMENT_REVIEWED',
  'SENT_EXTERNAL',
  'RETURNED_EXTERNAL',
  'COMMUNICATION_LOGGED',
  'ACCESS_TOKEN_ISSUED',
  'ACCESS_TOKEN_REVOKED',
  'LIMIT_OVERRIDDEN', // daily limit exception at creation
]);
export type TransactionEventType =
  (typeof transactionEventType.enumValues)[number];

/** Who performed an event. Citizens act only through an access token; no citizen accounts in V1. */
export const actorType = pgEnum('actor_type', ['USER', 'CITIZEN', 'SYSTEM']);

export const accessTokenPurpose = pgEnum('access_token_purpose', [
  'TRACKING', // read-only view of one transaction (QR on the receipt)
  'UPLOAD', // upload documents for one document request
]);

export const documentRequestStatus = pgEnum('document_request_status', [
  'OPEN',
  'PARTIALLY_SUBMITTED',
  'SUBMITTED',
  'COMPLETED',
  'CANCELLED',
]);

export const requestedDocumentStatus = pgEnum('requested_document_status', [
  'PENDING',
  'UPLOADED',
  'ACCEPTED',
  'REJECTED',
]);

export const uploadSource = pgEnum('upload_source', ['STAFF', 'CITIZEN_LINK']);

export const uploadScanStatus = pgEnum('upload_scan_status', [
  'PENDING',
  'CLEAN',
  'BLOCKED', // failed type / size / content checks
  'ERROR',
]);

export const uploadReviewStatus = pgEnum('upload_review_status', [
  'PENDING',
  'ACCEPTED',
  'REJECTED',
]);

export const communicationChannel = pgEnum('communication_channel', [
  'PHONE',
  'WHATSAPP',
  'SMS',
  'IN_PERSON',
  'OTHER',
]);

/** WHATSAPP_OPENED only means the staff member opened WhatsApp; it does not prove delivery. */
export const communicationOutcome = pgEnum('communication_outcome', [
  'REACHED',
  'NO_ANSWER',
  'WRONG_NUMBER',
  'WHATSAPP_OPENED',
  'MESSAGE_SENT',
  'OTHER',
]);

/** Whose daily quota a transaction counts against. */
export const counterRole = pgEnum('counter_role', ['OWNER', 'SUBMITTER']);
