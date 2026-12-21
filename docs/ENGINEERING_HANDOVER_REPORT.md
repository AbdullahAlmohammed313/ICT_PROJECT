# Engineering Handover Report — Backend and Database

**Date:** 2026-12-19 · **Branch:** `dev` · **HEAD:** `fa54217` · **Scope:** backend + database only (frontend is owned by a separate team)
**Method:** full read of every backend source file, schema file and migration; static contract route audit (`node scripts/audit-contract-routes.mjs`: 102/102, no issues); `npx tsc --noEmit` (no errors). No database, server, tests or builds were run, and no code, schema or data was changed.

> **Update 2026-12-19 (testing phase):** a real test suite was run against an isolated PostgreSQL database. It found **D-1 (CRITICAL)**: with `drizzle-orm` 0.45.4, raw-SQL timestamps are strings, so registration and most transaction commands return 500. The "0 CRITICAL" count below predates that finding. See [BACKEND_DATABASE_QUALITY_REPORT.md](BACKEND_DATABASE_QUALITY_REPORT.md).

## 1. Executive summary

The MASAR backend is a mature, security-conscious NestJS 12 modular monolith over PostgreSQL. Its strongest property is data integrity: the transaction lifecycle is event-sourced with projections, and the database itself enforces the invariants with deferred constraint triggers, exclusion constraints, guard triggers and append-only history. Authorization is database-driven, re-validated live per request and per transaction, and fails closed.

The main concerns:

1. **Functional gap (H-1):** the document-request/upload/review feature was removed in a recent refactor. The schema, enums, permissions, docs and the frontend contract history still assume it.
2. **Deployment readiness (H-2):** rate limiting assumes a direct client connection and is in-memory.
3. **Scalability (H-3, M-2…M-4):** one global advisory lock serializes every write; several hot queries can't use indexes or do per-row sub-queries.
4. **Verification debt (M-9):** no automated tests for the Nest layer; the phase logs show most acceptance testing is still pending with the owner.

## 2. System at a glance

| Item | Value |
|---|---|
| Modules / controllers / operations | 19 / 21 / 102 |
| Tables / enums / migrations | 30 / 15 / 8 |
| Auth | Better Auth DB sessions in HttpOnly cookie, 30 min sliding + 8 h absolute; Nest facade only |
| RBAC | 5 system roles, 29 permissions, scopes OWN/DEPARTMENT/DIRECTORATE/ALL; custom roles allowed (ADMIN-only management) |
| Public surface | `POST /public/tracking` with hashed 256-bit tokens, `/health/*`, `/auth/login` |
| Real-time | SSE + PostgreSQL LISTEN/NOTIFY |
| Background | in-process 60 s deadline scanner (advisory try-lock) |
| External services | none |

## 3. Key workflows traced end-to-end

| Workflow | Entry | Traced to |
|---|---|---|
| Staff login / per-request auth / refresh / logout / password change | `StaffAuthController` | `sessions`, `accounts`, `users`, principal tables, `audit_logs` |
| Registration with daily limits, override, tracking number, receipt token | `POST /transactions` | 12 tables + deferred invariants |
| 12 lifecycle commands | `TransactionsController` → `TransactionLifecycleService.run` | events, visits, assignments, intervals, notifications, audit |
| Receipt reissue / revoke | `TransactionReceiptService` | `citizen_access_tokens`, events |
| Public tracking | `PublicTrackingService` | atomic token use + allowlisted reads |
| External send / return | `ExternalTransfersService` | `external_transfers`, intervals, events |
| Communication logging | `CommunicationsService` | `communications`, events |
| Document request cancel | `DocumentRequestService` | requests, tokens, intervals |
| User / role / org administration | Users, Rbac, Organization services | guard triggers, session revocation |
| Notifications (write, scan, stream, read) | writer, scanner, stream, service | `notifications`, NOTIFY |
| Dashboard / reports | Dashboard, Reports services | scoped aggregate SQL |

Details: [BUSINESS_LOGIC.md](BUSINESS_LOGIC.md), [DATA_FLOW.md](DATA_FLOW.md).

## 4. Findings overview

Full list with file references: [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md).

| Severity | Count | Highlights |
|---|---|---|
| CRITICAL | 0 | — |
| HIGH | 3 | H-1 document workflow removed; H-2 proxy-unaware in-memory rate limits; H-3 global write lock |
| MEDIUM | 9 | LISTEN no reconnect; unusable trigram index; missing submitter index; per-row clock sub-queries; limiter counts successes; failed logins hidden from audit; no registration idempotency; 5xx logged without detail; no service tests |
| LOW | 11 | doc/contract drift, dead code/config, dedupe quirks, version churn, clock source, e2e config, etc. |
| INFO | 5 | policy confirmations (cancel scope, completion at window, etc.) |

## 5. Recommended next steps (priority order)

1. **Decide H-1** with the product owner: restore the document workflow from history or remove it cleanly (contract, enums, permission, docs). Coordinate with the frontend team (FRONTEND_INTEGRATION_CONTRACTS FC-1).
2. **Before any deployment:** fix H-2 (trusted proxy + shared/ingress limits), M-5 (limiter counting), M-8 (error diagnostics), and M-1 (LISTEN reconnect).
3. **Add focused tests** around authorization scopes, lifecycle transitions and registration limits (M-9), so later performance work (H-3) can be done safely.
4. **Performance:** run `EXPLAIN ANALYZE` on realistic data for search, dashboard, reports and the deadline scanner; then add the submitter index (M-3), switch searches to index-friendly predicates (M-2), and narrow the global lock (H-3). Schema changes need a forward migration and owner approval.
5. **Hygiene:** update `docs/contracts/README.md`, the README and stale `.env.example` entries; remove unused dependencies; unify the SQL copies.
6. **Owner configuration:** the three settings keys, the single-window department and heads, and migration 0007 applied.

## 6. Constraints for future work

- Do not modify frontend code; record contract changes in `openapi.v1.json` and FRONTEND_INTEGRATION_CONTRACTS.md.
- Schema changes only through new forward migrations in `drizzle/` (owner role). Never edit applied migrations.
- Preserve append-only history, `expectedLastEventAt` semantics, live actor reload, and the fail-closed guard.
- Keep `@nestjs/observe` and any third-party telemetry disabled unless privacy approval is given (`AGENTS.md`).
- The project workflow (phase logs) says the owner runs functional tests and authorizes commits/pushes.

## 7. Unverified areas

See [BACKEND_DISCOVERY_PROGRESS.md §7](BACKEND_DISCOVERY_PROGRESS.md#7-unverified-areas).
