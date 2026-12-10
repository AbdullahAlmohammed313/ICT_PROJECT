-- Run ONCE as a PostgreSQL superuser (e.g. psql -U postgres -f roles.sql).
-- Replace both passwords first. This is NOT a migration.
--
-- masar_owner: owns the schema and runs migrations (MIGRATION_DATABASE_URL).
-- masar_app:   used by the running API (DATABASE_URL). It is not the table
--              owner, so it cannot disable triggers, and it has no UPDATE /
--              DELETE on the history tables.

-- Idempotent: safe to re-run (also when the test suite already created the roles).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'masar_owner') THEN CREATE ROLE masar_owner; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'masar_app') THEN CREATE ROLE masar_app; END IF;
END $$;
ALTER ROLE masar_owner LOGIN PASSWORD 'CHANGE_ME_OWNER';
ALTER ROLE masar_app   LOGIN PASSWORD 'CHANGE_ME_APP';
CREATE DATABASE masar OWNER masar_owner;

\connect masar
-- Extensions need a superuser; create them here so migrations can run as owner.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS btree_gist;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO masar_owner;
GRANT USAGE ON SCHEMA public TO masar_app;

-- Tables created by future migrations get runtime privileges automatically
-- (no DELETE by default; app_grants.sql adds the few exceptions).
ALTER DEFAULT PRIVILEGES FOR ROLE masar_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE ON TABLES TO masar_app;
ALTER DEFAULT PRIVILEGES FOR ROLE masar_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO masar_app;
