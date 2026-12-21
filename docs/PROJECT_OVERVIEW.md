# MASAR Backend — Project Overview

> Source of truth: the code in this repository, inspected 2026-12-19 on branch `dev` (HEAD `fa54217`).
> Anything not provable from this repository is marked **NOT VERIFIED**.

## 1. What the system is

MASAR (مسار, "path") is an Arabic-language government **single-window transaction tracking system**.

- A citizen arrives at the *single window* (النافذة الواحدة), a department flagged `is_single_window`.
- A window clerk registers a **transaction** (معاملة) for the citizen. The system gives it a yearly tracking number `HMS-<year>-<6 digits>` and prints a receipt with a QR tracking token.
- The transaction is routed automatically to the transaction type's initial department. From there it moves between departments and employees: receive, assign, transfer, redirect, wait for the citizen, send to an external entity, return to the window, close, reject, cancel, reopen.
- Every movement is written to an append-only event log. Projections (department visits, assignments, status intervals) are kept in sync so durations and lateness can be measured.
- Citizens track a transaction anonymously with the QR token (`POST /public/tracking`).
- Staff get in-app notifications, a dashboard, reports and an audit log.

Business time zone: `Asia/Damascus`. Phone format: Syrian mobile `09XXXXXXXX`. National ID: 11 digits. All API messages are Arabic.

## 2. This repository

This repository contains **only the backend API and the database definition**:

| Area | Location |
|---|---|
| NestJS application | `src/` |
| Drizzle schema (TypeScript) | `src/database/schema/` |
| SQL migrations (applied with `drizzle-kit migrate`) | `drizzle/` |
| Reference copies of hand-written SQL and DB role setup | `src/database/sql/` |
| Database integration tests (real PostgreSQL) | `test/database/` |
| API contract (OpenAPI 3, fixtures, RBAC matrix) | `docs/contracts/` |
| Design decisions, ERD (Arabic) | `docs/DECISIONS.md`, `docs/database/ERD.md` |
| Phase progress logs (P01–P08) | `docs/P0*_*.md` |
| Scripts: admin bootstrap, contract route audit, Better Auth schema config | `scripts/` |

The **frontend is not in this repository.** According to the phase logs there are two separate frontend apps, a staff **Dashboard** and a **Citizen** app, kept in a separate repository (**NOT VERIFIED**: no frontend source was available for inspection). The backend's contract with them is `docs/contracts/openapi.v1.json`.

## 3. Engineering ownership

| Area | Owner |
|---|---|
| Backend architecture, business logic, API, integrations | Backend / DB architect (the scope of these documents) |
| Database schema, migrations, data integrity | Backend / DB architect |
| Dashboard and Citizen frontends | **Separate frontend team — out of scope** |

Frontend changes required by backend work are written up in [FRONTEND_INTEGRATION_CONTRACTS.md](FRONTEND_INTEGRATION_CONTRACTS.md), never implemented here.

## 4. Technology

| Concern | Technology (version from `package.json`) |
|---|---|
| Runtime | Node.js, ESM (`module: nodenext`) |
| Framework | NestJS 12 (`@nestjs/core`, `@nestjs/platform-express`) |
| Language | TypeScript 6 (`strict`) |
| Database | PostgreSQL with `pg_trgm` and `btree_gist` |
| ORM / migrations | Drizzle ORM 0.45 + `pg` 8, drizzle-kit 0.31 |
| Authentication | Better Auth 1.7 (username + admin plugins, Drizzle adapter), wrapped by a Nest facade |
| Validation | `class-validator` / `class-transformer` (global `ValidationPipe`); Zod only for settings values |
| Real-time | Server-Sent Events backed by PostgreSQL `LISTEN/NOTIFY` |
| Tests | Jest 30 + ts-jest; DB tests on throw-away PostgreSQL databases |
| Lint | oxlint (type-aware) |

## 5. Size at inspection

- 19 Nest modules, 21 controllers, **102 HTTP operations** (matches the 102 operations in OpenAPI `1.0.0-draft.26`, checked with `node scripts/audit-contract-routes.mjs`, no issues).
- 30 database tables, 15 enums, 8 migrations (`0000`–`0007`).
- ~4,000 lines of application TypeScript (dense style, often one statement per line).
- `npx tsc --noEmit` produced no errors at inspection time.

## 6. Delivery status (from the code, not from the phase logs)

| Capability | Status |
|---|---|
| Staff authentication (login, session, refresh, logout, profile, password change) | Implemented |
| RBAC with scoped grants, role management | Implemented |
| Users, directorates, departments, transaction/document types, requirements | Implemented |
| Citizens CRUD and history | Implemented |
| Transaction registration, 12 lifecycle commands, history, time summary | Implemented |
| Receipt re-issue / tracking revoke, public tracking | Implemented |
| External entities and external transfers | Implemented |
| Manual communications log | Implemented |
| Notifications (list/read, SSE stream, deadline scanner) | Implemented |
| Settings (3 keys), audit reader, dashboard, reports (15 kinds) | Implemented |
| **Document requests: create, upload links, uploads, review, download** | **Removed** in commit `6f4af15`. Only list, detail and cancel remain. See [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md) H-1. |

The phase logs (`docs/P06_PROGRESS.md`, `docs/P08_PROGRESS.md`) still describe the removed upload features and report 113 operations; they are out of date on this point.

## 7. Related documents

- [BACKEND_ARCHITECTURE.md](BACKEND_ARCHITECTURE.md) · [DATABASE_DESIGN.md](DATABASE_DESIGN.md) · [API_REFERENCE.md](API_REFERENCE.md)
- [BUSINESS_LOGIC.md](BUSINESS_LOGIC.md) · [DATA_FLOW.md](DATA_FLOW.md) · [AUTHENTICATION_AND_AUTHORIZATION.md](AUTHENTICATION_AND_AUTHORIZATION.md)
- [ENGINEERING_HANDOVER_REPORT.md](ENGINEERING_HANDOVER_REPORT.md) · [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md)
