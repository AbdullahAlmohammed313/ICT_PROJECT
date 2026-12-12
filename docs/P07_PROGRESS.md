# P07 — checkpoint 1: operational settings (draft.11)
## Implemented in source
- Added GET /settings and PATCH /settings/:key under settings.manage.
- Strict allowlist only: daily_limit.per_owner (1..1,000,000), daily_limit.per_submitter (1..1,000,000), access_token.tracking_ttl_days (1..3650), access_token.upload_ttl_days (1..30). No arbitrary keys or secrets.
- Values are validated with Zod per key, saved atomically with a per-key advisory lock, and before/after values are appended to audit_logs.
- Dashboard Settings page now reads live settings and provides inline number controls, configured/unconfigured states, range help, Arabic errors and toasts.
- Initial transaction receipt creation and QR reissue now fail closed if tracking_ttl_days is missing or invalid; neither path creates non-expiring tracking tokens. Upload-link issuance already required upload_ttl_days.
- OpenAPI 1.0.0-draft.11: 103 operations; generated frontend types and backend contract hash synchronized. No schema/migration changes; settings and audit_logs tables already exist.
## Deliberately not exposed yet
- General branding/receipt, QR appearance, security, retention, storage, communications and document policy settings have no implemented runtime keys/consumers. The UI states only supported keys are editable; do not create inert settings.
## Remaining P07
- Dashboard KPI summary, latest tasks and both time clocks implemented in checkpoint 4; report endpoints and unified no-chart tables (incoming, completed, overdue, employee, department, citizens/daily counts, transaction types, time analysis, external movements, missing documents).
- Notifications API, event-triggered creation, unread popover/list/read navigation (implemented in checkpoint 2; manual acceptance pending).
- Audit-log read API and detail Sheet with sensitive-value redaction.
## Verification policy
- No tests/builds/DB/migrations were run; owner performs hands-on acceptance. Static syntax/import/contract/Git checks only. Settings require initial admin configuration before transactions/QR/completion links can be exercised.

# P07 — checkpoint 2: staff notifications (draft.12)
- Added own-only GET /notifications, GET /notifications/unread-count, POST /notifications/:id/read and POST /notifications/read-all. List payload is allowlisted to trackingNo; no citizen name, phone, national ID, message body or token is exposed. Read actions are idempotent and only update rows owned by the authenticated user.
- Notification writes are atomic with the originating transaction: initial assignment/department queue, later assignment, transfer, reopen, and citizen upload when mandatory documents are ready for staff review. Unique dedupe key is type:eventId:recipient. No notification is sent for an employee's own staff upload.
- Dashboard has a Base UI-backed shared Popover component, bell/unread badge in the topbar, five-item quick view, mark-all-read and full paginated list with unread filter and transaction navigation. The badge/popover/list refresh every 30 seconds only while the app is foregrounded; no service worker or browser push is used.
- Notification records are staff-only. WhatsApp/email/SMS outbound notifications and delivery receipts are not part of this in-app notification slice.
- OpenAPI 1.0.0-draft.12: 107 operations, generated frontend types synchronized; no database schema/migration changes.
- No tests/builds/live DB/migrations were run. Static syntax/import/contract/Git checks only; manual acceptance remains with owner.

## P07.2 — notification transport and final source review
- Decision: in-app notifications only, no Firebase/FCM, external provider, push subscription, service worker notification or WebSocket. PostgreSQL is the source of truth; NestJS creates rows with the originating command. TanStack Query polls the unread count every 30 seconds while the dashboard is visible; refreshes on focus/reconnect. The quick list is fetched/polled only when open; full list refreshes while visible. No polling in background tabs. Not a guarantee of instantaneous delivery or delivery when the browser/WebView is closed.
- All four notification routes now combine recipient ownership with the current history-aware transaction.view scope (non-transaction notifications remain caller-only). Read-all updates only visible rows, read-one is idempotent, time is clamped to creation time. Dedupe targets the unique key explicitly. Unknown future type strings render a safe generic Arabic label. Corrected OpenAPI path parameters and synchronized fixtures/generated types.
- Initial registration now requires a configured finite tracking TTL just like reissue; existing indefinite tokens need replacement. No automatic change to existing data.
- Existing triggers: initial assignment/department queue, assignment, redirect/transfer/return to internal department, reopen, citizen upload when mandatory documents are ready. No scheduled overdue reminders, no automatic outbound messaging, no separate notification for self-recorded external return. No Firebase dependency or configuration added. Final runtime acceptance and authorization verification remain with the owner.

# P07 — checkpoint 3: audit log reader (draft.13)
- Added audit.view-protected GET /audit-logs and GET /audit-logs/:id with server pagination, actor/action/entity/date/search filters and detail view.
- Detail before/after JSON is recursively redacted for password/passphrase, tokens and token-bearing URLs, sessions, credentials, authorization/cookies, national ID, phone/WhatsApp, email, contactValue, API/private keys, storage keys, hashes and file buffers/content. IP and user-agent remain visible to audit.view users.
- Dashboard audit page now has server-paginated search and a detail Sheet for actor/action/entity/IP/time and redacted before/after/user-agent.
- Read-only API; no audit update/delete endpoints. Existing append-only DB trigger and audit.view RBAC grant are reused. No schema/migration changes.
- OpenAPI 1.0.0-draft.13: 109 operations; generated types synchronized. Dashboard KPI/report APIs remain the next P07 slice.
- No tests/builds/live DB/migrations were run; static syntax/import/contract/Git checks only. Owner performs manual acceptance.

# P07 — dashboard initial implementation (draft.14; superseded by checkpoint 4)
- Added GET /dashboard/summary with date-only from/to filters (inclusive Asia/Damascus dates, default last 30 days including today, maximum 366 days, no future dates). The query and all summary reads run in one read-only repeatable-read transaction.
- Enforced dashboard.view at the route and used its live RBAC scope in every aggregate and row query. OWN, DEPARTMENT and DIRECTORATE use the existing history-aware transaction scope; no client-side-only hiding. The response excludes citizen identity, phone, national ID, free-text transaction subject and private document fields.
- Initial draft14 indicators included an elapsed-only overdue count and one elapsed average. Its department grouping used the current/closing department. These calculations were reviewed against computeDurations() and ERD v0.2 and superseded by checkpoint 4 below.
- Dashboard frontend replaces the title placeholder with Arabic RTL KPI cards, date filters, no-chart count tables, latest transactions and my tasks. Data refreshes every 60 seconds in the foreground; transaction links are rendered only for users with transaction.view. The dashboard never returns citizen names or subject text.
- OpenAPI draft.14: 110 operations, synthetic dashboard fixture, frontend generated types synchronized. No new database table, migration, Firebase, chart library or mock data.
- Verification: backend Nest build passed; backend oxlint completed with 0 errors (18 existing warnings). Dashboard TypeScript typecheck and production Vite build passed; targeted ESLint on the dashboard feature and directly related pages passed. Full dashboard ESLint still reports existing violations in other screens/shared components; Vite reported the existing unresolved Cairo font path and bundle-size warning. No live DB, DB integration tests, E2E, deployment or manual browser acceptance was run.

# P07 — checkpoint 4: dashboard KPI semantics correction (draft.15)
- Corrected the dashboard against computeDurations() and the current ERD: active elapsed time subtracts prior closed intervals; administrative time additionally excludes WAITING_CITIZEN and AT_EXTERNAL intervals.
- Dashboard returns both overdue counts (administrative and total elapsed) and both average completion durations. The primary overdue count uses the recommended administrative clock, while the UI shows active elapsed as a comparison. The official D1 indicator still awaits formal owner approval; the UI states this explicitly instead of claiming the clock is approved.
- Department distribution now counts distinct transactions whose department visit arrived during the selected period, rather than grouping by current/closing department.
- Frontend dashboard displays both clocks and the correct department-visit description; no charts added.
- OpenAPI 1.0.0-draft.15: 110 operations; generated frontend types synchronized. No schema/migration changes.
- Verification after this correction: Nest build passed; backend oxlint completed with 0 errors (17 warnings). Dashboard TypeScript typecheck and production build passed; targeted ESLint on dashboard, audit and notification pages passed; contract:check passed for draft.15. Full dashboard ESLint remains blocked by existing violations in other screens/shared components. Vite still warns about the unresolved Cairo font path and the large bundle. No live DB, DB integration/E2E tests, deployment or manual browser acceptance was run.
