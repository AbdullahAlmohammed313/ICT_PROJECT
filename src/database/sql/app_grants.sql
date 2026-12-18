-- Runtime privileges for the application role (see roles.sql). Skipped when
-- the role does not exist (e.g. a developer database without role separation).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'masar_app') THEN
    GRANT USAGE ON SCHEMA public TO masar_app;
    GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO masar_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO masar_app;
    -- Better Auth deletes expired sessions and verification rows.
    GRANT DELETE ON sessions, verifications TO masar_app;
    -- History is append-only for the application.
    REVOKE UPDATE, DELETE, TRUNCATE ON transaction_events, audit_logs FROM masar_app;
    -- Seeded system data is read-only at runtime except through admin features.
    GRANT DELETE ON role_permissions TO masar_app;
    GRANT DELETE ON type_requirements TO masar_app;
  END IF;
END;
$$;
