@AGENTS.md

# MASAR Backend — Primary Context

MASAR (مسار) is an Arabic government **single-window transaction tracking system**. A window clerk registers a citizen's transaction (tracking number `HMS-YYYY-NNNNNN`, QR receipt token), and the transaction is routed between departments and employees until it is completed, rejected or cancelled. Every move is recorded in an append-only event log. Citizens track it anonymously with the QR token. Business time zone: `Asia/Damascus`. All API messages are Arabic.

## Assigned scope

- **In scope:** backend architecture and code (`src/`), database schema and migrations (`src/database/`, `drizzle/`), backend integrations, business logic, data integrity, and the API contract (`docs/contracts/`).
- **Out of scope:** frontend development. The staff Dashboard and Citizen apps are owned by a **separate frontend team** and live in a separate repository. Do not create, edit, refactor or test frontend code. If a backend change affects the API, update `docs/contracts/openapi.v1.json` and `docs/FRONTEND_INTEGRATION_CONTRACTS.md` and flag it for the frontend team.
- Project workflow from the phase logs: the owner runs functional tests and authorizes commits and pushes. Do not commit or push unless asked.

## Stack

NestJS 12 (Express, ESM `nodenext`, `.js` import specifiers) · TypeScript 6 strict · PostgreSQL (`pg_trgm`, `btree_gist`) · Drizzle ORM 0.45 + `pg` · Better Auth 1.7 (username + admin plugins, behind a Nest facade) · class-validator (global `ValidationPipe`) · Zod (settings only) · Jest 30 · oxlint.

## Architecture in one screen

- `src/main.ts` → CORS (`CORS_ORIGINS`, credentials) → listen `PORT`. No global prefix.
- `src/app.module.ts`: 18 feature modules, global `ValidationPipe` (whitelist, forbid unknown → 422 `fieldErrors`), global `HttpExceptionFilter`.
- Global guard `StaffAccessGuard` (`src/common/auth/staff-access.guard.ts`, registered in `StaffAuthModule`): **every handler must declare** `@Public()`, `@SessionOnly()` or `@RequirePermission(code)`, otherwise 403. Staff routes need a trusted `Origin` (`STAFF_ORIGINS`); unsafe methods need an Origin. The guard checks only the permission *code*; **services enforce scope**.
- Controllers are thin; services contain the rules and call Drizzle directly (`DatabaseService.db`). There is no repository layer.
- Every write: one DB transaction → (advisory lock `873202601`) → `loadTransactionActor` (live role/grants/placement) → scoped `SELECT … FOR UPDATE` → business rows + `transaction_events` + projections + `notifications` (`pg_notify`) + `audit_logs` → COMMIT (deferred invariant triggers).
- Every read: `REPEATABLE READ, READ ONLY` transaction, live actor, scoped `count()` + page.
- Envelope `{data, message[, pagination]}`; errors `{statusCode, code, message, requestId, fieldErrors?}` with domain codes in `src/common/errors/error-catalog.ts`. Out-of-scope records return **404**.
- Transaction commands require `expectedLastEventAt` = `transactions.last_event_at`, else `409 STALE_TRANSACTION`.
- Background: `DeadlineNotificationsService` (60 s, try-lock `873202602`); `NotificationStreamService` (LISTEN `masar_staff_updates`) → SSE `GET /notifications/stream`.

Module map, diagrams and pipeline: [docs/BACKEND_ARCHITECTURE.md](docs/BACKEND_ARCHITECTURE.md).

## Module responsibilities

| Module (`src/modules/…`) | Responsibility |
|---|---|
| `auth` | login/me/refresh/profile/change-password/logout, principal loading, login limiter, Better Auth factory |
| `users`, `rbac` | staff accounts, ban/reactivate, password reset; roles + grants, permission catalog |
| `organization`, `transaction-types`, `documents` | directorates/departments; transaction types + document requirements; document types; document requests (**list/detail/cancel only**) |
| `citizens` | citizen CRUD (normalized Arabic names/digits/phones), citizen history |
| `transactions` | registration, 12 lifecycle commands, reads/inbox/mine, history, time summary, options, receipt reissue/revoke. **Shared helpers live here:** `transaction-actor.ts`, `transaction-recipient.ts`, `transaction-time-sql.ts`, `transaction-report-scope.ts`, `detailQuery` |
| `external`, `communications` | external entities + send/return; manual contact log |
| `public-tracking` | `POST /public/tracking` (hashed 32-byte token) |
| `notifications`, `settings`, `audit`, `dashboard`, `reports` | in-app notifications + SSE + deadline scan; 3 allowlisted settings; audit reader with redaction; KPI summary; 15 report kinds |

Full inventory: [docs/BACKEND_MODULE_INVENTORY.md](docs/BACKEND_MODULE_INVENTORY.md).

## Database essentials

- 30 tables, 15 enums, migrations `drizzle/0000`–`0007` (applied with `npm run db:migrate` as `masar_owner`; the API runs as `masar_app`).
- `transactions` = current state. `transaction_events` = append-only truth. `department_visits`, `assignments`, `status_intervals` = projections written in the same transaction.
- The DB enforces the important rules: CHECKs, partial unique indexes (one open visit/assignment/interval/external transfer, one live tracking token, one single window), EXCLUDE on intervals, guard triggers (role anchor, responsibilities, last admin, head membership), and a **deferred** `check_transaction_invariants` at COMMIT.
- `transaction_events` and `audit_logs` reject UPDATE/DELETE/TRUNCATE. The app never hard-deletes business rows.
- `src/database/sql/*.sql` are reference copies (not applied); `roles.sql` is a one-time superuser script.

Details: [docs/DATABASE_DESIGN.md](docs/DATABASE_DESIGN.md), [docs/DATABASE_RELATIONSHIPS.md](docs/DATABASE_RELATIONSHIPS.md).

## Authentication and authorization

- Better Auth DB session in an HttpOnly cookie `masar.session_token` (SameSite=Lax; `__Secure-` in prod). Idle 30 min, absolute 8 h. Only `POST /auth/refresh` renews. Better Auth's own HTTP routes are **not mounted**.
- Optional `X-Masar-Session-User` header must match the session user.
- RBAC: one role per user; grants `(permission, scope ∈ OWN|DEPARTMENT|DIRECTORATE|ALL)`; 5 seeded roles (ADMIN, DIRECTORATE_MANAGER, DEPT_HEAD, DEPT_EMPLOYEE, WINDOW_CLERK), 29 permissions (`drizzle/0005_rbac_seed.sql`).
- Scope helpers: `src/common/auth/scope.ts` (`transactionReadScope` is history-aware and **for reads only**; `transactionCurrentScope` for writes), `requireAll()` for admin features, `canViewCitizenPrivate()` for national ID/phone.
- Admin writes use `lockAdmin()`; only role `ADMIN` can manage roles; the ADMIN role is protected; the last ADMIN with `user.manage` ALL cannot be removed.

Details: [docs/AUTHENTICATION_AND_AUTHORIZATION.md](docs/AUTHENTICATION_AND_AUTHORIZATION.md). Workflows and state machine: [docs/BUSINESS_LOGIC.md](docs/BUSINESS_LOGIC.md). Endpoints: [docs/API_REFERENCE.md](docs/API_REFERENCE.md).

## Execution

```
npm ci                      # install
npm run start:dev           # dev server (needs .env, see .env.example)
npx tsc --noEmit            # type check
npm run lint                # oxlint
npm test                    # unit (*.spec.ts)
npm run test:db             # PostgreSQL integration tests (TEST_DATABASE_ADMIN_URL)
npm run db:generate / db:migrate
npm run test:unit                        # tests/unit (no DB)
npm run test:integration                 # tests/**/*.int-spec.ts: real app + throw-away PostgreSQL per file
npm run test:all:cov                     # everything + coverage (needs TEST_DATABASE_ADMIN_URL)
node scripts/audit-contract-routes.mjs   # mounted routes vs OpenAPI (expect 102/102, no issues)
npm run auth:bootstrap-admin             # first admin, MASAR_BOOTSTRAP_* env vars
```

Required env: `DATABASE_URL`, `BETTER_AUTH_SECRET` (≥ 32 chars), and in production `CORS_ORIGINS`, `STAFF_ORIGINS` (subset), `BETTER_AUTH_URL` (HTTPS). Registration needs DB settings `daily_limit.per_owner`, `daily_limit.per_submitter`, `access_token.tracking_ttl_days`. See [docs/CONFIGURATION_AND_ENVIRONMENT.md](docs/CONFIGURATION_AND_ENVIRONMENT.md).

## Testing

- `TEST_DATABASE_ADMIN_URL` must point to a **disposable** PostgreSQL superuser. Each test file creates and drops its own `masar_test_*` database. Never point it at a real server.
- Harness: `tests/helpers/test-app.ts` (`startApp`, `login`, `register`, `command`, `backdate`); fixtures: `tests/fixtures/seed.ts`.
- Unit specs are `*.spec.ts`; DB-backed specs are `*.int-spec.ts`. The login limiter allows 30 logins per test file (same IP), so log each user in once.
- Results and coverage: [docs/BACKEND_DATABASE_QUALITY_REPORT.md](docs/BACKEND_DATABASE_QUALITY_REPORT.md), [docs/BACKEND_TEST_COVERAGE_MATRIX.md](docs/BACKEND_TEST_COVERAGE_MATRIX.md).

## Architectural constraints (do not break)

1. Every new handler declares an access decorator; every service re-checks scope with the **live** actor inside its transaction.
2. Writes are single DB transactions that also write the event, projections, audit and notifications. Keep `expectedLastEventAt` + row lock + monotonic event time.
3. Never UPDATE/DELETE `transaction_events` or `audit_logs`; never hard-delete business records.
4. Schema changes only via **new forward migrations** in `drizzle/`; never edit applied migrations. Keep `src/database/schema` in sync.
5. Never log or return secrets, raw tokens, passwords, or citizen private data. Errors must not echo input.
6. No third-party telemetry (`@nestjs/observe` stays unwired) without privacy approval.
7. Return 404 (not 403) for records outside scope.

## Known limitations (see [docs/TECHNICAL_DEBT.md](docs/TECHNICAL_DEBT.md))

- **D-1 (CRITICAL, confirmed by tests 2026-12-19):** with `drizzle-orm` 0.45.4, raw `tx.execute(sql…)` returns `timestamptz` as **strings**. Registration, all lifecycle commands, receipts, communications, external send/return, document cancel, history timings, the dashboard and reports return 500. Fix pending owner approval: wrap the 11 sites in `new Date(...)`. Never assume raw `execute()` results are `Date`.
- **H-1** Document request creation/upload/review/download were removed (commit `6f4af15`); `DOCUMENTS_REVIEW` is unreachable. Owner decision pending.
- **H-2** Rate limiters use the socket IP (no `trust proxy`) and are in-memory per process.
- **H-3** One global advisory lock (`873202601`) serializes all writes.
- LISTEN client doesn't reconnect; `strpos` searches can't use the trigram index; no index on `transactions.submitter_citizen_id`; no registration idempotency; 5xx logs lack details; no tests for the Nest layer.
- Phase logs (`docs/P0*_PROGRESS.md`) and `docs/contracts/README.md` are partly out of date (they mention 113 operations and upload features; the code has 102 operations, OpenAPI draft.26).

## Documentation index

[Project overview](docs/PROJECT_OVERVIEW.md) · [Architecture](docs/BACKEND_ARCHITECTURE.md) · [Database design](docs/DATABASE_DESIGN.md) · [Relationships / ERD](docs/DATABASE_RELATIONSHIPS.md) · [API reference](docs/API_REFERENCE.md) · [Business logic](docs/BUSINESS_LOGIC.md) · [Module inventory](docs/BACKEND_MODULE_INVENTORY.md) · [Data flow](docs/DATA_FLOW.md) · [AuthN/AuthZ](docs/AUTHENTICATION_AND_AUTHORIZATION.md) · [Dependencies](docs/DEPENDENCIES.md) · [Configuration](docs/CONFIGURATION_AND_ENVIRONMENT.md) · [Technical debt](docs/TECHNICAL_DEBT.md) · [Frontend contracts](docs/FRONTEND_INTEGRATION_CONTRACTS.md) · [Handover report](docs/ENGINEERING_HANDOVER_REPORT.md) · [Discovery progress](docs/BACKEND_DISCOVERY_PROGRESS.md) · [Testing discovery](docs/TESTING_DISCOVERY_REPORT.md) · [Test coverage matrix](docs/BACKEND_TEST_COVERAGE_MATRIX.md) · [Quality report](docs/BACKEND_DATABASE_QUALITY_REPORT.md)

Design intent (Arabic): `docs/DECISIONS.md`, `docs/database/ERD.md`. Phase history: `docs/P01_FOUNDATION.md` … `docs/P08_PROGRESS.md`.
