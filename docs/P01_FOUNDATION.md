# P01 — Backend foundation

- Existing PostgreSQL schema, SQL guards, projections, migrations and role seeds are unchanged. No migration runs automatically.
- Copy .env.example to .env only if absent. Set DATABASE_URL to the restricted masar_app role; MIGRATION_DATABASE_URL belongs to the owner and is not used by the API. Never use the test superuser for application requests.
- npm ci and npm run start:dev from the backend repository; configure explicit CORS_ORIGINS (HTTPS origins in production). Better Auth integration remains P03.
- GET /health/live checks application liveness. GET /health/ready queries PostgreSQL; 503 on failure without exposing DB details. It does not certify migration status.
- Global validation and safe HTTP error handling are wired. P02 freezes the provisional error contract.
- External Nest Observe instrumentation is disabled until privacy approval. Never log credentials, tokens or citizen data.
- DatabaseModule owns the pool and Drizzle service; feature modules import it explicitly. Controllers delegate to application services; no raw schema DTOs.
- Owner's manual verification: npm run build, npm run lint, npm run start:dev, /health/live, /health/ready (DB up/down), and CORS. Existing automated test is aligned to health but is not executed during this phase.
