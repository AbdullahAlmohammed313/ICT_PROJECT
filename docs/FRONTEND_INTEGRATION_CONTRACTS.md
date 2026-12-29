# Frontend Integration Contracts

**Ownership:** the Dashboard and Citizen frontends belong to a separate engineering team. This document describes what the backend guarantees and expects. It does **not** authorize backend engineers to change frontend code. No frontend source was available in this repository, so every statement about frontend behaviour is **NOT VERIFIED** and comes from the phase logs.

Canonical contract: `docs/contracts/openapi.v1.json` (**1.0.0-draft.26**, 102 operations). Also: `docs/contracts/fixtures.v1.json` (synthetic DTO examples), `docs/contracts/rbac-matrix.json` (seeded grants). `docs/contracts/README.md` still says draft.23 and is out of date.

## 1. Consumers

| Consumer | Uses |
|---|---|
| Staff Dashboard (SPA, dev origins `localhost:5173`) | every `/auth`, admin, transaction, document, external, communication, notification, settings, audit, dashboard and report route |
| Citizen app (dev origin `localhost:5174`, in `CORS_ORIGINS` but **not** in `STAFF_ORIGINS`) | `POST /public/tracking` only |

## 2. Transport and session contract

| Item | Contract |
|---|---|
| Base URL | API origin root, no prefix |
| Credentials | browser must send cookies (`credentials: 'include'`); CORS allows credentials for `CORS_ORIGINS` |
| Session cookie | `masar.session_token` (prod `__Secure-masar.session_token`), HttpOnly, SameSite=Lax. **Never readable by JS.** |
| Origin | every unsafe staff request (POST/PATCH/PUT) must carry an `Origin` in `STAFF_ORIGINS`; a foreign Origin on any staff route returns 403 |
| Stale-tab guard | optional `X-Masar-Session-User: <current user id>`; a mismatch returns 401 |
| Renewal | ordinary calls do **not** extend the session. The client must call `POST /auth/refresh` on user activity. Idle expiry 30 min, absolute 8 h (`absoluteExpiresAt` in `StaffSession`). |
| Passive check | `GET /auth/me` (does not renew) |
| Logout | `POST /auth/logout` → 204 |
| Password change | `POST /auth/change-password` → all sessions revoked; client must clear private state and sign in again |

## 3. Response and error contract

```json
// success
{ "data": {}, "message": "تم تنفيذ الطلب بنجاح." }
// list
{ "data": [], "message": "…", "pagination": { "page": 1, "pageSize": 20, "total": 0, "totalPages": 0 } }
// error
{ "statusCode": 409, "code": "STALE_TRANSACTION", "message": "…", "requestId": "uuid", "fieldErrors": [{ "field": "subject", "message": "…" }] }
```

- `code` is stable and should drive client logic; `message` is Arabic display text.
- `fieldErrors` appears only for DTO validation (422). Unknown fields appear as `field: "_form"`.
- 404 is also returned for records outside the caller's scope.
- `totalPages` is `0` when `total` is `0`.
- `X-Request-Id` header on errors; the id is generated per error; 5xx ids appear in the server log.
- Exceptions: `GET /transactions/:id/assignee-options` returns a plain array (≤ 100) in `data`; `GET /transaction-types/:id/requirements` returns an array without pagination; reports add `totalCount`, `period`, `generatedAt`.

## 4. Data formats

| Kind | Format |
|---|---|
| IDs | UUID strings, except event and assignment ids (bigint serialized as **string**), notification `eventId` (number), audit log `id` (number), role `code` (string) |
| Timestamps | ISO-8601 UTC strings (`timestamptz`) |
| Date filters | dashboard/reports: `YYYY-MM-DD` in Asia/Damascus; transaction list: ISO with explicit offset |
| Durations | integer seconds |
| Enums | as in `src/database/schema/enums.ts` |
| Citizen private fields | `null` when the caller lacks `citizen.view_full` ALL |

## 5. Backend-dependent workflows

### 5.1 Optimistic concurrency for transaction commands

1. Read the transaction (`GET /transactions/:id`) → keep `lastEventAt`.
2. Optionally read `GET /transactions/:id/actions` to show only allowed buttons.
3. Send the command with `expectedLastEventAt = lastEventAt`.
4. On `409 STALE_TRANSACTION`, refetch and let the user retry. **Never auto-replay.**
5. Notes, communications, receipts, external send/return and document cancels all advance `lastEventAt`.

### 5.2 Registration and receipt

- `POST /transactions` returns `receipt.trackingToken` **once**. The backend stores only its hash; a lost token can only be replaced by `POST /transactions/:id/receipt/reissue`, which revokes the old one.
- No idempotency key: after a timeout, check the list before retrying.
- 503 `DAILY_POLICY_REQUIRED` / `TRACKING_POLICY_REQUIRED` mean an admin must configure settings.
- 409 `DAILY_LIMIT_REACHED` → resend with `limitOverrideReason` (only users with `daily_limit.override` ALL).

### 5.3 Public tracking

- Body `{ token }`, 43-char base64url. Per the phase log, the QR URL carries the token in the fragment (`/t#TOKEN`) so it never reaches server logs (**NOT VERIFIED** in frontend).
- Invalid, expired and revoked tokens all give `404 TRACKING_LINK_INVALID`.
- 429 when rate-limited.

### 5.4 Notifications

- `GET /notifications/stream` (SSE, cookie auth). Events: `ready`, then `update` with empty data. The server closes the stream after 20 s, so the client must reconnect (EventSource does this automatically). On `update`, refetch `/notifications/unread-count` and/or the list.
- If the server's LISTEN connection drops, `update` events stop until the API restarts. Periodic polling of the unread count should therefore be kept as a fallback.

### 5.5 Assignee pickers

- Registration: `GET /transactions/options/assignees?departmentId=` (paged).
- Lifecycle: `GET /transactions/:id/assignee-options?departmentId=&action=` (≤ 100, no paging).

## 6. Contract changes the frontend must coordinate on

| # | Change (already in backend) | Affected contract | Required frontend action |
|---|---|---|---|
| FC-1 | Document request **creation, upload links, staff/citizen uploads, review, download** endpoints removed (commit `6f4af15`, OpenAPI draft.26) | removed operations; `GET /document-requests/:id` now returns `canReview:false`, `canDownload:false`, item `allowedMimeTypes/maxSizeBytes: null`; cancel returns `uploadLink:null` | Hide or remove request-creation, upload, review and download UI, and the citizen completion (W03) page. Any remaining calls get 404. Backend decision needed: restore the feature or formally drop it (see TECHNICAL_DEBT H-1). |
| FC-2 | Setting `access_token.upload_ttl_days` removed | `GET /settings` returns 3 keys | Remove the field from the settings page |
| FC-3 | SSE stream added | `GET /notifications/stream` | Use it with polling fallback |
| FC-4 | Generated client types must be regenerated from draft.26 | all | Verify the frontend contract hash matches the backend `openapi.v1.json` |
| FC-5 | Bug fixes 2026-12-29, OpenAPI unchanged: report `occurredAt` is now ISO 8601 as documented; `fieldErrors` also appears for requirement lists, blank citizen names and list date filters; enum errors have a more specific message | `GET /reports` (movement, employee-detail, department-detail), 422 bodies | Remove any workaround that parsed the old `YYYY-MM-DD hh:mm:ss+03` text |

## 7. Stable guarantees the backend will keep

- Envelope and error shape (§3).
- Arabic `message`, stable `code`.
- Scope enforcement on the server. Client-side permission gating is cosmetic.
- Raw tokens never appear in any response other than registration/reissue.
- No sensitive citizen fields in list responses without `citizen.view_full`.

When a backend change alters any of the above, record it here and in `openapi.v1.json`, and tell the frontend team. Do not edit frontend code.
