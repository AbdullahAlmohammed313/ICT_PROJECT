-- PROPOSAL ONLY: review/approve before applying as DB owner or forward migration.
-- Needed for atomic removal of catalog requirement links (not historical requested_documents).
GRANT DELETE ON TABLE public.type_requirements TO masar_app;
-- Rollback: REVOKE DELETE ON TABLE public.type_requirements FROM masar_app;
