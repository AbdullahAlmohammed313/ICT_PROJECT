# P07 — checkpoint 1: operational settings (draft.11)
## Implemented in source
- Added GET /settings and PATCH /settings/:key under settings.manage.
- Strict allowlist only: daily_limit.per_owner (1..1,000,000), daily_limit.per_submitter (1..1,000,000), access_token.tracking_ttl_days (1..3650), access_token.upload_ttl_days (1..30). No arbitrary keys or secrets.
- Values are validated with Zod per key, saved atomically with a per-key advisory lock, and before/after values are appended to audit_logs.
- Dashboard Settings page now reads live settings and provides inline number controls, configured/unconfigured states, range help, Arabic errors and toasts.
- Tracking QR issuance now fails closed if tracking_ttl_days is missing or invalid; it no longer creates non-expiring tracking tokens. Upload-link issuance already required upload_ttl_days.
- OpenAPI 1.0.0-draft.11: 103 operations; generated frontend types and backend contract hash synchronized. No schema/migration changes; settings and audit_logs tables already exist.
## Deliberately not exposed yet
- General branding/receipt, QR appearance, security, retention, storage, communications and document policy settings have no implemented runtime keys/consumers. The UI states only supported keys are editable; do not create inert settings.
## Remaining P07
- Dashboard KPI summary and latest tasks.
- Report endpoints and unified no-chart tables (incoming, completed, overdue, employee, department, citizens/daily counts, transaction types, time analysis, external movements, missing documents).
- Notifications API, event-triggered creation, unread popover/list/read navigation.
- Audit-log read API and detail Sheet with sensitive-value redaction.
## Verification policy
- No tests/builds/DB/migrations were run; owner performs hands-on acceptance. Static syntax/import/contract/Git checks only. Settings require initial admin configuration before transactions/QR/completion links can be exercised.
