# Configuration and Environment

No secret values are recorded here. Template: `.env.example`. Real `.env` files are gitignored.

## 1. Environment variables read by the API

Validated at startup by `validateEnvironment` (`src/config/env.ts`); startup fails on any error.

| Variable | Required | Default (non-production) | Validation |
|---|---|---|---|
| `NODE_ENV` | no | `development` | one of `development`, `test`, `production` |
| `PORT` | no | `3000` | integer 1–65535 |
| `DATABASE_URL` | **yes** | — | `postgres:`/`postgresql:` URL with host and database name. Should use the runtime role `masar_app`. |
| `CORS_ORIGINS` | yes in production | `http://localhost:5173,http://localhost:5174,http://127.0.0.1:5173,http://127.0.0.1:5174` | comma list of exact origins (`URL.origin` must equal the entry); HTTPS only in production; deduplicated |
| `BETTER_AUTH_SECRET` | **yes** | — | ≥ 32 chars; rejected if it contains `change me`/`change.me`/`placeholder` |
| `BETTER_AUTH_URL` | no | `http://localhost:3000` | must be a bare origin; HTTPS in production |
| `STAFF_ORIGINS` | yes in production | `http://localhost:5173,http://127.0.0.1:5173` | non-empty **subset of `CORS_ORIGINS`**; used for the guard's Origin check and Better Auth trusted origins |
| `TRUST_PROXY` | behind a reverse proxy | off | hop count 1–9, or a comma list of proxy IPs/CIDRs (`loopback`, `linklocal`, `uniquelocal` allowed). `true` is rejected because clients could then forge their address. |

The cookie is SameSite=Lax, so the API and the staff frontend must be **same-site** (same registrable domain) and use HTTPS in production.

## 2. Variables used only by tooling

| Variable | Used by | Purpose |
|---|---|---|
| `MIGRATION_DATABASE_URL` | `drizzle.config.ts` (falls back to `DATABASE_URL`) | schema owner `masar_owner` for migrations |
| `TEST_DATABASE_ADMIN_URL` | `test/database/db.ts` | superuser connection that creates throw-away test databases |
| `MASAR_BOOTSTRAP_USERNAME`, `MASAR_BOOTSTRAP_NAME`, `MASAR_BOOTSTRAP_PASSWORD` | `scripts/bootstrap-admin.mjs` | one-time first admin; remove afterwards |

## 3. Stale variables in `.env.example`

| Variable | Status |
|---|---|
| `PRIVATE_DOCUMENT_DIR` | **not read by any code** (upload storage removed) |
| `DOCUMENT_CLAMSCAN_PATH` | **not read by any code** |
| `OBSERVE_APP_KEY` / `OBSERVE_APP_SECRET` (mentioned in README) | not used; telemetry not wired and not approved |

## 4. Database setup procedure (from repository scripts)

1. As a PostgreSQL superuser, run `src/database/sql/roles.sql` **after replacing the placeholder passwords**. It creates `masar_owner`, `masar_app`, database `masar`, the extensions and default privileges.
2. Set `MIGRATION_DATABASE_URL` (owner) and run `npm run db:migrate`. Migrations 0000–0008 apply, including RBAC seed and runtime grants.
3. Set `DATABASE_URL` (app role) and run `npm run auth:bootstrap-admin` with the three `MASAR_BOOTSTRAP_*` variables; then remove them.
4. Sign in as admin and configure the three business settings (§5), the organization (directorates, departments, exactly one single-window department, heads), transaction types and users.

No migration runs automatically on startup.

## 5. Business settings (database, `settings` table)

Edited through `PATCH /settings/:key` (`settings.manage` ALL). None are seeded; registration returns 503 until set.

| Key | Range | Consumer |
|---|---|---|
| `daily_limit.per_owner` | 1–1,000,000 | registration |
| `daily_limit.per_submitter` | 1–1,000,000 | registration with a separate submitter |
| `access_token.tracking_ttl_days` | 1–3,650 | registration, receipt reissue |

## 6. Hard-coded operational constants

| Constant | Value | Location |
|---|---|---|
| Session sliding expiry / update age | 30 min / 5 min | `auth.factory.ts` |
| Absolute session lifetime | 8 h | `auth.service.ts` (`ABSOLUTE_MS`) |
| Login limiter | 30/IP, 10/username per 15 min, 10,000 buckets | `login-limiter.service.ts` |
| Public tracking limiter | 60/min/IP, 600/min global, 10,000 buckets | `public-rate-limit.service.ts` |
| Global command lock key | `873202601` | many files + bootstrap script |
| Deadline scanner lock / interval | `873202602` / 60 s | `deadline-notifications.service.ts` |
| Deadline thresholds | warning ≥ 80 %, overdue > 100 %, receipt delayed > 24 h | same |
| SSE connection lifetime | 20 s | `notifications.controller.ts` |
| pg connection timeout | 5 s (pool size = pg default) | `database.service.ts` |
| Business time zone | `Asia/Damascus` | create, dashboard, reports |
| Tracking number format | `HMS-<year>-<6 digits>` | `transaction-create.service.ts` |
| Page size max | 100 | DTOs |
| Report/dashboard max span | 365 days | services |

## 7. Execution procedures

| Task | Command |
|---|---|
| Install | `npm ci` |
| Dev server | `npm run start:dev` |
| Build / prod | `npm run build` then `npm run start:prod` (`node dist/main`) |
| Type check | `npx tsc --noEmit` |
| Lint | `npm run lint` |
| Unit tests | `npm test` (`*.spec.ts`, excludes `*.db-spec.ts`) |
| DB tests | `npm run test:db` (needs `TEST_DATABASE_ADMIN_URL`) |
| E2E | `npm run test:e2e` |
| Generate migration | `npm run db:generate` |
| Apply migrations | `npm run db:migrate` |
| Contract route audit | `node scripts/audit-contract-routes.mjs` |

## 8. Deployment and infrastructure

There is **no** Dockerfile, compose file, CI workflow, Kubernetes manifest, reverse-proxy config or `engines` field in this repository. Deployment topology, Node version, TLS termination and proxy behaviour are **NOT VERIFIED**. Requirements implied by the code:

- HTTPS and a same-site domain for the staff frontend and API.
- If behind a reverse proxy: set `TRUST_PROXY` and rate-limit at the ingress. In-memory limiters are per process.
- Proxy must not buffer SSE (`X-Accel-Buffering: no` is already sent) and must allow long-lived connections.
- Request path logging must not capture legacy citizen URLs with tokens (see phase log P06).
- Multiple instances are supported for correctness (advisory locks, LISTEN per instance) but rate limits become per instance.
