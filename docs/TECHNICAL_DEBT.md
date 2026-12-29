# Technical Debt and Project Health Assessment

Static source review only (2026-12-19, branch `dev`, HEAD `fa54217`). Nothing was executed against a database and no load test was run.

- **Confirmed**: the defect or gap is directly visible in the code.
- **Potential**: a risk whose impact depends on runtime, data volume or deployment, not proven here.

Severity scale: CRITICAL · HIGH · MEDIUM · LOW · INFORMATIONAL.

> **Update 2026-12-19 (testing phase):** executing the new test suite against a real database revealed **D-1 (CRITICAL)**, which static review had missed. Details: [BACKEND_DATABASE_QUALITY_REPORT.md](BACKEND_DATABASE_QUALITY_REPORT.md).

Apart from D-1: authorization is enforced server-side on every route, history is append-only, cross-table integrity is checked by the database, secrets are validated, and tokens are hashed. Tests verified all of these by execution.

## Summary

| ID | Severity | Type | Title |
|---|---|---|---|
| **D-1** | **CRITICAL** | **Confirmed by execution, fixed 2026-12-29 (verified on PostgreSQL 18.7: 327/327)** | **Raw-SQL timestamps are strings (drizzle 0.45.4): registration and most commands return 500** |
| N-1 | MEDIUM | Confirmed (test), **fixed 2026-12-29** | `/AUTH/login` skipped the trusted-Origin check |
| N-2 | LOW | Confirmed (test), **fixed 2026-12-29** | Report `occurredAt` returned as PostgreSQL text, not ISO |
| H-1 | HIGH | Confirmed gap | Document request workflow removed; only list/detail/cancel remain |
| H-2 | HIGH | Potential (deployment), **proxy part fixed 2026-12-29**; counters still per process | Rate limiters keyed on socket IP without `trust proxy`; in-memory only |
| H-3 | HIGH | Potential (scale) | Single global advisory lock serializes every write in the system |
| M-1 | MEDIUM | Confirmed, **fixed 2026-12-29** | Notification LISTEN connection never reconnects |
| M-2 | MEDIUM | Confirmed, **fixed 2026-12-29** | Trigram index unusable by `strpos()` searches |
| M-3 | MEDIUM | Confirmed, **fixed 2026-12-29** | No index on `transactions.submitter_citizen_id` used under the global lock |
| M-4 | MEDIUM | Potential (scale) | Per-row correlated clock sub-queries in dashboard, reports, list filter, deadline scanner |
| M-5 | MEDIUM | Confirmed, **fixed 2026-12-29** | Login limiter counts successful logins; shared with password change |
| M-6 | MEDIUM | Confirmed | Failed sign-ins invisible in audit reader; IP/user agent never recorded |
| M-7 | MEDIUM | Confirmed | No idempotency for registration |
| M-8 | MEDIUM | Confirmed, **fixed 2026-12-29** | 5xx errors are logged without exception details |
| M-9 | MEDIUM | Confirmed | No automated tests for Nest services, guards or controllers |
| L-1 | LOW | Confirmed | Documentation and contract drift |
| L-2 | LOW | Confirmed | Unused dependencies, env vars, error codes, tables/columns |
| L-3 | LOW | Confirmed | Deadline warning/overdue notifications fire once per transaction per recipient forever |
| L-4 | LOW | Confirmed | Notes and communications advance the version token, causing extra STALE conflicts |
| L-5 | LOW | Confirmed, **fixed 2026-12-29** | App clock used for some duration filters instead of DB clock |
| L-6 | LOW | Confirmed, **fixed 2026-12-19** (test config) | `test:e2e` Jest config lacked the `.js` module mapper |
| L-7 | LOW | Confirmed, **fixed 2026-12-29** | Inconsistent validation error shape for array bodies and some 422s |
| L-8 | LOW | Confirmed, **fixed 2026-12-29** | Audit search uses ILIKE without escaping `%`/`_` |
| L-9 | LOW | Confirmed | `src/database/sql/app_grants.sql` drifted from migration 0006 |
| L-10 | LOW | Confirmed | `common/` depends on a feature module (`transaction-actor`) |
| L-11 | LOW | Potential | Principal loaded twice per request (guard, then service) |
| L-12 | LOW | Confirmed (test), **fixed 2026-12-29** | `isIn` validation errors lack a specific Arabic message |
| I-6 | INFO | Confirmed (test) | State/scope checks run before the version check (clients may see INVALID_TRANSITION/403 instead of STALE) |
| I-7 | INFO | Confirmed (analysis) | `LAST_ADMIN` service branches are unreachable via the API (DB trigger remains the guard) |
| I-1 | INFO | Policy | Window clerk can cancel any open transaction organization-wide |
| I-2 | INFO | Policy | Only the single window can complete; heads cannot |
| I-3 | INFO | Design | Department head cannot be set at creation |
| I-4 | INFO | Design | No security headers, body-size limits or API versioning configured |
| I-5 | INFO | Design | Daily counters never decremented; drift blocks registration |

## Fixes applied 2026-12-29

The detailed sections below describe the code **before** these fixes. Verified on a disposable PostgreSQL 18.7: `test:db` 42/42, `test:all` 354/354, contract audit 102/102.

| ID | Fix |
|---|---|
| N-1 | `StaffAccessGuard` lower-cases the path before the `/auth/` check, as Express routing is case-insensitive. `/auth/refresh` renewal had the same flaw and also accepts a trailing slash. |
| N-2 | `ReportsService` converts `occurredAt` with `rawTimestamp()`. |
| H-2 | New optional `TRUST_PROXY` (hop count or proxy addresses; default off). Login and password change use `req.ip`. **Still open:** counters are in memory per process. |
| M-1 | The LISTEN client reconnects with backoff (1 s to 30 s). No health signal yet. |
| M-2 | `GET /citizens` uses escaped `LIKE`, and `citizens_whatsapp_phone_idx` was added so every OR branch is indexed (migration 0008). Transaction search keeps `strpos`: its OR spans two tables, so the index would not help. |
| M-3 | `transactions_submitter_idx (submitter_citizen_id, created_at)` (migration 0008). |
| M-5 | A successful login or password change gives its attempt back; only failures use the budget. |
| M-8 | 5xx logs include error class, SQLSTATE, method, route template and stack frames. Messages are never logged because they can hold SQL parameters. The request id is still created only on errors. |
| L-5 | The overdue list filter and the deadline scanner use the database clock. |
| L-7 | Array bodies, blank citizen names and list date filters return `fieldErrors`. |
| L-8 | Audit search escapes `%`, `_` and `\`. |
| L-12 | `isIn` has a specific Arabic message. |

L-9 re-checked: `app_grants.sql` equals 0006 plus the 0007 grant, so it matches the effective state.

---

## CRITICAL

### D-1 Raw-SQL timestamps returned as strings — Confirmed by execution
**Where:** every `tx.execute<{at:Date}>` / `<{asOf:Date}>` call: `transaction-create.service.ts`, `transaction-lifecycle.service.ts`, `transaction-receipt.service.ts`, `communications.service.ts`, `external-transfers.service.ts`, `document-request.service.ts`, `transaction-history.service.ts` (3), `dashboard.service.ts`, `reports.service.ts` (11 sites).
**What:** In `drizzle-orm` 0.45.4, `execute()` uses a query config whose pg type parser returns `timestamptz` unchanged as text (`node_modules/drizzle-orm/node-postgres/session.js`). The code assumes `Date`. It then inserts the value into timestamp columns, where Drizzle calls `.toISOString()` and crashes, or calls `.getTime()` / `.toISOString()` on it directly.
**Impact:** `POST /transactions` always returns 500, so no transaction can be created. All 12 lifecycle commands, receipt reissue/revoke, communications logging, external send/return, document-request cancel, time summary/visits/assignments, the dashboard and reports also return 500.
**Evidence:** test Run A 218/320 (all 102 failures traced to D-1); Run B with an 11-line candidate fix (`new Date(...)` per site, scratch copy only) 320/320.
**Status:** fixed in code 2026-12-29. All 11 sites convert through `rawTimestamp()` (`src/database/raw-timestamp.ts`); regression test `tests/unit/common/raw-timestamp.spec.ts`. The impact above describes the code before the fix. Verified the same day on a disposable PostgreSQL 18.7: `test:db` 42/42, `test:all:cov` 327/327.

## HIGH

### H-1 Document request workflow removed — Confirmed gap
**Where:** commit `6f4af15`; `src/modules/documents/document-request.service.ts`, `document-request.controller.ts`; `docs/contracts/openapi.v1.json` (draft.26).
**What:** Request creation, citizen UPLOAD links, staff/citizen file upload, scanning, review and download were deleted. What remains: list, detail (with `canReview:false`, `canDownload:false` hard-coded) and cancel.
**Consequences:**
- No code path can create `document_requests`, `requested_documents`, `document_uploads` or UPLOAD tokens.
- `DOCUMENTS_REVIEW` status is unreachable.
- Public tracking's "missing documents" will always be empty for new transactions.
- `document.review` permission is inert.
- `missing` report kind only reflects legacy rows.
- Phase logs P06/P08 still describe the feature as implemented.
- `WAITING_CITIZEN` is still reachable via `wait-citizen` (reason only, no structured request).
**Action:** an owner decision is needed: restore (from history `2becbbc`/`942e66c`) or formally drop it (update docs, contract, permission seed, enums). Frontend coordination: FRONTEND_INTEGRATION_CONTRACTS FC-1.

### H-2 Rate limiting behind a proxy — Potential (deployment)
**Where:** `src/main.ts` (no `app.set('trust proxy', …)`), `src/modules/auth/login-limiter.service.ts` (`req.socket.remoteAddress`), `src/modules/public-tracking/public-tracking.controller.ts` (`req.ip`).
**What:** Behind a reverse proxy every request has the proxy's address.
- Login: 30 attempts per 15 min **for the whole organization** → staff lock-out after normal morning sign-ins.
- Public tracking: 60/min for all citizens.
- Both limiters are in-memory per process, so with N instances limits multiply by N and reset on restart.
**Action:** configure trusted proxy hops explicitly and/or move limiting to the ingress or a shared store (e.g. `@nestjs/throttler` with shared storage). Documented as a known deployment prerequisite in `docs/P03_AUTH.md` but not done.

### H-3 Global write serialization — Potential (scale)
**Where:** `pg_advisory_xact_lock(873202601)` in `src/common/auth/admin-transaction.ts`, `transaction-lifecycle.service.ts`, `transaction-create.service.ts`, `transaction-receipt.service.ts`, `external-transfers.service.ts`, `communications.service.ts`, `document-request.service.ts`, `notifications.service.ts` (mark read / read all), `scripts/bootstrap-admin.mjs`.
**What:** Every state change in the system, including marking a notification as read, waits for one lock. Registration holds it for ~20 statements including a `count(*)` scan (M-3). Throughput is bounded by the slowest command, and lock waits look like latency spikes. Correctness is good.
**Action:** narrow the lock: per-transaction row locks for lifecycle commands; a shared/exclusive advisory lock pattern where admin changes take exclusive and commands take shared; and no lock for notification reads. Needs a design decision and concurrency tests.

## MEDIUM

### M-1 LISTEN client has no reconnect — Confirmed
**Where:** `src/database/database.service.ts` `listenStaffUpdates`; `src/modules/notifications/notification-stream.service.ts`.
On a client `error` the connection is released and never re-established; if the first `LISTEN` fails, only a warning is logged. SSE `update` events silently stop until restart (REST polling still works). **Action:** reconnect with backoff, plus a health signal.

### M-2 Trigram index not used — Confirmed
**Where:** index `citizens_full_name_trgm_idx` (`src/database/schema/citizens.ts`); searches use `strpos(...) > 0` (`citizens.service.ts`, `transaction-read.service.ts`, and catalog services).
PostgreSQL's `gin_trgm_ops` supports `LIKE/ILIKE '%x%'` and `%`, not `strpos`. Citizen and transaction search are sequential scans. **Action:** switch to `ILIKE` with escaped input (or `%`/`similarity`), verify with `EXPLAIN`; consider trigram indexes on `tracking_no`/`subject` if needed.

### M-3 Missing index for daily-limit drift check — Confirmed
**Where:** `transaction-create.service.ts` counts `transactions` by `submitter_citizen_id` and creation day; `drizzle/0001_schema.sql` has no index on that column (the owner path uses `transactions_citizen_idx`).
This runs inside the global lock (H-3) on every registration with a submitter. **Action:** add `(submitter_citizen_id, created_at)` index via a new migration (schema change, needs approval).

### M-4 Correlated clock sub-queries — Potential (scale)
**Where:** `src/modules/transactions/transaction-time-sql.ts`, used by `dashboard.service.ts` (every visible transaction, polled every 60 s per phase log), `reports.service.ts` (up to 3 executions per request), `transaction-read.service.ts` (`overdueClock=admin`), `deadline-notifications.service.ts` (all open transactions every 60 s).
Each row runs 3 sub-queries over `status_intervals`. Fine for small data; cost grows with the number of open/visible transactions. **Action:** measure on realistic data; consider maintained aggregate columns or materialized per-transaction totals.

### M-5 Login limiter semantics — Confirmed
**Where:** `login-limiter.service.ts`, called from `login` and `changePassword`.
Successful logins and password changes consume the same per-username bucket (10 / 15 min) and nothing resets it on success. A user who signs in repeatedly (multiple tabs/devices, expiry) can lock themselves out. **Action:** count only failures, or reset on success.

### M-6 Audit visibility of authentication events — Confirmed
**Where:** `audit.service.ts` filters `isNotNull(auditLogs.actorId)`; `auth.service.ts` writes `auth.sign_in_failed` with `actorId: null`; no code writes `ip_address`/`user_agent`.
Failed sign-ins, the main brute-force signal, are never shown in the audit UI, and no audit row carries an origin IP. Auth audit writes are also best-effort (failures swallowed). **Action:** owner decision on showing anonymous failures; record IP/UA (with privacy review).

### M-7 Registration idempotency — Confirmed
**Where:** `POST /transactions`. A client retry after a timeout can create a duplicate transaction and consume daily quota. Already acknowledged in phase logs. **Action:** idempotency key (`@nestjs/idempotency` is listed in `AGENTS.md`).

### M-8 Error diagnostics — Confirmed
**Where:** `http-exception.filter.ts`. 5xx logs contain only status and a random request id; the exception, stack and route are dropped, and the request id exists only on error responses. Production incidents will be hard to diagnose. **Action:** log a sanitized error class/message and stack (no PII), and generate the request id at request start.

### M-9 Test coverage gap — Confirmed
**Where:** `test/`, `src/**/*.spec.ts`. DB-level tests cover schema/invariants well, but no test exercises the Nest services: authorization scopes, lifecycle rules, registration limits, reports SQL, auth flows. The phase logs record that tests/builds were mostly not run. **Action:** focused service tests (`AGENTS.md`: focused tests over broad e2e).

## LOW

- **L-1 Documentation/contract drift.** `docs/contracts/README.md` says draft.23, while OpenAPI is draft.26. `docs/P06_PROGRESS.md`/`P08_PROGRESS.md` cite 113 operations / 22 controllers and upload features; actual is 102 / 21. `README.md` is the Nest starter and promotes Observe linking, contrary to `AGENTS.md`.
- **L-2 Dead code and config.**
  - Packages `@thallesp/nestjs-better-auth`, `@nestjs/observe`.
  - Env `PRIVATE_DOCUMENT_DIR`, `DOCUMENT_CLAMSCAN_PATH`.
  - Error codes listed in BACKEND_MODULE_INVENTORY §2.
  - Tables/columns `document_uploads`, `verifications`, `transactions.notes`, `audit_logs.ip_address/user_agent`.
  - `PublicRateLimitService` export unused.
- **L-3 Deadline notification dedupe.** `deadline-notifications.service.ts` keys warning/overdue by `kind:transactionId:recipient`, so after a reopen or a return to the same person there is no new reminder.
- **L-4 Version churn.** `notes` (`transaction-lifecycle.service.ts`) and communications (`communications.service.ts`, which has no `expectedLastEventAt` itself) bump `last_event_at`, so concurrent users see `STALE_TRANSACTION` for non-conflicting work.
- **L-5 Clock source.** `transactionTimeExpressions(new Date())` in the list filter and deadline scanner uses the API host clock; reports/dashboard use the DB clock. Clock skew shifts overdue boundaries.
- **L-6 E2E config.** `test/jest-e2e.json` lacked `moduleNameMapper` for `.js` specifiers. Confirmed by execution and fixed (test config only); `npm run test:e2e` now passes 1/1.
- **L-12 Validation messages.** `src/common/errors/validation-exception.ts` maps `isEnum` but the DTOs use `isIn`, so enum fields get the generic "invalid value" message.
- **L-7 Validation shape.** `ParseArrayPipe` (requirements PUT) and `UnprocessableEntityException` (citizen name, list date filters) return 422 without `fieldErrors`.
- **L-8 Audit ILIKE.** `audit.service.ts` builds `'%'+search+'%'` without escaping wildcards (no injection; just imprecise matching).
- **L-9 SQL copy drift.** `src/database/sql/app_grants.sql` ≠ `drizzle/0006_app_grants.sql`. Keep one source of truth.
- **L-10 Layering.** `src/common/auth/admin-transaction.ts` imports `modules/transactions/transaction-actor.ts`, and ~12 modules import from `modules/transactions`. Moving `loadTransactionActor` to `common/auth` would remove the cycle risk.
- **L-11 Double principal load.** The guard loads the principal (≈5 queries + session lookup) and most services reload it inside their transaction. Intentional for consistency, but doubles auth query cost per request.

## INFORMATIONAL (policy or design choices to confirm)

- **I-1** `cancel` requires scope ALL but not holder status. WINDOW_CLERK (seeded `transaction.cancel` ALL) can cancel any non-external open transaction anywhere.
- **I-2** `close` requires the current department to be the single window; `transaction.complete` is seeded only for ADMIN and WINDOW_CLERK.
- **I-3** `DepartmentService.validate` rejects `headUserId` on create; a head is set by a later PATCH.
- **I-4** `main.ts` sets no Helmet/security headers, no explicit JSON body limit (Express default 100 kb), no global prefix/versioning, and no Swagger UI (contract is hand-maintained JSON).
- **I-6** `TransactionLifecycleService.run` authorizes (scope + state) before comparing `expectedLastEventAt`. A losing concurrent request gets `INVALID_TRANSITION`, and OWN-scope users get 403 on closed transactions.
- **I-7** In `AccountStatusService`/`UsersService`/`RbacService`, the `LAST_ADMIN` check cannot be triggered through the API, because only an ADMIN may act on ADMIN accounts and the ADMIN role is protected. The deferred DB trigger `users_keep_last_admin` remains the real guard.
- **I-5** Counters never decrement; drift returns `409 DAILY_COUNTER_INCONSISTENT` and needs manual repair (diagnostic: `docs/database/audit-daily-counters.sql`).
- Open owner decisions recorded in phase logs: D01 (official lateness clock), D02–D11 (limits, TTLs, retention, export, storage, etc.).

## Security review notes (no defect found)

- CSRF: SameSite=Lax + mandatory trusted Origin on unsafe staff requests. OK.
- Better Auth HTTP handler not mounted, so plugin endpoints (sign-up, admin impersonation) are unreachable. OK.
- Passwords: Better Auth scrypt hash; 12–128 chars; no breach/complexity check (policy).
- Tokens: 256-bit random, SHA-256 at rest, constant 404 for invalid/expired/revoked, finite TTL enforced. OK.
- SQL: all dynamic values parameterized through Drizzle `sql` templates; `sql.raw` only with constants. OK.
- Data exposure: private citizen fields and contact numbers are gated server-side; public tracking uses an allowlist. OK.
- Errors never echo input values or SQL. OK.
