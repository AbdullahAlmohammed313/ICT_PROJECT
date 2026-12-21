# Testing Discovery Report

**Date:** 2026-12-19 · **Branch:** `dev` · **Scope:** backend, database, API and backend-facing workflows. The frontend belongs to a separate team and is out of scope.

## 1. Knowledge revalidation

Re-read `CLAUDE.md`, the docs written during discovery (`docs/*.md`) and `docs/BACKEND_DISCOVERY_PROGRESS.md`, then re-checked them against the source:

| Check | Result |
|---|---|
| Mounted routes vs OpenAPI draft.26 (`scripts/audit-contract-routes.mjs`) | 102 / 102, no issues |
| `npx tsc --noEmit` | no errors |
| Source changes since discovery | none (`git status`: only documentation files changed) |
| Modules / controllers | 19 / 21, unchanged |
| Documented findings H-1…L-11 | still present in code |

No undocumented backend functionality was found. Two discovery items were **confirmed by execution** during this phase:

| Item | Evidence |
|---|---|
| L-6: `npm run test:e2e` cannot resolve `.js` import specifiers | `Cannot find module './modules/reports/reports.module.js' from '../src/app.module.ts'` (baseline run) |
| Existing DB tests are healthy | `npm run test:db`: 3 suites, 42 tests passed on PostgreSQL 17.11 |

## 2. Existing test infrastructure (baseline before this phase)

| Suite | Config | Command | Baseline result |
|---|---|---|---|
| Projection unit tests (`src/database/projections/projection.spec.ts`) | `jest.config.ts` | `npm test` | 1 suite, 7 passed |
| DB schema/lifecycle/concurrency (`test/database/*.db-spec.ts`) | `test/jest-db.json` | `npm run test:db` | 3 suites, 42 passed |
| E2E health (`test/app.e2e-spec.ts`) | `test/jest-e2e.json` | `npm run test:e2e` | **failed to load** (config defect L-6) |

Existing DB tests exercise SQL constraints and triggers directly through `pg`. They do **not** go through the Nest services, guards, controllers or DTOs. Before this phase, the whole HTTP/service layer (~4,000 lines) had no tests.

## 3. Environment

| Item | Finding |
|---|---|
| Node.js | v26.14.0 |
| PostgreSQL | 17.11 binaries installed locally; the machine's own PostgreSQL Windows service is stopped and was **not touched** |
| Test database | a throw-away cluster created with `initdb` in the session scratchpad, listening on `127.0.0.1:55432` only, trust auth, never connected to any real data |
| Isolation | every test file creates its own database `masar_test_<time>_<rand>` via the existing `createTestDb()` (migrations 0000–0007 applied as `masar_owner`, app runs as `masar_app`) and drops it with `DROP DATABASE … WITH (FORCE)` afterwards |
| `.env` | none present; tests set their own non-secret test values in-process |
| Can Jest boot the real `AppModule`? | **yes**, once the `.js` → `.ts` module mapper is configured (probe run passed) |

## 4. Tooling decision

Keep the project's existing stack. **No new dependencies.**

| Need | Tool (already installed) |
|---|---|
| Unit tests | Jest 30 + ts-jest |
| Nest wiring / app bootstrap | `@nestjs/testing` |
| HTTP API tests | `supertest` against the real Nest app |
| Database integration | real PostgreSQL via `pg` + the existing `test/database/db.ts` harness |
| DTO validation | `class-validator` / `class-transformer` directly |
| SQL rendering assertions | Drizzle `PgDialect` |
| Coverage | Jest built-in (`--coverage`, v8/istanbul) |
| Contract checks | `scripts/audit-contract-routes.mjs` + `openapi.v1.json` |

## 5. Testing scope

| Layer | In scope | Approach |
|---|---|---|
| Pure logic (env validation, normalization, errors, filter, response helpers, scopes, limiters, DTOs, guard) | yes | unit, no DB |
| Service pre-DB validation branches | yes | unit with a DB stub that fails if touched |
| All 102 endpoints: auth, validation, status codes, envelopes | yes | API tests on the real app + isolated DB |
| RBAC / scope / privilege escalation | yes | API tests with real seeded roles |
| Transaction lifecycle, registration limits, external, communications, receipts, public tracking, notifications, dashboard, reports, audit | yes | workflow tests that check the final DB state |
| Projection rebuild equivalence | yes | compare DB projections with `projectEvents()` |
| Concurrency (parallel commands, parallel registrations) | yes | parallel HTTP requests |
| Deadline scanner | yes | direct service call with superuser back-dating in the test DB |
| Document upload/review | **not applicable**, feature removed (H-1) | list/detail/cancel tested on seeded legacy rows |
| Frontend / browser | **out of scope** | — |

## 6. Discrepancies and constraints affecting tests

1. **Login rate limiter keyed on IP** (H-2): all test requests come from 127.0.0.1, so each app instance allows ≤ 30 login attempts and ≤ 10 per username per 15 min. Test files are designed to log each user in once and reuse the session.
2. **Deadline scanner starts on boot.** API tests replace it with an inert provider so it can't inject notifications at random times; it is tested directly instead.
3. **Document request creation is impossible through the API.** Legacy rows are inserted directly into the test DB to exercise list/detail/cancel and the `OPEN_DOCUMENT_REQUEST` guard.
4. **Back-dating needs trigger bypass.** Events are append-only, so overdue/delay scenarios shift timestamps with `session_replication_role = replica` as superuser, **only inside the throw-away test DB**.
5. Test credentials are synthetic and live only in `tests/fixtures/seed.ts`.
