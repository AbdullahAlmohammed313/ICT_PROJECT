# MASAR API contract — 1.0.0-draft.19

Canonical source: openapi.v1.json. SHA-256: fa69fd75ae33920234f2bfbd150babefa27d6b7361b24d83d4b4bd36aa46de70
Baseline backend commit: 11686903123c4fb99814f92f69ea8fbe557d714b
Health, auth facade, account status and citizen CRUD operations implemented in source; no runtime verification. Other operations remain proposed, not deployed. P04/P05 freeze resource permissions and command policy before implementation. Do not build from raw DB rows. Use server-generated UUIDs, UTC timestamps, decimal string event/assignment IDs, one-based pagination, 404 for out-of-scope records, 409 for stale expectedLastEventAt. No sensitive fields in general lists. No charts. No fixture data in production. The RBAC matrix is extracted from actual seed SQL, not hardcoded authorization; P03 reads database grants. ERD v0.2 and SQL invariants take precedence: ten statuses, five system roles, department head/directorate manager reopen grants differ from older brief (owner policy decision pending); do not change seeds here. Fixtures are synthetic DTO examples only; insert through guarded test seed in P04/P05 with real business invariants, never directly into production DB.

P02 Arabic response policy: { data, message }; lists { data, message, pagination }; 204 has no body. Errors { statusCode, code, message, requestId, fieldErrors? }. 422 for DTO validation, 400 malformed requests. Message is Arabic and safe, code stable; no raw exception/SQL, tokens or submitted values. Domain codes are explicit. P03 freezes rolling session behavior, not a separate JWT by default.

P04 checkpoint: directorate, department, transaction/document type CRUD in source; all administrative calls require ALL scope. Proposed limits 3650 target days, 100 MiB, PDF/JPEG/PNG pending policy review. Requirement replacement implemented with explicit 503 on removal without narrow DELETE privilege; owner approval needed for grant.

Staff list/create/update/reset password endpoints added. Password reset is administrator-assisted; self-service password change remains P07.

Role and permission catalogue in source; conservative ADMIN-only role mutation with grant subset, immutable ADMIN recovery role and session revocation.

Citizen transaction history uses scoped query/count, no fake metrics.

P05 draft.6: registration, list/inbox/mine/detail, minimal option lists. Explicit daily limit setting required. Receipt token returned once; never persisted by frontend.

Draft.7: transaction commands, available actions, assignee options, movement history, assignment and time summary. No runtime verification.

Receipt reissue/revoke, exact event type filter and paginated visits added.

Draft.8: public tracking and external movement. Finite tracking-token expiry required; no raw token in URLs of API calls. No runtime verification.

Draft.9: document request, scoped upload link, public/staff multipart upload, review, paginated upload history and authenticated binary download.

Draft.10: scoped manual communications list/actions/log API, channel/outcome validation and private contact snapshots. No WhatsApp provider send/delivery integration.

Draft.11: allowlisted settings list/update and finite tracking TTL requirement.

Draft.12: own-only notifications list/count/read/read-all and event-triggered assignment/document notifications.

Draft.13: audit list/detail API with recursive redaction and audit.view scope.

Draft.15: dashboard administrative/elapsed KPI metrics and department visit counts.
