# Dependencies

From `package.json` (versions are declared ranges; resolved versions are in `package-lock.json`).

## 1. Runtime dependencies

| Package | Range | Used for | Used in code? |
|---|---|---|---|
| `@nestjs/common`, `@nestjs/core` | ^12.0.1 | framework | yes |
| `@nestjs/platform-express` | ^12.0.1 | HTTP adapter (Express) | yes (implicit) |
| `@nestjs/config` | ^12.1.1 | `ConfigModule`, `ConfigService` | yes |
| `drizzle-orm` | ^0.45.4 | query builder, schema | yes |
| `pg` | ^8.23.1 | PostgreSQL driver, `Pool`, LISTEN | yes |
| `better-auth` | ^1.7.30 | sessions, password hashing (`better-auth/crypto`) | yes |
| `@better-auth/drizzle-adapter` | ^1.7.30 | Better Auth ↔ Drizzle | yes |
| `class-validator`, `class-transformer` | ^0.15.1 / ^0.5.1 | DTO validation | yes |
| `zod` | ^4.6.7 | settings value validation only | yes (`settings.service.ts`) |
| `rxjs` | ^7.8.1 | notification `Subject` | yes |
| `reflect-metadata` | ^0.2.2 | decorators | yes (implicit) |
| `dotenv` | ^18.0.10 | `.env` loading for `drizzle.config.ts` and `scripts/bootstrap-admin.mjs` | scripts only. The Nest app relies on `ConfigModule`. |
| `@nestjs/observe` | ^0.3.0 | NestJS Observe telemetry | **not imported**. Must stay disabled until privacy approval (`AGENTS.md`). |
| `@thallesp/nestjs-better-auth` | ^2.8.0 | community Better Auth Nest integration | **not imported** (unused dependency) |

## 2. Development dependencies

| Package | Purpose |
|---|---|
| `@nestjs/cli`, `@nestjs/schematics` | build (`nest build`), generators |
| `@nestjs/mau` | `npm run deploy` (`nest deploy`) to the Mau platform. Not configured or verified. |
| `@nestjs/testing`, `jest`, `ts-jest`, `@types/jest`, `supertest`, `@types/supertest` | tests |
| `drizzle-kit` | `db:generate`, `db:migrate` |
| `auth` | Better Auth CLI (schema generation) |
| `oxlint`, `oxlint-tsgolint` | lint (`npm run lint`) |
| `prettier` | format |
| `typescript` (^6.0.2), `ts-node`, `ts-loader`, `tsconfig-paths`, `source-map-support` | toolchain |
| `@types/express`, `@types/node` (^24), `@types/pg` | types |

## 3. Platform requirements

- **Node.js:** Nest 12 packages are ESM-only; per `AGENTS.md` a CommonJS project needs Node 20.19+ / 22.12+. This project is ESM (`module: nodenext`, `.js` import specifiers). The Node version used in deployment is **NOT VERIFIED** (no `engines` field, no `.nvmrc`).
- **PostgreSQL** with `pg_trgm` and `btree_gist` available (a superuser creates them, see `src/database/sql/roles.sql`).
- **Better Auth** schema compatibility: `src/database/schema/auth.ts` is generated from `scripts/better-auth-schema.config.ts` and then hand-edited (marked `EDITED`). Upgrading Better Auth or its plugins requires regenerating and diffing.

## 4. Internal dependency hot spots

| Shared code | Dependents | Risk |
|---|---|---|
| `modules/transactions/transaction-actor.ts` | ~17 services across 12 modules, plus `common/auth/admin-transaction.ts` | Any change affects authorization everywhere |
| `common/auth/scope.ts` | transactions, citizens, documents, external, communications, notifications, dashboard, reports | Read vs write scope semantics |
| `modules/transactions/transaction-time-sql.ts` | transaction list, dashboard, reports, deadline scanner | Must match `computeDurations()` |
| `modules/transactions/transaction-read.service.ts#detailQuery` | lifecycle, create, receipt, external | Response shape of every command |
| `modules/notifications/notification-writer.ts` | transactions, external, users, rbac | Dedupe semantics |
| Advisory lock key `873202601` | all writers + `scripts/bootstrap-admin.mjs` | Global serialization point |

## 5. Dependency hygiene findings

- Two unused runtime packages: `@thallesp/nestjs-better-auth`, `@nestjs/observe`.
- `README.md` is mostly the Nest starter text and advertises `npx @nestjs/observe link`, which conflicts with the project's privacy policy in `AGENTS.md`.
- `dist/` and `tsconfig.build.tsbuildinfo` exist in the working tree (both gitignored).
