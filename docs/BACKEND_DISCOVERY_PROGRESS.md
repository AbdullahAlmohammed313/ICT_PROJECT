# Backend Discovery Progress

**Checkpoint:** Discovery phase 1 complete (documentation only) — 2026-12-19, branch `dev`, HEAD `fa54217`.
**Changes made:** documentation files only (this `docs/` set and `CLAUDE.md`). No source, schema, migration, test or data changes.

## 1. Inspected directories

| Directory | Coverage |
|---|---|
| `src/` (all subfolders) | every `.ts` file read in full |
| `src/database/schema/` | all 15 files |
| `src/database/sql/` | all 7 SQL files |
| `src/database/projections/` | `projection.ts` (key functions), `projection.spec.ts` (test count) |
| `drizzle/` | all 8 SQL migrations; `meta/_journal.json`; snapshots listed (not read line by line) |
| `scripts/` | all 3 files |
| `test/` | file list, describe/test counts, `db.ts` migration setup, `app.e2e-spec.ts` |
| `docs/` | all phase logs, contract README, decision/ERD headings |
| `docs/contracts/` | OpenAPI operation list, security scheme, version; RBAC matrix and fixtures keys |
| root config | `package.json`, `.env.example`, `.gitignore`, `tsconfig*.json`, `nest-cli.json`, `jest.config.ts`, `drizzle.config.ts`, `README.md`, `AGENTS.md`, `CLAUDE.md` |

## 2. Excluded files and reasons

| Path | Reason |
|---|---|
| `node_modules/`, `dist/`, `tsconfig.build.tsbuildinfo` | third-party / build output |
| `package-lock.json` | only declared ranges used |
| `drizzle/meta/000*_snapshot.json` | generated; equivalent to `0001_schema.sql` + schema TS |
| `docs/database/DATABASE_REPORT.html`, full text of `docs/database/ERD.md` and `docs/DECISIONS.md` | design documents in Arabic; headings reviewed, code treated as source of truth |
| full body of `docs/contracts/openapi.v1.json` (25k lines), `fixtures.v1.json` | summarized via script; per-schema field details not cross-checked |
| `test/database/actions.ts`, `fixtures.ts` bodies; DB spec bodies | testing is out of scope for this phase; only counts and structure recorded |
| `.claude/skills/` | agent tooling, not backend code |
| Frontend | not in this repository (separate team) |

## 3. Backend modules analyzed (19/19)

App, Database, Health, StaffAuth, Users, Rbac, Organization, Citizens, TransactionTypes, Documents, Transactions, External, Communications, PublicTracking, Notifications, Settings, Audit, Dashboard, Reports. Plus `src/common/*`, `src/config/env.ts`, `src/main.ts`.

## 4. Database components analyzed

- 30/30 tables (columns, keys, checks, indexes)
- 15/15 enums
- 11/11 trigger functions, 18 triggers, 1 EXCLUDE constraint
- 8/8 migrations, RBAC seed, runtime grants, roles script
- Access patterns: transactions, locks, scope predicates, reports SQL, deadline SQL

## 5. API endpoints analyzed

102/102 mounted operations (controller + DTO + service). Static audit against OpenAPI draft.26: 0 issues.

## 6. Business workflows traced

| Workflow | Status |
|---|---|
| Staff login, request authentication, refresh, logout, password change | traced |
| First admin bootstrap | traced |
| Registration (limits, override, counters, token) | traced |
| Lifecycle: receive, assign, redirect, finish-and-transfer, return, wait-citizen, resume, close, reject, cancel, reopen, notes | traced |
| Available actions, assignee options | traced |
| Receipt reissue / revoke, public tracking | traced |
| External send / return | traced |
| Communications | traced |
| Document request list/detail/cancel | traced |
| User create/update/reset/disable/reactivate | traced |
| Role create/update | traced |
| Directorate / department / type / document type / requirements / external entity CRUD | traced |
| Notifications write, deadline scan, SSE, read | traced |
| Settings, audit reader | traced |
| Dashboard and 15 report kinds | traced at query-structure level (SQL semantics not executed) |

## 7. Unverified areas

| Area | Why unverified |
|---|---|
| Runtime behaviour of any endpoint | no server/DB executed (instructed: no testing) |
| SQL correctness and performance of reports, dashboard, deadline scan | not executed, no `EXPLAIN` |
| PostgreSQL version and extensions in target environments | no environment access |
| Whether migrations 0000–0007 are applied in any environment (esp. 0007 grant) | no DB access |
| Settings values in any environment | no DB access |
| Frontend usage of each operation, generated client version | frontend repository not available |
| Better Auth internal behaviour (hash algorithm, `getSession` refresh semantics) beyond its documented API | library internals not inspected |
| Deployment topology, proxy, TLS, Node version, CI | no infrastructure files in repo |
| `npm run test:e2e` module resolution (L-6) | not run |
| Accuracy of phase-log claims about earlier verification | historical; not re-run |
| OpenAPI schema field-level parity with DTOs/response shapes | only path/method/policy/status were machine-checked |

## 8. Documentation completed

| File | Status |
|---|---|
| `CLAUDE.md` | done |
| `docs/PROJECT_OVERVIEW.md` | done |
| `docs/BACKEND_ARCHITECTURE.md` | done (architecture, module, request-lifecycle diagrams) |
| `docs/DATABASE_DESIGN.md` | done |
| `docs/DATABASE_RELATIONSHIPS.md` | done (ER diagram) |
| `docs/API_REFERENCE.md` | done |
| `docs/BUSINESS_LOGIC.md` | done (registration flow, state machine) |
| `docs/BACKEND_MODULE_INVENTORY.md` | done |
| `docs/DATA_FLOW.md` | done (backend-to-DB, lifecycle, public, notification flows) |
| `docs/AUTHENTICATION_AND_AUTHORIZATION.md` | done (login sequence, guard flow) |
| `docs/DEPENDENCIES.md` | done |
| `docs/CONFIGURATION_AND_ENVIRONMENT.md` | done |
| `docs/TECHNICAL_DEBT.md` | done (health assessment) |
| `docs/FRONTEND_INTEGRATION_CONTRACTS.md` | done |
| `docs/ENGINEERING_HANDOVER_REPORT.md` | done |
| `docs/BACKEND_DISCOVERY_PROGRESS.md` | this file |

## 9. Remaining tasks

0. **Testing phase completed 2026-12-19:** 320 tests created and executed (Run A 218/102, all failures caused by D-1; Run B with the candidate fix 320/0). See `docs/BACKEND_DATABASE_QUALITY_REPORT.md`. Next: owner approval to apply the D-1 fix.
1. Owner decision on H-1 (document workflow).
2. Field-level OpenAPI ↔ DTO/response parity check (partially covered by API tests).
3. ~~Runtime verification on an isolated database~~ done in the testing phase.
4. `EXPLAIN ANALYZE` of hot queries with realistic volumes.
5. Remediation of HIGH/MEDIUM findings (each needs owner approval; schema changes via new migrations).
6. Refresh stale docs (`docs/contracts/README.md`, phase logs P06/P08 notes, README).
