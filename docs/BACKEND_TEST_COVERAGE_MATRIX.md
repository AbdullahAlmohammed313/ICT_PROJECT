# Backend Test Coverage Matrix

Executed 2026-12-19 on an isolated PostgreSQL 17.11 cluster (`127.0.0.1:55432`, scratchpad, throw-away databases per test file).

**Status is reported against the unmodified repository code (Run A).** Where a test fails only because of defect **D-1** (raw-SQL timestamps returned as strings, see [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md)), the status says so. The same test passes in **Run B**, which applied the candidate D-1 fix to a scratch copy of the code only; the repository was not modified.

| Run | Code under test | Suites | Tests passed | Tests failed |
|---|---|---|---|---|
| A | repository as-is | 22 | **218** | **102** (all caused by D-1) |
| B | scratch copy + candidate D-1 fix (11 lines) | 22 | **320** | **0** |
| `npm run test:db` (existing) | repository as-is | 3 | 42 | 0 |
| `npm run test:e2e` (existing, config repaired) | repository as-is | 1 | 1 | 0 |

Status legend: **PASS** = TESTED AND PASSED · **FAIL (D-1)** = TESTED AND FAILED, code directly broken by D-1, passes in Run B · **BLOCKED (D-1)** = code not itself broken but its test cannot reach it until D-1 is fixed (setup needs a registration), passes in Run B · **NOT TESTED** · **N/A** = NOT APPLICABLE.

Test file abbreviations (all under `tests/`):

| Key | File | Type |
|---|---|---|
| U-ENV | `unit/config/env.spec.ts` | unit |
| U-ERR | `unit/common/errors-and-responses.spec.ts` | unit |
| U-GRD | `unit/middleware/staff-access-guard.spec.ts` | unit |
| U-SCP | `unit/business_logic/scope-and-time-sql.spec.ts` | unit |
| U-NRM | `unit/business_logic/normalization-and-limiters.spec.ts` | unit |
| U-DTO | `unit/validators/dtos.spec.ts` | unit |
| U-PRE | `unit/services/pre-database-validation.spec.ts` | unit (service, DB stub) |
| U-CTL | `unit/controllers/controllers-and-contract.spec.ts` | unit (controller, contract) |
| A-AUTH | `api/authentication/auth.int-spec.ts` | API + DB |
| A-GRD | `api/authorization/route-guard.int-spec.ts` | API (contract-driven) |
| A-RBAC | `api/authorization/rbac-scope.int-spec.ts` | API authorization |
| A-ADM | `api/endpoints/admin-catalog.int-spec.ts` | API + DB |
| A-USR | `api/endpoints/users-citizens.int-spec.ts` | API + DB |
| A-RD | `api/endpoints/transaction-reads.int-spec.ts` | API + DB |
| A-SEC | `api/security/security.int-spec.ts` | security |
| I-SVC | `integration/services/core-services.int-spec.ts` | integration (service ↔ DB) |
| I-CON | `integration/transactions/concurrency.int-spec.ts` | integration (concurrency) |
| W-LIFE | `workflows/business_processes/transaction-lifecycle.int-spec.ts` | E2E workflow |
| W-REG | `workflows/business_processes/registration-rules.int-spec.ts` | E2E business rules |
| W-EXT | `workflows/business_processes/external-communication-receipt.int-spec.ts` | E2E workflow |
| W-NDR | `workflows/business_processes/notifications-dashboard-reports.int-spec.ts` | E2E workflow |
| P-SPEC | `src/database/projections/projection.spec.ts` (existing) | unit |
| DB-* | `test/database/*.db-spec.ts` (existing, 42 tests) | database |

## 1. Per test file results

| Test file | Tests | Run A pass | Run A fail | Run B pass |
|---|---|---|---|---|
| P-SPEC | 7 | 7 | 0 | 7 |
| U-ENV | 22 | 22 | 0 | 22 |
| U-ERR | 18 | 18 | 0 | 18 |
| U-GRD | 13 | 13 | 0 | 13 |
| U-SCP | 14 | 14 | 0 | 14 |
| U-NRM | 9 | 9 | 0 | 9 |
| U-DTO | 17 | 17 | 0 | 17 |
| U-PRE | 21 | 21 | 0 | 21 |
| U-CTL | 32 | 32 | 0 | 32 |
| A-AUTH | 14 | 14 | 0 | 14 |
| A-GRD | 10 | 10 | 0 | 10 |
| A-RBAC | 13 | 0 | 13 | 13 |
| A-ADM | 14 | 13 | 1 | 14 |
| A-USR | 12 | 9 | 3 | 12 |
| A-RD | 12 | 0 | 12 | 12 |
| A-SEC | 9 | 0 | 9 | 9 |
| I-SVC | 11 | 10 | 1 | 11 |
| I-CON | 6 | 1 | 5 | 6 |
| W-LIFE | 15 | 0 | 15 | 15 |
| W-REG | 13 | 8 | 5 | 13 |
| W-EXT | 19 | 0 | 19 | 19 |
| W-NDR | 19 | 0 | 19 | 19 |
| **Total** | **320** | **218** | **102** | **320** |

Failure attribution for Run A: 81 tests fail in setup with `register failed: 500` (`value.toISOString is not a function`); 4 fail directly with 500; the remaining 17 are downstream of an earlier failed registration in the same file (verified individually: no assignment created, limit never reached, missing transaction id, etc.).

## 2. Common and configuration

| Module | Function / Logic | Test File | Test Type | Status |
|---|---|---|---|---|
| config | `validateEnvironment`: defaults, prod rules, 19 rejection cases | U-ENV | unit | PASS |
| common/auth | `Public`, `SessionOnly`, `RequirePermission`, `CurrentStaff` | U-GRD | unit | PASS |
| common/auth | `StaffAccessGuard.canActivate`: fail-closed, Origin/CSRF, auth, permission code | U-GRD, A-GRD | unit, API | PASS |
| common/auth | `scopeFor`, `requireAll`, `canViewCitizenPrivate` | U-SCP | unit | PASS |
| common/auth | `transactionReadScope` (4 scopes, null placement) | U-SCP, A-RBAC | unit, API | PASS (unit) / BLOCKED (D-1) (API) |
| common/auth | `transactionCurrentScope` | U-SCP, W-EXT | unit, E2E | PASS (unit) / BLOCKED (D-1) |
| common/auth | `lockAdmin` live re-check | I-SVC | integration | PASS |
| common/errors | catalog consistency (46 domain codes), `ApiException` | U-ERR | unit | PASS |
| common/errors | `databaseConflict` mapping | U-ERR, A-ADM | unit, API | PASS |
| common/errors | `validationException` (Arabic messages, `_form`, cap 50) | U-ERR | unit | PASS (documents L-12) |
| common/errors | `HttpExceptionFilter` (domain, generic, 5xx, headers-sent, fieldErrors) | U-ERR, A-SEC | unit, API | PASS / BLOCKED (D-1) |
| common/http | `success`, `paginated`, `PageQueryDto` | U-ERR, U-DTO | unit | PASS |
| main.ts | CORS, listen | — | — | NOT TESTED (bootstrap excluded; CORS headers not exercised) |

## 3. Database layer

| Module | Function / Logic | Test File | Test Type | Status |
|---|---|---|---|---|
| database | `DatabaseService.ping`, `listenStaffUpdates`, shutdown | I-SVC, W-NDR | integration | PASS / BLOCKED (D-1) (W-NDR SSE) |
| database | listener reconnect after error | U-CTL | unit | PASS (asserts no reconnect — M-1) |
| projections | `projectEvents`, `computeDurations` | P-SPEC, W-LIFE (rebuild equivalence) | unit, E2E | PASS / BLOCKED (D-1) |
| migrations | 8 applied, 30 tables | I-SVC, DB-* | integration | PASS |
| constraints / triggers / deferred invariants / append-only / grants | | DB-* (existing), I-SVC | database | PASS |
| runtime role privileges (no DELETE / history rewrite / trigger disable) | | I-SVC, DB-* | database | PASS |
| `type_requirements` DELETE grant (0007) and fail-closed without it | | A-ADM | API + DB | PASS |
| schema `relations()` callbacks | | — | — | N/A (declared, not used by queries) |

## 4. Authentication (`modules/auth`)

| Function / Logic | Test File | Type | Status |
|---|---|---|---|
| login: success, cookie flags, audit, uniform 401, DTO, Origin, banned account | A-AUTH | API | PASS |
| login: credential race (concurrent reset) | — | — | NOT TESTED (needs injected race) |
| authenticate: no cookie, forged cookie, identity header, absolute 8 h, banned mid-session | A-AUTH, U-PRE | API, unit | PASS |
| refresh renews; `/auth/me` does not | A-AUTH | API | PASS |
| profile | A-AUTH | API | PASS |
| change-password: wrong/short/unchanged, revokes all sessions, audit | A-AUTH | API | PASS |
| logout | A-AUTH | API | PASS |
| `PrincipalService.load` invalid placements | I-SVC | integration | PASS |
| `LoginLimiter` (per user / per IP / expiry / cap) | U-NRM, A-AUTH | unit, API | PASS |

## 5. Users and RBAC

| Function / Logic | Test File | Type | Status |
|---|---|---|---|
| users list / filters / search | A-USR | API | PASS |
| create: placement rules, duplicates, lower-case, audit without secrets | A-USR, U-DTO | API, unit | PASS |
| update: responsibilities block, self-change block, session revoke + notify | A-USR | API | PASS (holder case BLOCKED (D-1)) |
| reset password: self block, revoke, notify | A-USR, U-PRE | API, unit | PASS |
| disable / reactivate: reason, responsibilities, sessions | A-USR, A-RBAC, U-PRE | API, unit | BLOCKED (D-1) (holder setup) / PASS (unit) |
| delegated manager cannot escalate (ADMIN, broader role, ADMIN account) | A-RBAC | API | BLOCKED (D-1) (file setup) |
| role grant validation (anchor, global-only, unknown, duplicate) | A-RBAC, U-DTO | API, unit | BLOCKED (D-1) / PASS |
| ADMIN / system role protection | A-RBAC | API | BLOCKED (D-1) |
| grant change revokes member sessions + notifies | A-RBAC | API | BLOCKED (D-1) |
| `LAST_ADMIN` branches | — | — | NOT TESTED (not reachable through the API: only an ADMIN can act on an ADMIN, so the actor is always a remaining admin; DB trigger covered by DB-*) |
| roles list / get / permissions catalog | A-ADM, A-GRD | API | PASS |

## 6. Organization, catalogs, citizens

| Function / Logic | Test File | Type | Status |
|---|---|---|---|
| directorates CRUD, duplicates, deactivation rules, audit | A-ADM | API | PASS |
| departments CRUD, single window uniqueness, head eligibility, deactivation rules | A-ADM | API | PASS |
| head removal blocked by queued transfers | A-ADM | API | FAIL (D-1) (needs registration) |
| transaction types CRUD and SLA bounds | A-ADM | API | PASS |
| document types CRUD, MIME/size validation, deactivation rule | A-ADM | API | PASS |
| `DocumentTypeService.list/get` | — | — | NOT TESTED |
| requirements replace/list, validation, DELETE grant | A-ADM, U-PRE | API, unit | PASS |
| external entities CRUD, deactivation with open transfer | A-ADM, W-EXT | API | PASS / BLOCKED (D-1) |
| citizens CRUD, normalization, duplicates, masking, search | A-USR, U-NRM, U-DTO | API, unit | PASS |
| citizen history (scope, 404) | A-RD | API | BLOCKED (D-1) |

## 7. Transactions (core)

| Function / Logic | Test File | Type | Status |
|---|---|---|---|
| `TransactionCreateService.create` (routing, events, token, counters, audit) | W-LIFE, W-REG, I-CON | E2E | **FAIL (D-1)** |
| registration rule branches before the crash (window, submitter, policy 503, drift 409, override-not-needed, validation) | W-REG | E2E | PASS |
| daily limit, override, submitter limit, sequential numbers | W-REG, I-CON | E2E, concurrency | FAIL (D-1) |
| `TransactionLifecycleService.run` (12 actions) | W-LIFE, A-RBAC, W-NDR | E2E | **FAIL (D-1)** |
| state machine, scope, holder rules, open document request block | W-LIFE, A-RBAC, W-EXT | E2E | BLOCKED (D-1) |
| `available` / `assignees` | W-LIFE, A-RD, A-RBAC | API | BLOCKED (D-1) |
| stale version (409), race (one winner), rollback atomicity | W-LIFE, I-CON | E2E, concurrency | BLOCKED (D-1) |
| `TransactionReadService.list` (filters, sort, search, inbox/mine/overdue) | A-RD, U-PRE, W-NDR | API, unit | BLOCKED (D-1) / PASS (date validation) |
| `TransactionOptionsService` (types, departments, assignees, current users) | A-RD, U-PRE | API, unit | BLOCKED (D-1) / PASS |
| `TransactionHistoryService.events` | W-LIFE | E2E | BLOCKED (D-1) |
| `TransactionHistoryService.time/visits/assignmentList` | W-LIFE, W-EXT, W-NDR | E2E | **FAIL (D-1)** |
| `TransactionReceiptService.change` (reissue/revoke) | W-EXT | E2E | **FAIL (D-1)** |
| `eligibleRecipient`, `assignedRecipientPredicate` | I-SVC, A-RD | integration | PASS |
| `loadTransactionActor` | I-SVC | integration | PASS |
| `reportVisitScope`, `transactionTimeExpressions` | U-SCP, W-NDR | unit, E2E | PASS (unit) |
| controller → service wiring and permission per action | U-CTL | unit | PASS |

## 8. Other modules

| Module | Function / Logic | Test File | Type | Status |
|---|---|---|---|---|
| external | send/return, owner rule, cancellation block, list/detail scope | W-EXT, I-CON | E2E | **FAIL (D-1)** (`change`) |
| communications | actions/contacts scope, outcome validation, log, history masking, concurrency | W-EXT, I-CON | E2E | **FAIL (D-1)** (`create`) / BLOCKED |
| documents | request list/detail/cancel, open-request guard (legacy rows) | W-EXT | E2E | **FAIL (D-1)** (`cancel`) / BLOCKED |
| documents | create / upload / review / download | — | — | N/A (removed from code, H-1) |
| public tracking | allowlist, invalid/non-canonical/expired/revoked tokens, use count, headers | W-EXT, U-PRE | E2E, unit | BLOCKED (D-1) / PASS (token shape) |
| public tracking | rate limiter | U-NRM, W-EXT | unit, API | PASS / BLOCKED |
| notifications | list/count/read/read-all, scope hiding, payload allowlist | W-NDR | E2E | BLOCKED (D-1) |
| notifications | SSE stream end-to-end via LISTEN/NOTIFY | W-NDR, U-CTL | E2E, unit | BLOCKED (D-1) / PASS (unit) |
| notifications | `DeadlineNotificationsService.scan` (lock, overdue, warning, delay, dedupe) | W-NDR | integration | BLOCKED (D-1) |
| notifications | `createTransactionNotification` / `createStaffNotification` dedupe | I-SVC | integration | FAIL (D-1) (setup registration) |
| settings | list/update, allowlist, ranges, audit | W-REG, U-PRE | E2E, unit | PASS |
| audit | list filters, actor-null exclusion, detail redaction, 404/400 | W-NDR, U-PRE | E2E, unit | BLOCKED (D-1) (file setup) / PASS |
| dashboard | KPIs, scope, date validation | W-NDR | E2E | **FAIL (D-1)** |
| reports | 15 kinds, scope, pseudonymization, clamping | W-NDR | E2E | **FAIL (D-1)** |
| reports | invalid filter combinations | U-PRE, W-NDR | unit, E2E | PASS (unit) |
| health | live / ready / 503 | U-CTL, A-GRD | unit, API | PASS |

## 9. Cross-cutting security

| Concern | Test File | Status |
|---|---|---|
| Every staff operation (98) requires a session | A-GRD | PASS |
| Foreign Origin rejected on every staff operation; unsafe methods need Origin | A-GRD | PASS |
| Permission codes enforced for 3 real roles across all contract operations, no side effects | A-GRD | PASS |
| Scope: out-of-department → 404 on reads and commands | A-RBAC | BLOCKED (D-1) |
| SQL injection payloads in 17 search endpoints + report/path/key params | A-SEC | BLOCKED (D-1) (file setup) |
| Mass assignment, malformed JSON, 413 body limit, no input echo, unique request ids | A-SEC | BLOCKED (D-1) (file setup) |
| Better Auth sign-up/admin routes unreachable | A-SEC | BLOCKED (D-1) (file setup) |
| Raw tokens never stored; private citizen data never in lists | A-SEC, W-EXT | BLOCKED (D-1) |

## 10. Code coverage (measured with Jest/istanbul over `src/**/*.ts`, excluding `main.ts` and specs)

| Metric | Run A (repository as-is) | Run B (candidate D-1 fix) |
|---|---|---|
| Lines | **75.14 %** (2113 / 2812) | **95.34 %** (2681 / 2812) |
| Statements | **70.71 %** (2627 / 3715) | **93.07 %** (3467 / 3725) |
| Functions | **60.61 %** (451 / 744) | **86.02 %** (640 / 744) |
| Branches | **52.94 %** (1194 / 2255) | **81.50 %** (1838 / 2255) |

Run B has 10 more statements because the candidate fix adds them. Lowest Run B line coverage among services: `document-type.service.ts` 79.5 % (list/get untested), `transaction-type.service.ts` 86.0 %, `department.service.ts` 86.4 %, `deadline-notifications.service.ts` 90.5 % (error path), `auth.service.ts` 90.2 % (credential-race and 5xx branches). Schema files show low function coverage because Drizzle `relations()` callbacks are never invoked; that is not a test gap.

Raw outputs (scratchpad, not committed): `run-A-unmodified.txt`, `run-B-patched.txt`, `run-A.json`, `run-B.json`, `coverage-unmodified/`, `coverage-patched/`.
