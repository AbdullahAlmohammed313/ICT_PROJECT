# Backend Architecture

## 1. Pattern

A **modular monolith** on NestJS 12. Each business area is a Nest module with controllers (HTTP only), services (business rules and SQL), and DTO classes (request validation). There is no repository layer: services call Drizzle directly through `DatabaseService.db`. Most of the hard rules are also enforced inside PostgreSQL by CHECK constraints, unique indexes and triggers. See [DATABASE_DESIGN.md](DATABASE_DESIGN.md).

Conventions that hold everywhere:

- Every write runs in **one database transaction** (`db.transaction(async tx => …)`) that writes the business rows, the event rows, the projections, the audit row and the notifications together.
- Every read runs in a **read-only REPEATABLE READ transaction**, so counts and pages come from one snapshot.
- Inside each transaction the actor is **re-loaded from the database** (`loadTransactionActor`, `src/modules/transactions/transaction-actor.ts`), so a revoked grant takes effect immediately, even mid-session.
- State-changing commands take the global PostgreSQL advisory lock `873202601` before anything else (see §6).
- Responses use one envelope, `{ data, message }` or `{ data, message, pagination }` (`src/common/http/api-response.ts`).

## 2. Entry point and bootstrap

`src/main.ts`

1. `NestFactory.create(AppModule)` on the Express adapter.
2. `enableShutdownHooks()`: closes the pg pool (`DatabaseService.onApplicationShutdown`) and the LISTEN client.
3. `enableCors({ origin: CORS_ORIGINS.split(','), credentials: true })`.
4. `listen(PORT)`.
5. On a startup failure it logs a fixed message only (no exception details) and sets `process.exitCode = 1`.

Not configured: global prefix, API versioning, Helmet/security headers, body size limits (Express defaults), Swagger UI, request logging.

`src/app.module.ts`

- `ConfigModule.forRoot({ isGlobal: true, validate: validateEnvironment })` → `src/config/env.ts`
- Global `ValidationPipe` (`APP_PIPE`): `transform`, `whitelist`, `forbidNonWhitelisted`, values and targets stripped from errors, custom `exceptionFactory` → 422 with `fieldErrors`.
- Global `HttpExceptionFilter` (`APP_FILTER`), `@Catch()` everything.
- The global guard `StaffAccessGuard` is registered as `APP_GUARD` inside `StaffAuthModule`.

## 3. Architecture diagram

```mermaid
flowchart LR
  subgraph Clients["Clients (separate frontend repo — NOT in scope)"]
    D[Staff Dashboard SPA]
    C[Citizen app]
  end
  subgraph API["NestJS API (this repo)"]
    G[StaffAccessGuard<br/>policy + Origin + session]
    P[ValidationPipe]
    CT[Controllers]
    S[Services]
    F[HttpExceptionFilter]
    BA[Better Auth instance<br/>in-process, routes NOT mounted]
    N[NotificationStreamService<br/>RxJS Subject]
    DL[DeadlineNotificationsService<br/>setInterval 60s]
  end
  PG[(PostgreSQL<br/>tables, triggers,<br/>constraint triggers)]
  D -- cookie session, JSON --> G
  C -- POST /public/tracking --> G
  G --> P --> CT --> S
  G -. authenticate .-> BA
  S -- Drizzle / pg Pool --> PG
  BA -- Drizzle adapter --> PG
  PG -- NOTIFY masar_staff_updates --> N
  N -- SSE /notifications/stream --> D
  DL -- advisory try-lock 873202602 --> PG
  CT -. errors .-> F
```

## 4. Module map

| Module | File | Controllers | Providers | Notes |
|---|---|---|---|---|
| DatabaseModule | `src/database/database.module.ts` | — | `DatabaseService` | pg `Pool` (5 s connect timeout), Drizzle with full schema, `LISTEN` helper, `ping()` |
| HealthModule | `src/modules/health/` | `HealthController` | — | `/health/live`, `/health/ready` |
| StaffAuthModule | `src/modules/auth/` | `StaffAuthController` | `STAFF_AUTH` (Better Auth), `StaffAuthService`, `PrincipalService`, `LoginLimiter`, `APP_GUARD` | exports `StaffAuthService`, `PrincipalService` |
| UsersModule | `src/modules/users/` | `UsersController`, `AccountStatusController` | `UsersService`, `AccountStatusService` | |
| RbacModule | `src/modules/rbac/` | `RbacController` | `RbacService` | roles + permission catalog |
| OrganizationModule | `src/modules/organization/` | `DirectorateController`, `DepartmentController` | `DirectorateService`, `DepartmentService` | |
| CitizensModule | `src/modules/citizens/` | `CitizensController` | `CitizensService`, `CitizenHistoryService` | |
| TransactionTypesModule | `src/modules/transaction-types/` | `TransactionTypeController`, `RequirementsController` | `TransactionTypeService`, `RequirementsService` | |
| DocumentsModule | `src/modules/documents/` | `DocumentTypeController`, `DocumentRequestController` | `DocumentTypeService`, `DocumentRequestService` | requests are read/cancel only |
| TransactionsModule | `src/modules/transactions/` | `TransactionsController` | Read, Create, Options, Lifecycle, History, Receipt services | the core |
| ExternalModule | `src/modules/external/` | `ExternalController` | `ExternalEntitiesService`, `ExternalTransfersService` | |
| CommunicationsModule | `src/modules/communications/` | `CommunicationsController` | `CommunicationsService` | |
| PublicTrackingModule | `src/modules/public-tracking/` | `PublicTrackingController` | `PublicTrackingService`, `PublicRateLimitService` | exports the rate limiter (not imported anywhere now) |
| NotificationsModule | `src/modules/notifications/` | `NotificationsController` | `NotificationsService`, `NotificationStreamService`, `DeadlineNotificationsService` | imports StaffAuthModule |
| SettingsModule | `src/modules/settings/` | `SettingsController` | `SettingsService` | |
| AuditModule | `src/modules/audit/` | `AuditController` | `AuditService` | read-only |
| DashboardModule | `src/modules/dashboard/` | `DashboardController` | `DashboardService` | |
| ReportsModule | `src/modules/reports/` | `ReportsController` | `ReportsService` | raw SQL report builder |

Shared code outside modules:

| File | Purpose |
|---|---|
| `src/common/auth/access.decorators.ts` | `@Public()`, `@SessionOnly()`, `@RequirePermission(code)`, `@CurrentStaff()` |
| `src/common/auth/staff-access.guard.ts` | global guard |
| `src/common/auth/principal.ts` | `StaffPrincipal`, `StaffSession`, `Grant`, `PermissionScope` types |
| `src/common/auth/scope.ts` | `scopeFor`, `transactionReadScope`, `transactionCurrentScope`, `canViewCitizenPrivate` |
| `src/common/auth/admin-transaction.ts` | `requireAll`, `lockAdmin` (advisory lock + live re-check), `AdminTx` type |
| `src/common/errors/*` | error catalog, `ApiException`, `databaseConflict()` Postgres error mapper, validation exception, filter |
| `src/common/http/*` | response envelope helpers, `PageQueryDto` |
| `src/modules/transactions/transaction-actor.ts` | `loadTransactionActor`, used by almost every service |
| `src/modules/transactions/transaction-recipient.ts` | who may receive a routed transaction |
| `src/modules/transactions/transaction-time-sql.ts` | SQL duration clocks shared by list/dashboard/reports/deadline scanner |
| `src/modules/transactions/transaction-report-scope.ts` | visit-level scope for reports and dashboard |
| `src/modules/notifications/notification-writer.ts` | `createTransactionNotification`, `createStaffNotification` (insert + `pg_notify`) |
| `src/database/projections/projection.ts` | pure `projectEvents()` (tests only) and `computeDurations()` (time summary) |

## 5. Module dependencies

Nest-level imports are simple: every feature module imports `DatabaseModule`, and `NotificationsModule` also imports `StaffAuthModule`. The real coupling is through **plain function imports** of shared helpers:

```mermaid
flowchart TD
  subgraph common
    AD[access.decorators]
    SG[staff-access.guard]
    SC[scope.ts]
    AT[admin-transaction.ts]
    ER[errors/*]
  end
  TA[transactions/transaction-actor]
  TR[transactions/transaction-recipient]
  TS[transactions/transaction-time-sql]
  RS[transactions/transaction-report-scope]
  DQ[transactions/transaction-read.detailQuery]
  NW[notifications/notification-writer]

  AT --> TA
  SG --> AUTH[auth.StaffAuthService]
  USERS[users] --> TA & AT & NW
  RBAC[rbac] --> TA & AT & NW
  ORG[organization] --> TA & AT & TR
  CIT[citizens] --> TA & AT & SC
  TT[transaction-types] --> TA & AT
  DOC[documents] --> TA & SC
  EXT[external] --> TA & AT & SC & DQ & NW
  COM[communications] --> TA & SC
  TX[transactions] --> TA & AT & SC & TR & TS & NW & DQ
  DASH[dashboard] --> TA & SC & RS & TS
  REP[reports] --> TA & SC & RS & TS
  NOTI[notifications] --> TA & SC & TS
  SET[settings] --> TA & AT
  AUD[audit] --> TA & AT
```

The `transactions` module is the hub: `transaction-actor.ts` is used by 15+ services in other modules. `common/auth/admin-transaction.ts` imports from `modules/transactions`, a dependency from `common` back into a feature module.

## 6. Concurrency model

| Mechanism | Where | Purpose |
|---|---|---|
| `pg_advisory_xact_lock(873202601)` | `lockAdmin()` (all admin writes, citizen writes, settings, registration, receipts), lifecycle `run()`, communications create, document request cancel, external send/return, notification mark-read / read-all | One global serialization point, so permission/placement changes and commands never interleave |
| `SELECT … FOR UPDATE` on the transaction row | lifecycle, receipts, external, communications, document cancel | row-level exclusion |
| `expectedLastEventAt` optimistic version | every lifecycle/receipt/external/document command | `409 STALE_TRANSACTION` if the client's view is outdated |
| Strictly increasing event time | `greatest(clock_timestamp(), last_event_at + 1ms)` + `transaction_events_monotonic` trigger | ordering by time inside one transaction |
| Deferred constraint triggers | `drizzle/0002_consistency.sql` | invariants validated at COMMIT |
| `INSERT … ON CONFLICT DO UPDATE … RETURNING` | tracking counter, daily counters | atomic counters (row-locked) |
| `pg_try_advisory_xact_lock(873202602)` | deadline scanner | only one instance scans per minute |

Every write in the system is serialized by lock `873202601`, which keeps things correct but caps throughput. See [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md) H-3.

## 7. Request processing pipeline

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant E as Express + CORS
  participant G as StaffAccessGuard
  participant A as StaffAuthService / Better Auth
  participant V as ValidationPipe
  participant C as Controller
  participant S as Service
  participant DB as PostgreSQL
  participant F as HttpExceptionFilter
  B->>E: HTTP request (cookie masar.session_token)
  E->>G: route handler resolved
  G->>G: read @Public/@SessionOnly/@RequirePermission (none → 403)
  G->>G: Origin must be in STAFF_ORIGINS (staff routes); unsafe method needs Origin
  alt not public
    G->>A: authenticate(req,res)
    A->>DB: getSession (no refresh, no cookie cache)
    A->>A: X-Masar-Session-User check, 8h absolute expiry
    A->>DB: PrincipalService.load (RR read-only tx)
    G->>G: RequirePermission → grant code present (any scope)
  end
  G->>V: DTO transform + whitelist
  V->>C: typed DTO
  C->>S: (actor, params, dto)
  S->>DB: BEGIN; [advisory lock]; loadTransactionActor; scope/state checks; writes; audit; NOTIFY; COMMIT
  DB-->>S: rows (deferred triggers run at COMMIT)
  S-->>C: result
  C-->>B: 2xx { data, message[, pagination] }
  Note over G,F: any exception → filter → { statusCode, code, message, requestId, fieldErrors? }
```

## 8. Error handling

`src/common/errors/http-exception.filter.ts`:

- Status from `HttpException.getStatus()`, otherwise 500.
- Generates a fresh `requestId` (UUID) **per error response** and sets `X-Request-Id` and `Cache-Control: no-store`.
- Body: `{ statusCode, code, message, requestId, fieldErrors? }`.
  - `ApiException` → domain `code` and Arabic message from `domainErrors` (`error-catalog.ts`, 46 codes).
  - Other HTTP errors → generic code from `errorCatalog` by status (400 `BAD_REQUEST`, 401 `UNAUTHENTICATED`, 403 `FORBIDDEN`, 404 `NOT_FOUND`, 409 `CONFLICT`, 413, 415, 422 `VALIDATION_ERROR`, 429 `TOO_MANY_REQUESTS`, 500 `INTERNAL_ERROR`, 503 `UNAVAILABLE`).
  - Validation → 422 with `fieldErrors: [{ field, message }]` (max 50; unknown property names are reported as `_form`, never echoed).
- 5xx: logs status, requestId, method, route template, error class, SQLSTATE and stack frames. Error **messages are not logged** (they can hold SQL parameters).
- `databaseConflict()` maps Postgres codes: `23505` → `DUPLICATE_RECORD` 409; `23503`/`23001`/`23514` → `RELATED_RECORD_CONFLICT` 409; anything else is re-thrown (500). Trigger exceptions raised with `check_violation`/`restrict_violation` therefore become 409.

## 9. Background processing

| Component | File | Behaviour |
|---|---|---|
| Deadline scanner | `src/modules/notifications/deadline-notifications.service.ts` | `setInterval(60 s)`, started on module init. Takes try-lock `873202602`; one SQL statement inserts `transaction.deadline_warning` (≥ 80 % of target administrative time), `transaction.overdue` (> 100 %, also to the head) and `transaction.receipt_delayed` (TRANSFERRED > 24 h since last routing event). Dedupe by `dedupe_key`, then `pg_notify` per recipient. Errors are swallowed with a warning. |
| Notification listener | `notification-stream.service.ts` + `DatabaseService.listenStaffUpdates` | One dedicated pg client runs `LISTEN masar_staff_updates`; payload = recipient user id → RxJS `Subject`. Reconnects with backoff (1 s to 30 s) if the client drops. |
| SSE endpoint | `NotificationsController.streamUpdates` | `GET /notifications/stream`: sends `event: ready`, then `event: update` (empty data) for the current user; closes after 20 s (the client reconnects). |

There is no queue, cron library, or outbox. The in-process timer runs on every instance; the advisory try-lock stops duplicate scans.

## 10. External integrations

| Integration | Status |
|---|---|
| PostgreSQL | Only data store. |
| Better Auth | In-process library. Its HTTP handler (`basePath /internal-auth`) is **not mounted**; only `auth.api.*` server calls are used. |
| WhatsApp / SMS / email | None. Communications are manually logged records. |
| File storage / ClamAV | None in current code (removed with the upload feature). `.env.example` still lists `PRIVATE_DOCUMENT_DIR`, `DOCUMENT_CLAMSCAN_PATH`; nothing reads them. |
| Telemetry (`@nestjs/observe`) | Dependency present, **not wired**. Policy in `AGENTS.md`: must not be enabled without privacy approval. |

## 11. Logging and monitoring

- Nest `Logger` only. Logged events: startup failure, idle pool errors, auth audit write failure, password-change cookie cleanup failure, 5xx (status + requestId), deadline scan failure, notification listener unavailable.
- Deliberately no request/response bodies, tokens, credentials or citizen data in logs.
- Health: `GET /health/live` (process), `GET /health/ready` (`SELECT 1`). No metrics, no tracing.

## 12. Configuration management

`ConfigModule` with a hand-written validator (`src/config/env.ts`); see [CONFIGURATION_AND_ENVIRONMENT.md](CONFIGURATION_AND_ENVIRONMENT.md). Business settings (daily limits, token TTL) live in the `settings` table and are edited through `PATCH /settings/:key`.
