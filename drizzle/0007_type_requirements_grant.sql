-- Narrow catalog-only deletion privilege; no change to historical tables.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'masar_app') THEN
    GRANT DELETE ON TABLE public.type_requirements TO masar_app;
  END IF;
END;
$$;
