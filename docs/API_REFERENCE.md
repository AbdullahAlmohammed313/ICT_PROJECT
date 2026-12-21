# API Reference

All 102 operations mounted at inspection time. Canonical machine-readable contract: `docs/contracts/openapi.v1.json` (**1.0.0-draft.26**, 102 operations). `node scripts/audit-contract-routes.mjs` reported no mismatch in path, method, access policy, permission code or success status.

## Conventions

- **No global prefix.** Paths are served from `/`.
- **Auth column:** `public`; `session` (`@SessionOnly`); or a permission code (`@RequirePermission`). See [AUTHENTICATION_AND_AUTHORIZATION.md](AUTHENTICATION_AND_AUTHORIZATION.md).
- Staff requests: cookie `masar.session_token`; unsafe methods need a trusted `Origin`; optional `X-Masar-Session-User: <uuid>`.
- **Success envelope:** `{ data, message }`. Lists: `{ data: [], message, pagination: { page, pageSize, total, totalPages } }`. `204` has no body.
- **Error envelope:** `{ statusCode, code, message, requestId, fieldErrors? }`. Header `X-Request-Id`.
- **Paging query (`PageQueryDto`):** `page` 1..1,000,000 (default 1), `pageSize` 1..100 (default 20), `search` ≤ 100 chars.
- **Path ids:** `ParseUUIDPipe` (400 if malformed), except `/roles/:code`, `/settings/:key`, `/audit-logs/:id` (integer).
- **Unknown body/query fields → 422** (`forbidNonWhitelisted`).
- **Version token:** every transaction command body has `expectedLastEventAt` (strict ISO-8601 with `Z` or `±hh:mm`). It must equal `transactions.last_event_at`, else `409 STALE_TRANSACTION`.
- Out-of-scope or nonexistent records → `404`.
- Most transaction commands return the **transaction detail** object (see §6.1).

Common error codes: `UNAUTHENTICATED`/`SESSION_EXPIRED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `VALIDATION_ERROR` 422, `DUPLICATE_RECORD` / `RELATED_RECORD_CONFLICT` 409, `TOO_MANY_REQUESTS` 429. Domain codes are listed per endpoint; full catalog in `src/common/errors/error-catalog.ts`.

---

## 1. Health — `HealthController`

| Method | Path | Auth | Response | Notes |
|---|---|---|---|---|
| GET | `/health/live` | public | `{status:'ok'}` | no DB |
| GET | `/health/ready` | public | `{status:'ok'}` / 503 | `SELECT 1` |

## 2. Auth — `StaffAuthController` (`Cache-Control: no-store`)

| Method | Path | Auth | Body | Response | Errors |
|---|---|---|---|---|---|
| POST | `/auth/login` | public (+trusted Origin) | `{username: 3–30 [A-Za-z0-9_.-], password: 1–128}` | 200 `StaffSession` + Set-Cookie | `INVALID_CREDENTIALS` 401, 429, 503 |
| GET | `/auth/me` | session | — | `StaffSession` | 401 |
| POST | `/auth/refresh` | session | — | `StaffSession` (renewed cookie) | 401 |
| GET | `/auth/profile` | session | — | `{id,name,username,roleName,departmentName,directorateName}` | |
| POST | `/auth/change-password` | session | `{currentPassword 1–128, newPassword 12–128}` | `{reauthenticationRequired:true}`, cookie cleared | `CURRENT_PASSWORD_INVALID` 422, `PASSWORD_UNCHANGED` 422, `SESSION_EXPIRED`, 429 |
| POST | `/auth/logout` | session | — | 204 | 503 |

`StaffSession = { id, name, username, roleCode, departmentId|null, directorateId|null, permissions:[{code,scope}], expiresAt, absoluteExpiresAt }`.

## 3. Users and account status — `UsersController`, `AccountStatusController` (class: `user.manage`; service: ALL)

| Method | Path | Body / Query | Response | Rules / errors |
|---|---|---|---|---|
| GET | `/users` | page query + `departmentId?`, `directorateId?` (directorate also matches users in its departments) | page of `{id,name,username,roleCode,departmentId,directorateId,banned}` | order name, id |
| GET | `/users/:id` | — | user | |
| POST | `/users` → 201 | `{name 1–200, username [a-z0-9_.-]{3,30} (lower-cased), roleCode, departmentId|null, directorateId|null, password 12–128}` | user | role active (`INACTIVE_DESTINATION`), placement vs anchor and WINDOW_CLERK in single window (`INVALID_PLACEMENT`), actor must hold role's grants, ADMIN only by ADMIN; `DUPLICATE_RECORD` |
| PATCH | `/users/:id` | `{name?, roleCode?, departmentId?, directorateId?}` | user | role/placement change: not self, `USER_HAS_RESPONSIBILITIES`, `LAST_ADMIN`; revokes sessions, notifies `admin.placement_changed` |
| POST | `/users/:id/reset-password` → 200 | `{password 12–128}` | user | not self; revokes sessions; notifies `security.password_reset` |
| POST | `/users/:id/disable` → 200 | `{reason 1–500}` | user (+banned) | `CANNOT_DISABLE_SELF`, `REASON_REQUIRED`, `USER_HAS_RESPONSIBILITIES`, `LAST_ADMIN`, `USER_STATE_CONFLICT`; revokes sessions |
| POST | `/users/:id/reactivate` → 200 | — | user | placement must still be valid (`INVALID_PLACEMENT`) |

## 4. Roles and permissions — `RbacController`

| Method | Path | Auth | Body | Response | Rules |
|---|---|---|---|---|---|
| GET | `/roles` | session (+ live `role.manage` or `user.manage` ALL) | page query | page of `{code,nameAr,description,anchor,isActive,isSystem,permissions[]}` | |
| GET | `/roles/:code` | role.manage (ALL) | — | role | |
| POST | `/roles` → 201 | role.manage | `{code ^[A-Z][A-Z0-9_]{0,63}$, nameAr 1–200, description|null, anchor, isActive, permissions:[{code,scope}] ≤100}` | role | only actor with role `ADMIN`; `INVALID_GRANTS` |
| PATCH | `/roles/:code` | role.manage | partial of the above (no `code`) | role | `PROTECTED_ROLE` (ADMIN, system role name/anchor/active), `ACTIVE_DEPENDENCIES`, `USER_HAS_RESPONSIBILITIES`, `LAST_ADMIN`; member sessions revoked; members notified `admin.permissions_changed` |
| GET | `/permissions` | role.manage (ALL) | page query | page of `{code,nameAr,category,description}` | |

## 5. Organization and catalog (class permission + ALL in service)

All `PATCH` bodies are partial versions of the create body. List endpoints accept `search`.

| Method | Path | Permission | Create body | Key rules / errors |
|---|---|---|---|---|
| GET/POST | `/directorates` | org.manage | `{name 1–200, isActive}` | deactivate blocked by active departments or unbanned directorate users (`ACTIVE_DEPENDENCIES`) |
| GET/PATCH | `/directorates/:id` | org.manage | | |
| GET/POST | `/departments` (`directorateId?` filter) | org.manage | `{name, directorateId, headUserId|null, isSingleWindow, isActive}` | parent active (`INACTIVE_DESTINATION`); head can only be set on update (`INVALID_DEPARTMENT_HEAD` on create); head must be an eligible recipient; clearing head blocked by unassigned TRANSFERRED queue; moving directorate blocked by history/members; deactivate / move / toggle single window blocked by members, active types, open visits, a head, or being the single window |
| GET/PATCH | `/departments/:id` | org.manage | | |
| GET/POST | `/transaction-types` | type.manage | `{name, description|null, targetDays 1–3650, initialDepartmentId, isActive}` | active type needs an active destination |
| GET/PATCH | `/transaction-types/:id` | type.manage | | |
| GET | `/transaction-types/:id/requirements` | type.manage | — | `[{documentTypeId,isMandatory,notes,sortOrder}]` (no envelope pagination) |
| PUT | `/transaction-types/:id/requirements` | type.manage | **JSON array** `[{documentTypeId, isMandatory, notes|null ≤1000, sortOrder 0–32767}]` ≤ 100, unique | `INVALID_REQUIREMENTS`, inactive/missing doc type → `INACTIVE_DESTINATION`, removal without DB grant → `REQUIREMENT_DELETE_UNAVAILABLE` 503 |
| GET/POST | `/document-types` | type.manage | `{name, description|null, allowedMimeTypes ⊂ {pdf,jpeg,png} 1–3 unique, maxSizeBytes 1–104857600, isActive}` | deactivate blocked if required by an active type |
| GET/PATCH | `/document-types/:id` | type.manage | | |
| GET/POST | `/external-entities` | external_entity.manage | `{name 1–200, kind|null ≤200, contactInfo|null ≤1000, isActive}` | deactivate blocked by open transfers |
| GET | `/external-entities/options` | transaction.send_external | page query | active `{id,name}` only |
| GET/PATCH | `/external-entities/:id` | external_entity.manage | | |

## 6. Citizens — `CitizensController` (class `citizen.manage`, service requires ALL)

| Method | Path | Body / Query | Response | Notes |
|---|---|---|---|---|
| GET | `/citizens` | page query; search = normalized name substring, or exact national ID/phone/WhatsApp if private access | page of citizen | private fields `null` unless `citizen.view_full` ALL |
| GET | `/citizens/:id` | — | citizen | |
| POST | `/citizens` → 201 | `{fullName 1–200, nationalId 11 digits (Arabic digits normalized), phone 09XXXXXXXX (+963/00963 normalized), whatsappPhone?|null}` | citizen | needs `citizen.view_full` ALL too; `DUPLICATE_NATIONAL_ID` 409 |
| PATCH | `/citizens/:id` | partial | citizen | same; empty patch returns current |
| GET | `/citizens/:id/transactions` | page query (search tracking no / subject) | page of transaction summary | route: `transaction.view`; service: `citizen.manage` ALL + read scope |

Citizen: `{id, fullName, nationalId|null, phone|null, whatsappPhone|null, createdAt, updatedAt}`.

## 7. Transactions — `TransactionsController`

### 7.1 Shapes

**Summary:** `{id, trackingNo, citizen:{id,fullName}, type:{id,name}, subject, status, currentDepartment:{id,name}|null, currentUser:{id,name}|null, createdAt, closedAt, targetDays, lastEventAt}`.
**Detail:** summary + `{description, submitterCitizenId, reopenCount, closeReason}`.

### 7.2 Reads

| Method | Path | Auth | Query | Response |
|---|---|---|---|---|
| GET | `/transactions` | transaction.view | page query + `status?`, `typeId?`, `departmentId?` (current), `userId?` (current), `createdFrom?`/`createdTo?` (ISO with offset; from < to), `overdueClock?=admin` (my held/queued, open, admin clock > target), `sort` ∈ `createdAt,-createdAt (default),trackingNo,-trackingNo` | page of summary, read-scoped |
| GET | `/transactions/inbox` | transaction.view | same | TRANSFERRED and (held by me, or unassigned in a department I head) |
| GET | `/transactions/mine` | transaction.view | same | `current_user_id` = me |
| GET | `/transactions/:id` | transaction.view | — | detail |
| GET | `/transactions/:id/actions` | transaction.view | — | array of allowed action names (see BUSINESS_LOGIC §3) |
| GET | `/transactions/:id/assignee-options` | transaction.view | `departmentId` (req), `action?` ∈ assign/redirect/finish-and-transfer | ≤ 100 eligible `{id,name,departmentId}` (no pagination) |
| GET | `/transactions/:id/events` | transaction.view | page query + `eventType?` | page of `{id (string), type, fromStatus, toStatus, occurredAt, note, fromDepartmentId, toDepartmentId, actorType, actorName, fromDepartmentName, toDepartmentName, fromUserName, toUserName}`, newest first |
| GET | `/transactions/:id/assignments` | transaction.view | page query | page of `{id (string), userId, userName, departmentName, assignedAt, receivedAt, endedAt, receiptWaitSeconds, responsibilitySeconds}` |
| GET | `/transactions/:id/visits` | transaction.view | page query | page of `{departmentId, departmentName, visitNo, arrivedAt, leftAt, departmentSeconds, assignmentWaitSeconds, receiptWaitSeconds, responsibilitySeconds}` |
| GET | `/transactions/:id/time-summary` | transaction.view | — | `{asOf, …computeDurations(), reviewSeconds}` |
| GET | `/transactions/options/types` | session (+ create/view/report) | page query | `{id,name,initialDepartmentId,targetDays,isActive}` incl. inactive |
| GET | `/transactions/options/departments` | session (+ create/view/report) | page query | `{id,name,isActive}` (active = dept and directorate) |
| GET | `/transactions/options/assignees` | transaction.create (ALL) | `departmentId` (req) + page query | eligible initial assignees for a department that is the initial department of an active type |
| GET | `/transactions/options/current-users` | transaction.view | page query | distinct current holders in my read scope |

### 7.3 Registration

`POST /transactions` → 201, `transaction.create` (ALL), `Cache-Control: no-store`.
Body: `{citizenId, submitterCitizenId?|null, typeId, subject 1–300, description?|null ≤5000, initialAssigneeId?|null, limitOverrideReason?|null 1–500}`.
Response: `{transaction: detail, receipt: {trackingToken (43-char base64url, shown once), expiresAt}}`.
Errors: `REGISTRATION_WINDOW_REQUIRED`, `INVALID_SUBMITTER`, 404 citizen, `INACTIVE_DESTINATION`, `INVALID_DEPARTMENT_HEAD`, `DAILY_POLICY_REQUIRED` 503, `TRACKING_POLICY_REQUIRED` 503, `DAILY_COUNTER_INCONSISTENT` 409, `DAILY_LIMIT_REACHED` 409, `OVERRIDE_NOT_REQUIRED` 422, 403 (override without `daily_limit.override` ALL, or no `access_token.issue` ALL). Flow in [BUSINESS_LOGIC.md §2](BUSINESS_LOGIC.md).

### 7.4 Lifecycle commands (all `POST`, 200, return detail)

| Path | Permission | Body DTO |
|---|---|---|
| `/transactions/:id/receive` | transaction.receive | `CommandDto {expectedLastEventAt, note?|null ≤2000}` |
| `/transactions/:id/assign` | transaction.assign | `AssignCommandDto` = Command + `userId` |
| `/transactions/:id/redirect` | transaction.redirect | `RedirectCommandDto {expectedLastEventAt, departmentId, userId?|null, note 1–2000 (required)}` |
| `/transactions/:id/finish-and-transfer` | transaction.transfer | `TransferCommandDto` = Command + `departmentId`, `userId?|null` |
| `/transactions/:id/return` | transaction.transfer | `CommandDto` (destination = single window) |
| `/transactions/:id/wait-citizen` | transaction.change_status | `ReasonCommandDto {expectedLastEventAt, reason 1–2000}` |
| `/transactions/:id/resume` | transaction.change_status | `CommandDto` |
| `/transactions/:id/close` | transaction.complete | `CommandDto` |
| `/transactions/:id/reject` | transaction.reject | `ReasonCommandDto` |
| `/transactions/:id/cancel` | transaction.cancel | `ReasonCommandDto` |
| `/transactions/:id/reopen` | transaction.reopen | `ReopenCommandDto` = Reason + `departmentId?|null` |
| `/transactions/:id/notes` | transaction.add_note | `NoteCommandDto {expectedLastEventAt, note 1–2000}` |

Errors: 404 (out of read scope), 403 (scope), `INVALID_TRANSITION` 409, `STALE_TRANSACTION` 409, `OPEN_DOCUMENT_REQUEST` 409, `INACTIVE_DESTINATION`, `INVALID_DEPARTMENT_HEAD`, `REASON_REQUIRED`, `REOPEN_ORIGINAL_DEPARTMENT` 409.

### 7.5 Receipt / tracking token

| Method | Path | Permission | Body | Response | Errors |
|---|---|---|---|---|---|
| POST | `/transactions/:id/receipt/reissue` | access_token.issue (ALL) | `CommandDto` | `{transaction, receipt:{trackingToken, expiresAt}}` (no-store) | `TRACKING_POLICY_REQUIRED`, `STALE_TRANSACTION` |
| POST | `/transactions/:id/tracking/revoke` | access_token.issue (ALL) | `ReasonCommandDto` | detail | `NO_ACTIVE_TRACKING_TOKEN` 409 |

## 8. External transfers — `ExternalController`

| Method | Path | Permission | Body / Query | Response |
|---|---|---|---|---|
| GET | `/external-transfers` | transaction.view | page query (tracking no / entity name) | page of `{id, transactionId, trackingNo, externalEntityId, entityName, reason, referenceNo, location, internalOwnerName, sentAt, returnedAt, returnNote}` |
| GET | `/external-transfers/:id` | transaction.view | — | transfer |
| GET | `/transactions/:id/external-transfers` | transaction.view | page query | page |
| GET | `/transactions/:id/external-actions` | transaction.view | — | `{send:boolean, return:boolean}` |
| POST | `/transactions/:id/send-external` | transaction.send_external | `{expectedLastEventAt, externalEntityId, reason 1–2000, referenceNo?|null ≤200, location?|null ≤500}` | detail |
| POST | `/transactions/:id/return-external` | transaction.send_external | `{expectedLastEventAt, note?|null ≤2000}` | detail |

Send: holder only, status IN_PROGRESS, no open document request, active entity. Return: holder = `internal_owner_id`, status AT_EXTERNAL.

## 9. Communications — `CommunicationsController`

| Method | Path | Permission | Body / Query | Response |
|---|---|---|---|---|
| GET | `/transactions/:id/communications` | transaction.view | page query | page of `{id, channel, outcome, contactValue (null unless communication.log in current scope), note, occurredAt, actorName}` |
| GET | `/transactions/:id/communication-actions` | transaction.view | — | `{canLog, contacts:{phone, whatsapp}}` (contacts only if canLog) |
| POST | `/transactions/:id/communications` → 201 | communication.log | `{channel, outcome, note? ≤1000}` | communication row |

Valid outcomes per channel: PHONE {REACHED, NO_ANSWER, WRONG_NUMBER, OTHER}; WHATSAPP {WHATSAPP_OPENED, MESSAGE_SENT, NO_ANSWER, WRONG_NUMBER, OTHER}; SMS {MESSAGE_SENT, WRONG_NUMBER, OTHER}; IN_PERSON {REACHED, NO_ANSWER, OTHER}; OTHER {REACHED, NO_ANSWER, WRONG_NUMBER, MESSAGE_SENT, OTHER}. Errors `INVALID_COMMUNICATION_OUTCOME` 422, `INVALID_TRANSITION` (closed). **No `expectedLastEventAt`** (no optimistic check), but it advances `last_event_at`.

## 10. Document requests — `DocumentRequestController` (partial feature)

| Method | Path | Permission | Body / Query | Response |
|---|---|---|---|---|
| GET | `/document-requests` | transaction.view | page query (tracking no) | page of `{id, transactionId, trackingNo, status, message, requestedAt, dueAt, closedAt}` |
| GET | `/transactions/:id/document-requests` | transaction.view | page query | page |
| GET | `/document-requests/:id` | transaction.view | — | request + `{lastEventAt, transactionStatus, transactionTypeName, items:[{id, documentTypeId, title, mandatory, status, allowedMimeTypes:null, maxSizeBytes:null}], canManage, canReview:false, canDownload:false}` |
| POST | `/document-requests/:id/cancel` | document.request | `{expectedLastEventAt, reason 1–2000}` | `{id, uploadLink:null}` |

Cancel: current holder with `document.request` current scope, transaction WAITING_CITIZEN or DOCUMENTS_REVIEW, request open → request CANCELLED, UPLOAD tokens revoked, transaction → IN_PROGRESS. **No endpoint creates requests, uploads files or reviews uploads.**

## 11. Public — `PublicTrackingController`

| Method | Path | Auth | Body | Response |
|---|---|---|---|---|
| POST | `/public/tracking` | public | `{token: ^[A-Za-z0-9_-]{43}$}` | `{trackingNo, typeName, status, currentDepartmentName, createdAt, lastEventAt, closedAt, history:[{type,status,occurredAt,departmentName}], historyTruncated, missingDocuments:[{title,mandatory,status}], missingTruncated}` |

Errors: `TRACKING_LINK_INVALID` 404, 429. Headers: `no-store, private`, `Referrer-Policy: no-referrer`.

## 12. Notifications — `NotificationsController` (class `session`)

| Method | Path | Query | Response |
|---|---|---|---|
| GET | `/notifications/stream` | — | `text/event-stream`: `event: ready`, then `event: update` with `data: {}` when this user has news; closes after 20 s |
| GET | `/notifications` | `page`, `pageSize`, `unreadOnly` (`true`/`false`) | page of `{id, type, transactionId, eventId, payload:{trackingNo}, createdAt, readAt}` |
| GET | `/notifications/unread-count` | — | `{unreadCount}` |
| POST | `/notifications/read-all` | — | `{updatedCount}` |
| POST | `/notifications/:id/read` | — | `{id, readAt}` (idempotent) |

Only the caller's rows; rows tied to a transaction are hidden if the caller lost read scope. Types written: `transaction.assigned`, `.awaiting_assignment`, `.received`, `.transferred`, `.returned`, `.reopened`, `.note_added`, `.completed`, `.rejected`, `.cancelled`, `.external_sent`, `.external_returned`, `.deadline_warning`, `.overdue`, `.receipt_delayed`, `admin.placement_changed`, `admin.permissions_changed`, `security.password_reset`.

## 13. Settings — `SettingsController` (`settings.manage`, ALL)

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/settings` | — | `{settings:[{key,label,description,min,max,unit,value|null,configured,updatedAt,updatedByName}]}` |
| PATCH | `/settings/:key` | `{value: int 1–1,000,000}` (then per-key range) | the setting |

Keys: `daily_limit.per_owner`, `daily_limit.per_submitter`, `access_token.tracking_ttl_days` (1–3650). Errors `SETTING_NOT_FOUND` 404, `SETTING_VALUE_INVALID` 422.

## 14. Audit — `AuditController` (`audit.view`, ALL)

| Method | Path | Query | Response |
|---|---|---|---|
| GET | `/audit-logs` | `page`, `pageSize`, `actorId?`, `action?`, `entityType?`, `search?` (ILIKE on action/entity/actor name), `from?`, `to?` | page of `{id, actorId, actorName, action, entityType, entityId (redacted if token-like), ipAddress, userAgent, createdAt}` |
| GET | `/audit-logs/:id` | — | row + redacted `before`/`after` |

Rows with `actor_id IS NULL` (failed sign-ins) are excluded from both. Error `AUDIT_FILTER_INVALID`.

## 15. Dashboard — `DashboardController` (`dashboard.view`, scope-aware)

`GET /dashboard/summary?from=YYYY-MM-DD&to=YYYY-MM-DD` (default: last 30 days ending today in Damascus; max span 365 days; no future `to`).
Response: `{generatedAt, period:{from,to,timeZone}, metrics:{incomingToday, inProgress, completedToday, overdue (admin clock), overdueByElapsed, openTransactions, incomingInPeriod, averageCompletionSeconds, averageCompletionAdminSeconds}, byType[≤8], byDepartment[≤8], latestTransactions[≤8], myTasks[≤8]}`. Error `REPORT_FILTER_INVALID`.

## 16. Reports — `ReportsController` (`report.view`, scope-aware)

`GET /reports?kind=…` with `from?`, `to?` (as dashboard), `typeId?`, `departmentId?` (historical visit), `page`, `pageSize`, and per-kind extras:

| kind | extras | Row shape (main fields) |
|---|---|---|
| incoming | — | key, label (day), secondary (type), count |
| completed | — | day, count, averageSeconds, averageAdminSeconds |
| overdue | `overdueClock` elapsed/admin, `overdueState` open/completed | transaction, elapsedSeconds, adminSeconds, targetSeconds |
| types | — | type, count |
| employees | `entityId?` | user, count, receivedAssignments, endedAssignments, openAssignments, completed, averageSeconds |
| departments / directorates | `entityId?` | unit, count, completed, averageSeconds |
| employee-detail / department-detail | `entityId` required | assignment/visit rows with elapsedSeconds |
| citizens / daily-citizens | — | citizen (pseudonymized `md5(citizenId:actorId)` without private access), count |
| timing | — | status, count, averageSeconds |
| external | — | entity, count, completed, averageSeconds |
| missing | — | open document request, count of mandatory not accepted |
| movement | `transactionId` or `trackingNo` required | event rows with fromName/toName and seconds to the next event |

Response: page + `totalCount` (sum of counts for additive kinds, else null), `period`, `generatedAt`. Invalid combinations → `REPORT_FILTER_INVALID` 422.
