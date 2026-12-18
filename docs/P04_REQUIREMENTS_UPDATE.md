# MASAR — V2.2 execution addendum (2026-12-12)

- Mandatory for every paginated table (P04/P05/P07 and later): official shadcn/ui Base Nova Pagination in packages/ui, reused via TablePagination. Server-side one-based page/pageSize/total/totalPages; filter or page-size change resets page to 1; stable order; empty, pending, first/last-page and out-of-range handling. RTL labels/arrows, semantic nav, no dummy hrefs, no local pagination of already paginated results.
- Keep shadcn + TanStack Table; no duplicated pagination per feature. Existing TransactionsPagination is a compatibility wrapper until P05.
- Phase gate: inventory all tasks and record gaps, review Git diff/staged paths, local commit both repositories before next phase. User authorizes local phase commits; no push, merge, migration execution, or runtime tests by assistant. Owner does functional tests. Incomplete phase stays open; a checkpoint commit is not proof of completion.
- This addendum overrides earlier workflow wording that required separate authorization for local commits. No fixed day schedule.
