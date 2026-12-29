# Backend and Database Quality Report

**Date:** 2026-12-19 · **Branch:** `dev` (HEAD `fa54217`, uncommitted test work) · **Scope:** backend, database, API, backend workflows. The frontend is out of scope.

> **Update 2026-12-29:** the D-1 fix is applied in `src/` (`rawTimestamp()`). Re-run the same day on a throw-away PostgreSQL 18.7 cluster: `test:db` 42/42, `test:all:cov` 327/327 (95.37 % lines, 81.52 % branches). The results below predate the fix (Run A / Run B). A second round of fixes the same day (see TECHNICAL_DEBT, "Fixes applied 2026-12-29") passes `test:db` 42/42 and `test:all` 354/354.

## Executive summary

- A real, executable backend test system now exists: **320 tests in 22 suites** (+ 42 existing DB tests + 1 e2e), running against a real, isolated PostgreSQL 17 and the real Nest application. No new dependencies were added.
- Running it uncovered **one CRITICAL defect (D-1)**, invisible to every earlier static check: with the installed `drizzle-orm` 0.45.4, raw `tx.execute()` returns `timestamptz` values as strings. As a result, **transaction registration always fails with HTTP 500**, and so do every lifecycle command, receipts, communications, external transfers, document-request cancel, history timings, the dashboard and reports. In practice, the core of the system does not work on the current dependency set.
- **Run A (repository as-is): 218 passed / 102 failed.** Every one of the 102 failures was traced to D-1.
- **Run B (candidate fix applied to a scratch copy only): 320 / 320 passed**, with 95.34 % line / 81.50 % branch coverage. This shows that, apart from D-1, the business rules, authorization and data integrity behave as documented.
- Production business code was **not** modified. Applying the D-1 fix needs your approval.

## 1. Testing infrastructure

| Item | Detail |
|---|---|
| Database | Throw-away cluster created with `initdb` in the session scratchpad, `127.0.0.1:55432`, trust auth. The machine's existing PostgreSQL service was not touched. |
| Isolation | Each integration file creates `masar_test_<time>_<rand>` through the existing `test/database/db.ts` (all 8 migrations as `masar_owner`), runs the app as `masar_app`, then drops the database (`WITH (FORCE)`). |
| App harness | `tests/helpers/test-app.ts` boots the real `AppModule` with `@nestjs/testing`. Only `DeadlineNotificationsService` is replaced by an inert provider (it is tested directly instead). |
| HTTP | `supertest` with a session cookie and trusted `Origin`, via an `Api` helper. |
| Fixtures | `tests/fixtures/seed.ts`: 2 directorates, 4 departments (one single window), 11 users covering all 5 system roles, 3 citizens, 3 types, 1 document type, 1 external entity, 3 settings. Synthetic test-only credential. |
| Back-dating | `backdate()` shifts one transaction's timestamps with a superuser session (`session_replication_role = replica`), only in the throw-away DB. |
| Required env | `TEST_DATABASE_ADMIN_URL` (superuser of a disposable cluster). |

## 2. Frameworks

Jest 30 + ts-jest, `@nestjs/testing`, `supertest`, `pg`, `class-validator`/`class-transformer`, Drizzle `PgDialect` (SQL rendering assertions), Jest/istanbul coverage. All were already in `package.json`.

## 3. Directory structure

```
tests/
  jest-unit.json            unit only (no DB)              npm run test:unit
  jest-integration.json     *.int-spec.ts (DB, runInBand)   npm run test:integration
  jest-all.json             everything + coverage config    npm run test:all / test:all:cov
  fixtures/seed.ts
  helpers/test-app.ts
  unit/{config,common,middleware,business_logic,validators,services,controllers}/
  api/{authentication,authorization,endpoints,security}/
  integration/{services,transactions}/
  workflows/business_processes/
```

Conventions: `*.spec.ts` for unit tests (also picked up by the existing `npm test`), `*.int-spec.ts` for DB-backed tests (never picked up by `npm test`). The existing `test/` folder is unchanged except for one config line (below).

## 4. Files created or changed

Created (23): the 3 Jest configs, `fixtures/seed.ts`, `helpers/test-app.ts`, 8 unit specs, 11 integration/API/workflow specs (listed in [BACKEND_TEST_COVERAGE_MATRIX.md](BACKEND_TEST_COVERAGE_MATRIX.md)); docs `TESTING_DISCOVERY_REPORT.md`, `BACKEND_TEST_COVERAGE_MATRIX.md`, this report.

Changed:
- `package.json`: 4 scripts (`test:unit`, `test:integration`, `test:all`, `test:all:cov`)
- `test/jest-e2e.json`: added the `.js` module mapper; fixes L-6, the e2e suite now loads and passes
- docs: domain error count corrected from 47 to 46; D-1 and new findings added to TECHNICAL_DEBT and the handover report

Not changed: anything under `src/`, `drizzle/`, `docs/contracts/`. No existing tests were deleted.

## 5–10. Results by area (Run A → Run B)

| Area | Main test files | Run A | Run B | Notes |
|---|---|---|---|---|
| Backend unit (config, errors, filter, guard, scopes, normalization, limiters, DTOs, pre-DB service checks, controllers, contract) | `tests/unit/**` | 146 / 146 | 146 / 146 | |
| Existing projection unit tests | `src/.../projection.spec.ts` | 7 / 7 | 7 / 7 | |
| Database (existing schema/invariant/concurrency) | `test/database/*` | 42 / 42 | — | unchanged |
| Database via services (principal, actor, recipients, writer, privileges, migrations) | I-SVC | 10 / 11 | 11 / 11 | writer test needs a registration |
| API: authentication | A-AUTH | 14 / 14 | 14 / 14 | |
| API: contract-driven guard (all 102 ops) | A-GRD | 10 / 10 | 10 / 10 | |
| API: endpoints (admin, users, citizens, reads) | A-ADM, A-USR, A-RD | 22 / 38 | 38 / 38 | |
| Authorization / RBAC / scope | A-RBAC | 0 / 13 | 13 / 13 | |
| Security | A-SEC | 0 / 9 | 9 / 9 | file setup registers a transaction |
| Concurrency / transactions | I-CON | 1 / 6 | 6 / 6 | |
| Business workflows | W-LIFE, W-REG, W-EXT, W-NDR | 8 / 66 | 66 / 66 | |
| E2E (existing health) | `test/app.e2e-spec.ts` | 1 / 1 | — | loads after config fix |

**Authentication and authorization are fully verified on the unmodified code.** Unauthenticated access to all 98 staff operations returns 401; a foreign Origin returns 403 on all of them; three real roles get 403 on every operation whose permission they lack, with no side effects. Login, cookie flags, refresh semantics, the 8-hour absolute limit, ban-on-next-request, password change revoking all sessions, logout and the login rate limit all behave as designed.

**Business rules verified in Run B** (blocked by D-1 in Run A):
- the complete 12-command lifecycle, including the reopen and second-visit paths
- stored projections equal a rebuild from the event log
- daily owner/submitter limits under parallel load: exactly 3 of 5 succeed, tracking numbers stay gap-free
- override rules, policy fail-closed (503), counter-drift detection
- external send/return and responsibility retention
- communications contact masking
- receipt reissue/revoke and public-tracking allowlist / expiry / rate limit
- document-request cancel and its guard
- notifications (dedupe, scope hiding, SSE over LISTEN/NOTIFY)
- the deadline scanner (lock, overdue, warning, delay, dedupe)
- dashboard KPIs by scope and all 15 report kinds
- audit redaction
- SQL-injection payloads on 17 search endpoints, mass assignment, 413 body limit, no input echo
- Better Auth internal routes unreachable

## 11. Coverage (measured)

| Metric | Run A | Run B |
|---|---|---|
| Lines | 75.14 % (2113/2812) | 95.34 % (2681/2812) |
| Statements | 70.71 % (2627/3715) | 93.07 % (3467/3725) |
| Functions | 60.61 % (451/744) | 86.02 % (640/744) |
| Branches | 52.94 % (1194/2255) | 81.50 % (1838/2255) |

Per-file details: [BACKEND_TEST_COVERAGE_MATRIX.md §10](BACKEND_TEST_COVERAGE_MATRIX.md).

## 12. Failed tests

Run A: 102 failures. All are D-1: 81 fail in setup with `register failed: 500` (`value.toISOString is not a function`), 4 return 500 directly, and 17 are downstream consequences inside the same file (each checked). Run B: none.

## 13. Defects discovered

| ID | Severity | Confirmed | Description | Evidence |
|---|---|---|---|---|
| **D-1** | **CRITICAL** | Yes, by execution | Drizzle 0.45.4 `tx.execute(sql…)` uses `rawQueryConfig`, whose type parser returns `timestamptz` as **string**. Eleven call sites type the result as `Date`, then pass it into timestamp columns (`.toISOString()` crash) or call `.getTime()`. Affected: `transaction-create` (registration), `transaction-lifecycle` (all 12 commands), `transaction-receipt`, `communications.create`, `external-transfers.change`, `document-request.cancel`, `transaction-history` (3 sites), `dashboard`, `reports`. | `node_modules/drizzle-orm/node-postgres/session.js` lines 21–57; debug call `ERR value.toISOString is not a function`; Run A vs Run B |
| L-12 | LOW | Yes | `validation-exception.ts` maps `isEnum` but not `isIn`, which every enum DTO uses, so enum errors show the generic message. | U-ERR |
| I-6 | INFO | Yes | Command error ordering: state/scope checks run before the version check. A stale client may receive `INVALID_TRANSITION` instead of `STALE_TRANSACTION`, and OWN-scope users get 403 (not 409) on closed transactions. | W-LIFE, I-CON |
| I-7 | INFO | Yes | `LAST_ADMIN` service branches are unreachable through the API (only an ADMIN may act on an ADMIN, so the actor remains). The protection is defense-in-depth backed by the DB trigger. | analysis + A-RBAC |
| L-6 | LOW | Confirmed, **fixed** (test config only) | `test/jest-e2e.json` lacked the module mapper. | baseline run vs now |

Previously documented findings confirmed by execution: H-2 (limiter is per IP and per process; 30-login budget per instance observed), M-1 (no listener reconnect), M-5 (successful logins consume the bucket), M-6 (failed sign-ins hidden from the audit reader), I-1 (clerk can cancel anywhere), I-4 (Express 100 kb body limit → 413).

**Candidate fix for D-1 (not applied):** wrap each raw timestamp in `new Date(...)` at the 11 sites. A script that reproduces it exactly is in the scratchpad (`tools/patch-d1.mjs`). A longer-term option is a small typed helper for "DB clock" queries, plus a unit test.

## 14. Blocked tests

All tests marked BLOCKED (D-1) in the matrix. They are executable and pass with the candidate fix; on the current code they cannot reach their target because registration fails.

## 15. Untested components

- `main.ts` bootstrap and CORS response headers (the test app does not call `enableCors`)
- the login credential-race branch
- `DocumentTypeService.list/get`
- `LAST_ADMIN` service branches (unreachable, I-7)
- 5xx paths of Better Auth
- the deadline scanner's error path
- multi-instance behaviour
- performance and load (H-3, M-2, M-4 need `EXPLAIN ANALYZE` on realistic data)
- the removed document upload/review feature (N/A, H-1)

## 16. Technical limitations

- Tests need a disposable PostgreSQL superuser (`TEST_DATABASE_ADMIN_URL`) and run in band. A full run takes about 1–2 minutes.
- The per-IP login limiter caps each test file at 30 logins; files are designed around it.
- No CI pipeline exists in the repository to run the suite automatically.
- Frontend contract compatibility is checked against `openapi.v1.json` only; the frontend repository was not available.

## 17. Recommended improvements

1. **Approve and apply the D-1 fix**, then run `npm run test:all:cov`. Expected result: 320/320.
2. Pin or upgrade-test `drizzle-orm` deliberately. D-1 is exactly the kind of regression this suite now catches.
3. Add CI (PostgreSQL service container + `npm run lint`, `npx tsc --noEmit`, `npm run test:db`, `npm run test:all:cov`) with coverage thresholds.
4. Fix L-12 (add an `isIn` message) and consider reordering the version check (I-6) for clearer client errors.
5. Address H-2 / M-5 before deployment, and add tests for trusted-proxy behaviour once configured.
6. Add `EXPLAIN`-based performance tests for search, dashboard and reports (M-2, M-4).

Frontend coordination: none of the new findings change the API contract. When D-1 is fixed, endpoints that currently return 500 will return their documented responses.
