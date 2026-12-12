# P04 — checkpoint 1: citizens + shared pagination

- V2.2 requires shared official Base Nova shadcn Pagination, server paging, TanStack Table, and local phase commits after inventory. See P04_REQUIREMENTS_UPDATE.md.
- BE-04 / FE-05: real citizen list/search/create/read/update, normalized Arabic names/digits and Syrian phone, server pagination and stable order, masked sensitive fields, database uniqueness and Arabic errors, audit without raw PII. Citizen detail UI and Sheet with RHF/Zod, shared Toast, DataTable/TablePagination.
- Citizen management is conservatively limited to citizen.manage ALL (current seeded admin/window clerk), private reads and writes additionally require citizen.view_full ALL. Non-ALL custom roles denied until scoped citizen rules approved; never broaden access to personal data by inference.
- Remaining FE-05/BE-04: citizen transaction history and counts must be scoped and connected to transaction lifecycle; no invented metrics. FE-06/BE-05: remaining employee, organization, role management and password reset. FE-07/BE-06: transaction/document catalog and requirements. P04 remains open.
- Existing legacy transaction runtime stays disabled by default and will be removed with P05 actual transaction integration.
- No database migrations, seeds, tests, builds, browser review or pushes executed. Checkpoint records code changes only. Owner tests functionality.
