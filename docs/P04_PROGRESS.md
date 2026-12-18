# P04 — checkpoint 1: citizens + shared pagination

- V2.2 requires shared official Base Nova shadcn Pagination, server paging, TanStack Table, and local phase commits after inventory. See P04_REQUIREMENTS_UPDATE.md.
- BE-04 / FE-05: real citizen list/search/create/read/update, normalized Arabic names/digits and Syrian phone, server pagination and stable order, masked sensitive fields, database uniqueness and Arabic errors, audit without raw PII. Citizen detail UI and Sheet with RHF/Zod, shared Toast, DataTable/TablePagination.
- Citizen management is conservatively limited to citizen.manage ALL (current seeded admin/window clerk), private reads and writes additionally require citizen.view_full ALL. Non-ALL custom roles denied until scoped citizen rules approved; never broaden access to personal data by inference.
- Remaining FE-05/BE-04: citizen transaction history and counts must be scoped and connected to transaction lifecycle; no invented metrics. FE-06/BE-05: remaining employee, organization, role management and password reset. FE-07/BE-06: transaction/document catalog and requirements. P04 remains open.
- Existing legacy transaction runtime stays disabled by default and will be removed with P05 actual transaction integration.
- No database migrations, seeds, tests, builds, browser review or pushes executed. Checkpoint records code changes only. Owner tests functionality.

# P04 — checkpoint 2: master data (V2.2)
- BE-04/FE-05: citizen CRUD/search, normalized names/phones, real scoped citizen transaction history and count; no fabricated stats. History detail links and daily override remain in P05.
- BE-05/FE-06: real users, directorates, departments, role/grant catalogues, CRUD without historical deletion; organization hierarchy and paginated linked staff/department lists; role/placement change, disable/reactivate/reset password, session revocation, immutable ADMIN recovery role, transactional audit and active responsibilities/last-admin guards. Role mutation limited to active ADMIN with role.manage ALL. Management reads/writes require ALL scope; delegated custom managers without related lookup grants are intentionally not broadened.
- BE-06/FE-07: transaction/document types, SLA, initial destination, active status, MIME/size settings, document requirements list and replacement. Removal requires narrow DELETE grant on type_requirements. See P04_DB_GRANT_PROPOSAL.sql in backend; not applied. Add/update works at code level; removal without grant returns Arabic 503 atomically. Proposed limits: 3650 days, 100 MiB, PDF/JPEG/PNG; pending owner policy.
- Frontend: feature-specific typed API and view config, shared admin list/editor/linked records (RHF/Zod, shadcn Sheet/DataTable/Pagination, Arabic toast and inline errors). No runtime mock imports in new administration pages. Lookup options use real paginated APIs, bounded to 100 pages; high-volume searchable selector remains a refinement. Full transaction link/history detail and transaction-specific lookup cutover in P05.
- Contract draft.5, 61 operations, 41 marked implemented in source, including health/auth/master-data; not proof of runtime functionality. Remaining transaction operations and mock removal P05. No schema/migration changes or DB grant executed.
- P04 stays open for requirement removal privilege approval, outstanding transaction-linked functionality and owner functional verification. No automated tests, build or migration execution. Static source inventory and local commits only.

## Grant follow-up
Forward migration 0007_type_requirements_grant prepared, registered and limited to catalog links. Not executed; owner must apply with migration role. Previous migrations unchanged. Runtime approval/verification remains pending.
