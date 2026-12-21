# Database Design

Engine: **PostgreSQL** (version **NOT VERIFIED**; uses `gen_random_uuid()`, `GENERATED ALWAYS AS IDENTITY`, `EXCLUDE USING gist`, deferrable constraint triggers, which need PG 13+ in practice).
Extensions: `pg_trgm`, `btree_gist` (`drizzle/0000_extensions.sql`, also in `src/database/sql/roles.sql`).
Schema: `public` only. Drizzle schema: `src/database/schema/*.ts`, exported from `index.ts`.
Relationships and the ER diagram: [DATABASE_RELATIONSHIPS.md](DATABASE_RELATIONSHIPS.md).

## 1. Design principles (as implemented)

1. **Event-sourced core.** `transactions` holds only the *current* state. `transaction_events` is the append-only source of truth. `department_visits`, `assignments`, `status_intervals` are projections the services update in the same DB transaction (`projectEvents()` in `src/database/projections/projection.ts` can rebuild them; only tests use it).
2. **Integrity in the database.** Single-row rules are CHECK constraints. Cross-table rules are BEFORE triggers plus **deferred constraint triggers** run at COMMIT (`drizzle/0002_consistency.sql`, `0003_guards.sql`).
3. **Append-only history.** `transaction_events` and `audit_logs` reject UPDATE/DELETE/TRUNCATE by trigger (`0004_append_only.sql`), and the runtime role has no UPDATE/DELETE on them (`0006_app_grants.sql`).
4. **Nothing is hard-deleted.** Almost every FK is `ON DELETE RESTRICT`. Records are deactivated (`is_active`) or users banned (`banned`).
5. **Role separation.** `masar_owner` owns the schema and runs migrations; `masar_app` is the runtime role (SELECT/INSERT/UPDATE plus narrow DELETEs).
6. **Time.** All timestamps are `timestamptz`. Business dates are computed in `Asia/Damascus`. Event times come from `clock_timestamp()` truncated to milliseconds.

## 2. Enums (`src/database/schema/enums.ts`)

| Enum | Values |
|---|---|
| `role_anchor` | NONE, DEPARTMENT, DIRECTORATE |
| `permission_scope` | OWN, DEPARTMENT, DIRECTORATE, ALL |
| `transaction_status` | NEW (momentary), TRANSFERRED, IN_PROGRESS, WAITING_CITIZEN, DOCUMENTS_REVIEW, AT_EXTERNAL, REOPENED_REVIEW, COMPLETED, REJECTED, CANCELLED |
| `transaction_event_type` | CREATED, TRANSFERRED, ASSIGNED, RECEIVED, STATUS_CHANGED, NOTE_ADDED, REOPENED, REDIRECTED, DOCUMENTS_REQUESTED, DOCUMENT_UPLOADED, DOCUMENT_REVIEWED, SENT_EXTERNAL, RETURNED_EXTERNAL, COMMUNICATION_LOGGED, ACCESS_TOKEN_ISSUED, ACCESS_TOKEN_REVOKED, LIMIT_OVERRIDDEN |
| `actor_type` | USER, CITIZEN, SYSTEM (only USER is written by current code) |
| `access_token_purpose` | TRACKING, UPLOAD (only TRACKING issued now) |
| `document_request_status` | OPEN, PARTIALLY_SUBMITTED, SUBMITTED, COMPLETED, CANCELLED |
| `requested_document_status` | PENDING, UPLOADED, ACCEPTED, REJECTED |
| `upload_source` | STAFF, CITIZEN_LINK |
| `upload_scan_status` | PENDING, CLEAN, BLOCKED, ERROR |
| `upload_review_status` | PENDING, ACCEPTED, REJECTED |
| `communication_channel` | PHONE, WHATSAPP, SMS, IN_PERSON, OTHER |
| `communication_outcome` | REACHED, NO_ANSWER, WRONG_NUMBER, WHATSAPP_OPENED, MESSAGE_SENT, OTHER |
| `counter_role` | OWNER, SUBMITTER |

## 3. Tables (30)

Legend: PK primary key, FK foreign key (all `RESTRICT` unless noted), UQ unique, IX index, CK check.

### 3.1 Identity and access (Better Auth + RBAC)

| Table | Key columns | Constraints / indexes | Used by code |
|---|---|---|---|
| `roles` | `code` PK text, `name_ar`, `description`, `anchor` role_anchor, `is_system`, `is_active` | — | RBAC, principal loading |
| `permissions` | `code` PK, `name_ar`, `category`, `description` | seeded 29 rows | RBAC catalog |
| `role_permissions` | (`role_code` FK **CASCADE**, `permission_code` FK) PK, `scope` | — | grants |
| `users` | `id` uuid PK, `name`, `email` UQ (synthetic `<username>@masar.local`), `username` UQ NOT NULL, `display_username`, `role` FK→`roles.code` NOT NULL, `banned` NOT NULL, `ban_reason`, `ban_expires`, `department_id` FK, `directorate_id` FK, `email_verified`, `image`, timestamps | IX department, directorate, role; triggers `users_validate_role`, `users_protect_responsibilities`, `users_keep_last_admin` | everywhere |
| `sessions` | `id` uuid PK, `token` UQ, `expires_at`, `user_id` FK **CASCADE**, `ip_address`, `user_agent`, `impersonated_by`, timestamps | IX user_id | Better Auth; app deletes rows to revoke |
| `accounts` | `id` PK, `account_id`, `provider_id` ('credential'), `user_id` FK **CASCADE**, `password` (hash), OAuth columns unused | IX user_id | password hash storage |
| `verifications` | `identifier`, `value`, `expires_at` | IX identifier | **unused** (required by Better Auth) |

### 3.2 Organization and catalog

| Table | Key columns | Constraints / indexes |
|---|---|---|
| `directorates` | `id`, `name` UQ, `is_active` | — |
| `departments` | `id`, `directorate_id` FK, `name`, `head_user_id` FK→users **UQ**, `is_single_window`, `is_active` | UQ (`directorate_id`,`name`); partial UQ `departments_single_window_unique` ON (`is_single_window`) WHERE true, so **at most one single window**; IX directorate; triggers `departments_validate_head`, `departments_protect_open_work` |
| `transaction_types` | `id`, `name` UQ, `description`, `target_days` (CK > 0), `initial_department_id` FK, `is_active` | — |
| `document_types` | `id`, `name` UQ, `allowed_mime_types text[]` (CK non-empty), `max_size_bytes` (CK > 0), `is_active` | — |
| `type_requirements` | (`transaction_type_id` FK **CASCADE**, `document_type_id` FK) PK, `is_mandatory`, `notes`, `sort_order` smallint | runtime DELETE granted by `0007` |
| `external_entities` | `id`, `name` UQ, `kind`, `contact_info`, `is_active` | — |
| `settings` | `key` PK, `value jsonb`, `description`, `updated_at`, `updated_by` FK | app allows only 3 keys |

### 3.3 Citizens

| Table | Key columns | Constraints / indexes |
|---|---|---|
| `citizens` | `id`, `full_name`, `full_name_normalized`, `national_id char(11)` **UQ**, `phone`, `whatsapp_phone`, `created_by` FK, `updated_by` FK | CK national id `^[0-9]{11}$`, phone `^09[0-9]{8}$`, whatsapp same or null, names not blank; GIN trigram IX on `full_name_normalized`; IX phone |
| `daily_transaction_counters` | (`citizen_id` FK, `local_date` date, `role` counter_role) PK, `count` (CK ≥ 0) | upserted by registration |

### 3.4 Transaction core

| Table | Key columns | Constraints / indexes |
|---|---|---|
| `tracking_counters` | `year` smallint PK, `last_value` | gap-free yearly sequence |
| `transactions` | `id`, `tracking_no` UQ, `citizen_id` FK, `submitter_citizen_id` FK, `type_id` FK, `subject`, `description`, `notes` (**unused**), `target_days` (snapshot), `status`, `current_department_id` FK, `current_user_id` FK, `reopen_count`, `last_event_at` (optimistic version), `limit_override_by/_reason`, `created_at/_by/_department_id`, `closed_at/_by/_department_id`, `close_reason`, `updated_at` | CKs: closed ⇔ closed_* set and current_* null; open ⇒ department set; only NEW/TRANSFERRED may lack a user; REJECTED/CANCELLED need reason; override consistency; submitter ≠ owner; time order. IX status; (current_user, status); (current_department, status); (citizen, created_at); (type, created_at); created_at; closed_at. **No index on `submitter_citizen_id`.** |
| `transaction_events` | `id` bigint identity PK, `transaction_id` FK, `type`, `from_status`, `to_status`, `actor_type`, `actor_user_id`, `actor_access_token_id`, `actor_department_id`, `from/to_department_id`, `from/to_user_id`, `note`, `details jsonb`, `occurred_at`, `recorded_at` default `clock_timestamp()` | CK actor consistency; CK reason required for REOPENED/REDIRECTED/LIMIT_OVERRIDDEN/NOTE_ADDED and STATUS_CHANGED→REJECTED/CANCELLED; IX (transaction_id, id); (actor_user_id, occurred_at); append-only triggers; monotonic-time trigger |
| `department_visits` | `id` identity, `transaction_id`, `department_id`, `visit_no` (set by trigger), `arrived_at`, `left_at`, `arrival_event_id`, `departure_event_id` | UQ (transaction, department, visit_no); partial UQ one open visit per transaction; CKs time order, departure consistency, visit_no > 0 |
| `assignments` | `id` identity, `transaction_id`, `visit_id`, `user_id`, `assigned_at`, `received_at`, `ended_at`, event ids | partial UQ one open assignment per transaction; CKs time order, receive/end consistency; IX visit, (user, assigned_at), (transaction, assigned_at); trigger `assignments_validate` |
| `status_intervals` | `id` identity, `transaction_id`, `status`, `started_at`, `ended_at`, event ids | partial UQ one open interval; **EXCLUDE** no overlapping ranges per transaction; CKs; IX (transaction, started_at), (status, started_at) |
| `citizen_access_tokens` | `id`, `purpose`, `transaction_id`, `citizen_id`, `document_request_id`, `token_hash bytea` UQ (CK 32 bytes), `issued_by/_at`, `expires_at`, `revoked_at/_by`, `last_used_at`, `use_count` | CK UPLOAD ⇔ request id; time order; revoke consistency; partial UQ one live TRACKING token per transaction |

### 3.5 Modules

| Table | Key columns | Constraints / indexes | Used by code |
|---|---|---|---|
| `document_requests` | `id`, `transaction_id`, `status`, `message`, `requested_by/_at`, `due_at`, `closed_at/_by` | CK closed ⇔ COMPLETED/CANCELLED; message not blank; IX (transaction, requested_at) | read + cancel only; **no code creates rows now** |
| `requested_documents` | `id`, `request_id`, `document_type_id` (nullable), `title_snapshot`, `is_mandatory`, `status` | IX request | read only |
| `document_uploads` | file metadata (`storage_key` UQ, `sha256`, scan/review status…) | several CKs | **unused** (upload feature removed) |
| `external_transfers` | `id`, `transaction_id`, `external_entity_id`, `reason`, `reference_no`, `location`, `internal_owner_id`, `sent_at/_by`, `send_event_id`, `returned_at/_by`, `return_note`, `return_event_id` | partial UQ one open per transaction; CKs; IX (transaction, sent_at), (entity, sent_at) | yes |
| `communications` | `id`, `transaction_id`, `actor_user_id`, `channel`, `outcome`, `contact_value`, `note`, `occurred_at`, `recorded_at`, `event_id` | CK occurred ≤ recorded + 1 min; IX (transaction, occurred_at) | yes |
| `notifications` | `id`, `recipient_user_id`, `type` text, `transaction_id`, `event_id`, `payload jsonb`, `dedupe_key` UQ, `created_at`, `read_at` | CK read ≥ created; partial IX unread; IX (recipient, created_at) | yes |
| `audit_logs` | `id` identity, `actor_id` (null for failed sign-in), `action`, `entity_type`, `entity_id`, `before`, `after`, `ip_address`, `user_agent`, `created_at` | IX (actor, created_at), (entity_type, entity_id, created_at), created_at; append-only | yes (`ip_address`/`user_agent` never written) |

## 4. Triggers and functions

| Object | Migration | Fires | Rule |
|---|---|---|---|
| `status_intervals_no_overlap` (EXCLUDE) | 0002 | — | no overlapping `[started_at, ended_at)` per transaction |
| `department_visits_set_visit_no()` | 0002 | BEFORE INSERT visits | `visit_no = max+1` per (transaction, department) |
| `assignments_validate()` | 0002 | BEFORE INSERT assignments | visit belongs to the transaction and is open; user not banned and in the visit's department |
| `transaction_events_monotonic()` | 0002 | BEFORE INSERT events | `occurred_at` ≥ previous max |
| `check_transaction_invariants(uuid)` via deferred constraint triggers on `transactions`, `transaction_events`, `department_visits`, `assignments`, `status_intervals`, `external_transfers` | 0002 | AFTER INSERT/UPDATE, **DEFERRABLE INITIALLY DEFERRED** | at COMMIT: status ≠ NEW; exactly one open interval equal to status; closed ⇒ no open visit/assignment; open ⇒ one open visit in current department; user set ⇔ one open assignment for that user in that visit; TRANSFERRED ⇔ not received; AT_EXTERNAL ⇔ one open external transfer; intervals contiguous from `created_at`; `last_event_at` = max event time |
| `users_validate_role()` | 0003 | BEFORE INSERT/UPDATE OF role, department_id, directorate_id | active role on change; DEPARTMENT anchor ⇒ department; DIRECTORATE anchor ⇒ directorate |
| `users_protect_responsibilities()` | 0003 | BEFORE UPDATE OF banned, department_id | cannot ban or move a user with an open assignment or who heads a department |
| `users_keep_last_admin()` | 0003 | deferred, AFTER UPDATE OF banned, role | at least one unbanned user with `user.manage` ALL |
| `departments_validate_head()` | 0003 | BEFORE INSERT/UPDATE OF head_user_id | head is an unbanned member of the department |
| `departments_protect_open_work()` | 0003 | BEFORE UPDATE OF is_active | cannot deactivate with an open visit |
| `forbid_mutation()` | 0004 | BEFORE UPDATE/DELETE/TRUNCATE on events and audit | append-only |

There are no stored procedures called by the app, and no views.

## 5. Migrations

Applied with `npm run db:migrate` (`drizzle-kit migrate`, `drizzle.config.ts`, uses `MIGRATION_DATABASE_URL` or falls back to `DATABASE_URL`). Journal: `drizzle/meta/_journal.json` (8 entries).

| # | File | Kind | Content |
|---|---|---|---|
| 0000 | `0000_extensions.sql` | custom | `pg_trgm`, `btree_gist` |
| 0001 | `0001_schema.sql` | generated from schema | 30 tables, enums, FKs, CKs, indexes |
| 0002 | `0002_consistency.sql` | custom | EXCLUDE, visit_no, assignment validation, monotonic events, deferred invariants |
| 0003 | `0003_guards.sql` | custom | user/department guards |
| 0004 | `0004_append_only.sql` | custom | append-only triggers |
| 0005 | `0005_rbac_seed.sql` | seed | 29 permissions, 5 system roles, default grants |
| 0006 | `0006_app_grants.sql` | grants | runtime privileges for `masar_app` (if the role exists) |
| 0007 | `0007_type_requirements_grant.sql` | grants | `DELETE ON type_requirements` for `masar_app` |

Notes:

- `src/database/sql/*.sql` are **reference copies** of 0000/0002–0006 and are not applied. `app_grants.sql` has drifted from `0006` (it already contains the 0007 grant).
- `src/database/sql/roles.sql` is a one-time superuser script (create roles, database, extensions, default privileges). It is **not** a migration and contains placeholder passwords.
- There is no `0007` snapshot in `drizzle/meta`. That is expected for a custom SQL migration, but the next `db:generate` diffs against the `0006` snapshot.
- Migrations are forward-only; there are no down migrations.

## 6. Seeds

Only RBAC (`0005`). There are no demo data seeds. The first administrator is created by `npm run auth:bootstrap-admin` (`scripts/bootstrap-admin.mjs`), which refuses to run if any user exists, uses the same advisory lock `873202601`, and reads credentials only from environment variables.

Required runtime configuration rows (`settings`) are **not seeded**. Until an admin sets them, registration fails with `503 DAILY_POLICY_REQUIRED` / `TRACKING_POLICY_REQUIRED`:

| Key | Range |
|---|---|
| `daily_limit.per_owner` | 1–1,000,000 |
| `daily_limit.per_submitter` | 1–1,000,000 (needed only when a separate submitter is given) |
| `access_token.tracking_ttl_days` | 1–3,650 |

## 7. Runtime privileges (`masar_app`)

From `0006` + `0007` + `roles.sql` default privileges: `SELECT, INSERT, UPDATE` on all tables; `USAGE, SELECT` on sequences; `DELETE` only on `sessions`, `verifications`, `role_permissions`, `type_requirements`; no UPDATE/DELETE/TRUNCATE on `transaction_events`, `audit_logs`. The app is not the table owner, so it cannot disable triggers. `RequirementsService.replace` checks `has_table_privilege(..., 'DELETE')` and returns `503 REQUIREMENT_DELETE_UNAVAILABLE` if the 0007 grant is missing.

## 8. Access patterns

- **Drizzle query builder** for nearly everything; `sql` template fragments for scope predicates, clocks and locks.
- **Raw SQL strings** (still parameterized through `sql```) in `ReportsService` (CTE `visible` + per-kind query) and `DeadlineNotificationsService`.
- **Pagination:** `count()` query plus `LIMIT/OFFSET`, stable secondary order by id. Reports clamp page to the last page.
- **Search:** `strpos(lower(col), lower($q)) > 0` (case-insensitive substring). Citizen national id / phone is an exact match (only with `citizen.view_full`).
- **Scope predicates:** SQL `EXISTS` sub-queries over `assignments`, `department_visits`, `departments` (`src/common/auth/scope.ts`).

## 9. Data integrity assessment (summary)

Strong: closed/open consistency, single holder, projection consistency, append-only history, counters, one live tracking token, one open external transfer, last-admin and head protection all enforced by the database itself.

Weak or missing (details and severities in [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md)):

- No index on `transactions.submitter_citizen_id`, which the daily-limit drift check filters on under the global lock.
- The trigram index on `citizens.full_name_normalized` is not used by `strpos()` searches.
- `tracking_no` format, `notifications.type` and `settings.value` shape are only validated in the app.
- `WINDOW_CLERK` must sit in the single-window department: application rule only (no trigger).
- `departments_validate_head` does not check the head's role permissions (app-only via `eligibleRecipient`).
- Unused structures: `transactions.notes`, `verifications`, `document_uploads`, UPLOAD tokens, `actor_type` CITIZEN/SYSTEM, `audit_logs.ip_address/user_agent`.
- Counters are never decremented on cancel/reopen (documented policy), and drift blocks registration with `409 DAILY_COUNTER_INCONSISTENT`. A read-only diagnostic exists: `docs/database/audit-daily-counters.sql`.
