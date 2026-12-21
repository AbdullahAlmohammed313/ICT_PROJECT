# Business Logic

What the code actually does. Rules that look like policy choices pending owner approval are flagged **(policy)**, as the phase logs describe them. Design intent in Arabic: `docs/DECISIONS.md`, `docs/database/ERD.md`.

## 1. Domain vocabulary

| Term | Meaning |
|---|---|
| Directorate (مديرية) | grouping of departments; DIRECTORATE scope |
| Department (قسم) | routing target; has at most one head |
| Single window (النافذة الواحدة) | the one department with `is_single_window`; registration and completion happen here |
| Transaction (معاملة) | a citizen's file; tracking number `HMS-YYYY-NNNNNN` |
| Owner / submitter | citizen the transaction belongs to / different citizen who brought it (optional) |
| Holder | `current_user_id` (or the department head when unassigned) |
| Target days | SLA snapshot copied from the type at registration |

## 2. Registration (`TransactionCreateService.create`)

```mermaid
flowchart TD
  A[POST /transactions] --> B[lockAdmin transaction.create ALL]
  B --> C[live actor]
  C --> D{active single-window dept exists<br/>and actor is ADMIN or member of it?}
  D -- no --> E1[409 REGISTRATION_WINDOW_REQUIRED]
  D -- yes --> F{owner ≠ submitter, both exist}
  F -- no --> E2[422 INVALID_SUBMITTER / 404]
  F --> G{type active, initial dept + directorate active}
  G -- no --> E3[INACTIVE_DESTINATION]
  G --> H[target = initialAssigneeId or dept head]
  H --> I{eligibleRecipient?}
  I -- no --> E4[INVALID_DEPARTMENT_HEAD / INACTIVE_DESTINATION]
  I --> J[load settings: limits + tracking TTL]
  J -- missing/invalid --> E5[503 DAILY_POLICY_REQUIRED / TRACKING_POLICY_REQUIRED]
  J --> K[DB clock → Damascus year + date]
  K --> L[upsert daily counters OWNER and SUBMITTER<br/>sorted, count+1]
  L --> M{counter == actual registrations today + 1?}
  M -- no --> E6[409 DAILY_COUNTER_INCONSISTENT]
  M --> N{over limit?}
  N -- yes, no reason --> E7[409 DAILY_LIMIT_REACHED]
  N -- no, reason given --> E8[422 OVERRIDE_NOT_REQUIRED]
  N -- yes + reason --> O[lockAdmin daily_limit.override ALL]
  N -- ok --> P
  O --> P[lockAdmin access_token.issue ALL]
  P --> Q[tracking counter year+1 → HMS-YYYY-NNNNNN]
  Q --> R[INSERT transaction status=TRANSFERRED<br/>events CREATED + TRANSFERRED<br/>notification, intervals NEW(0s) + TRANSFERRED<br/>visit, optional assignment<br/>LIMIT_OVERRIDDEN event, token hash + ACCESS_TOKEN_ISSUED, audit]
  R --> S[COMMIT → deferred invariants] --> T[201 detail + raw token once]
```

Rules:

- The registering user must hold `transaction.create`, `access_token.issue` and, when overriding, `daily_limit.override`, **all with scope ALL**.
- Initial routing: to the type's `initial_department_id`, to the chosen assignee (needs `transaction.view` + `transaction.receive`) or else to the department **head's queue** (`current_user_id` null; the head needs non-OWN view and receive or non-OWN assign).
- Daily limits count per Damascus date, separately for OWNER and SUBMITTER. Counters are never decremented (cancel/reopen do not refund). **(policy)**
- Counter drift (counter ≠ actual rows + 1) fails closed. **(policy)**
- No idempotency key: a client timeout can produce a duplicate registration if the client retries.

## 3. Lifecycle commands (`TransactionLifecycleService`)

### 3.1 Common execution steps (`run()`)

1. `pg_advisory_xact_lock(873202601)`.
2. Live actor (`loadTransactionActor`).
3. `SELECT … FOR UPDATE` the transaction **within read scope** (404 otherwise).
4. `authorize(action)`: grant present → scope check → state/holder check → open-document-request check.
5. `expectedLastEventAt` must equal `last_event_at` (`STALE_TRANSACTION`).
6. `at = greatest(now_ms, last_event_at + 1 ms)`.
7. Write event(s), projections, notifications, `transactions` patch, `pg_notify` to actor / old holder / new holder, audit `transaction.<action>`.
8. Return detail. Deferred invariants run at COMMIT.

### 3.2 Scope check

The grant `g` for the action's permission must satisfy one of:
- `ALL`;
- `OWN` and (actor is the holder, or for `receive`: unassigned and actor heads the department);
- `DEPARTMENT` and the relevant department = actor's department;
- `DIRECTORATE` and the relevant department's directorate = actor's directorate.

The relevant department is `current_department_id`, or `closed_department_id` for `reopen`.

### 3.3 State and holder rules

| Action | Allowed when | Effect |
|---|---|---|
| receive | TRANSFERRED and (actor is assigned user, or unassigned and actor is head) | RECEIVED event; set `received_at` or create a received assignment; → IN_PROGRESS; notify last sender |
| assign | TRANSFERRED, no current user, actor is head or scope ALL | ASSIGNED event; assignment; current user = target; stays TRANSFERRED |
| redirect | TRANSFERRED or IN_PROGRESS; scope ALL or DIRECTORATE (destination in own directorate); note required | REDIRECTED event; end assignment; new visit if department changes; → TRANSFERRED |
| finish-and-transfer | IN_PROGRESS or REOPENED_REVIEW, actor is holder | TRANSFERRED event to department (+optional user) |
| return | as above, current department is not the single window | TRANSFERRED to the single window's head queue |
| wait-citizen | IN_PROGRESS, holder | STATUS_CHANGED → WAITING_CITIZEN (reason) |
| resume | WAITING_CITIZEN or REOPENED_REVIEW, holder | → IN_PROGRESS |
| close | IN_PROGRESS or REOPENED_REVIEW, holder, **current department is the single window** **(policy)** | → COMPLETED; end visit and assignment; set closed_*; notify creator, head, holder |
| reject | IN_PROGRESS or REOPENED_REVIEW, holder | → REJECTED with reason; closed |
| cancel | any open status except AT_EXTERNAL, grant scope **ALL** (no holder requirement) **(policy)** | → CANCELLED with reason; closed |
| reopen | closed; scope ALL/DIRECTORATE/DEPARTMENT; destination = closing department's head, or another department only if the original head is unavailable (`REOPEN_ORIGINAL_DEPARTMENT`) | REOPENED event; new visit; received assignment to the head; → REOPENED_REVIEW; clear closed_*; `reopen_count+1` |
| notes | not closed; holder or scope ALL | NOTE_ADDED event; notify holder; **advances `last_event_at`** |

Blocked by an open document request: resume, close, reject, cancel, finish-and-transfer, return, redirect (`OPEN_DOCUMENT_REQUEST`).

`GET /transactions/:id/actions` runs `authorize` for all 12 actions inside a read-only snapshot and returns those that pass (no version check).

### 3.4 State machine (as implemented)

```mermaid
stateDiagram-v2
  [*] --> NEW: register
  NEW --> TRANSFERRED: same command (momentary)
  TRANSFERRED --> TRANSFERRED: assign / redirect
  TRANSFERRED --> IN_PROGRESS: receive
  IN_PROGRESS --> TRANSFERRED: finish-and-transfer / return / redirect
  IN_PROGRESS --> WAITING_CITIZEN: wait-citizen
  WAITING_CITIZEN --> IN_PROGRESS: resume / document request cancel
  IN_PROGRESS --> AT_EXTERNAL: send-external
  AT_EXTERNAL --> IN_PROGRESS: return-external
  DOCUMENTS_REVIEW --> IN_PROGRESS: document request cancel (legacy rows only)
  IN_PROGRESS --> COMPLETED: close (single window)
  IN_PROGRESS --> REJECTED: reject
  REOPENED_REVIEW --> TRANSFERRED: finish-and-transfer / return
  REOPENED_REVIEW --> IN_PROGRESS: resume
  REOPENED_REVIEW --> COMPLETED: close
  REOPENED_REVIEW --> REJECTED: reject
  TRANSFERRED --> CANCELLED: cancel
  IN_PROGRESS --> CANCELLED: cancel
  WAITING_CITIZEN --> CANCELLED: cancel
  REOPENED_REVIEW --> CANCELLED: cancel
  COMPLETED --> REOPENED_REVIEW: reopen
  REJECTED --> REOPENED_REVIEW: reopen
  CANCELLED --> REOPENED_REVIEW: reopen
```

`DOCUMENTS_REVIEW` cannot be entered by any current code path; the upload/review feature that produced it was removed.

### 3.5 Recipient eligibility (`transaction-recipient.ts`)

- Direct recipient: active account, DEPARTMENT-anchored active role, member of the destination department, grants `transaction.view` and `transaction.receive`.
- Queue recipient (department head when no user is chosen): additionally non-OWN `transaction.view`, and `transaction.receive` or non-OWN `transaction.assign`.
- Also used when setting a department head (`DepartmentService.validate`).

## 4. Receipt and tracking tokens (`TransactionReceiptService`)

- Reissue: revoke the live TRACKING token (if any) → `ACCESS_TOKEN_REVOKED` event; create a new token (TTL from settings) → `ACCESS_TOKEN_ISSUED`; advance `last_event_at`; audit `transaction.receipt.reissue`.
- Revoke: same without the new token; `NO_ACTIVE_TRACKING_TOKEN` if nothing to revoke.
- Needs `access_token.issue` ALL, the transaction in read scope and a matching `expectedLastEventAt`. Allowed on closed transactions too.

## 5. External transfers (`ExternalTransfersService`)

- Send: holder, `transaction.send_external` current scope, status IN_PROGRESS, no open document request, active entity → SENT_EXTERNAL event, `external_transfers` row (internal owner = actor), interval AT_EXTERNAL. **Visit and assignment stay open** (internal responsibility remains).
- Return: holder, status AT_EXTERNAL, the open transfer's `internal_owner_id` = actor → RETURNED_EXTERNAL, close transfer, → IN_PROGRESS.
- Notifies the department head and the creator (not the actor).
- AT_EXTERNAL time is excluded from the administrative clock.

## 6. Communications (`CommunicationsService`)

- Record-only log of a contact attempt; nothing is sent.
- Needs `communication.log` in **current** scope and read scope, transaction not closed, outcome valid for the channel.
- `contact_value` snapshot: WhatsApp → WhatsApp number or phone; PHONE/SMS → phone; others null.
- Writes COMMUNICATION_LOGGED event (`details` = communication id, channel, outcome), communication row, audit (no contact value), advances `last_event_at`.

## 7. Document requests (`DocumentRequestService`) — partial

- List/detail are read-scoped. `canManage` = holder with `document.request` current scope and request open.
- Cancel: lock as for commands; status must be WAITING_CITIZEN or DOCUMENTS_REVIEW; revoke UPLOAD tokens; STATUS_CHANGED → IN_PROGRESS; request CANCELLED.
- Creation, upload links, uploads, scanning, review and download are **not implemented** in current code (removed in `6f4af15`).

## 8. Durations and lateness

Two clocks, both shared by the time summary (`computeDurations`, TypeScript) and SQL (`transaction-time-sql.ts`):

| Metric | Definition |
|---|---|
| Elapsed | `(closed_at or as_of) − created_at`, minus earlier closed periods (reopened transactions) — "active elapsed" |
| Administrative | active elapsed − WAITING_CITIZEN time − AT_EXTERNAL time |
| Overdue | clock > `target_days × 86400` (calendar seconds; no working-day calendar) |

`as_of` for open transactions = `greatest(now, last_event_at)`. Intervals are floored to whole seconds and clipped to the transaction's lifetime. The official choice of clock (D01) is **pending owner approval**: the dashboard shows both; the deadline scanner and the `overdueClock=admin` list filter use the administrative clock.

## 9. Notifications

Written atomically with the command through `createTransactionNotification` (dedupe `type:eventId:recipient`, `ON CONFLICT DO NOTHING`, then `pg_notify`) or `createStaffNotification` (no dedupe). The actor is never notified of their own action. The deadline scanner adds warning (≥ 80 %), overdue (> 100 %, holder + head) and receipt-delayed (> 24 h in TRANSFERRED). Warning and overdue are deduped per *(transaction, recipient)* forever; receipt-delayed per routing event. Reading requires the transaction to still be in the reader's scope.

## 10. Administration rules

See [AUTHENTICATION_AND_AUTHORIZATION.md §7](AUTHENTICATION_AND_AUTHORIZATION.md). In addition:

- Directorate deactivation needs no active departments and no unbanned directorate-anchored users.
- Department changes: [API_REFERENCE.md §5](API_REFERENCE.md).
- Type deactivation of a document type is blocked while an active transaction type requires it.
- Requirement replacement is a diff: delete removed links (needs DB grant), upsert the rest.
- Settings: only 3 keys, each validated by Zod against its range; audited with before/after.

## 11. Citizens

- Normalization (`citizen-normalization.ts`): Arabic-Indic digits → Latin; names NFKC, diacritics and tatweel removed, أإآٱ→ا, ة→ه, ى→ي, whitespace collapsed, lower-cased; phones strip spaces/()- and `+963`/`00963`/`963` → `0`.
- Writing a citizen needs `citizen.manage` ALL **and** `citizen.view_full` ALL.
- National ID uniqueness → `DUPLICATE_NATIONAL_ID`.
- Citizens are never deleted.

## 12. Duplicate-operation prevention

| Operation | Protection |
|---|---|
| Lifecycle / receipt / external / doc cancel | `expectedLastEventAt` + row lock |
| Citizen | unique national ID |
| Users, roles, catalogs | unique constraints → `DUPLICATE_RECORD` |
| Notifications | `dedupe_key` unique |
| Registration | **none** (no idempotency key) |
| Communications | **none** (repeated POST = repeated rows) |

## 13. Known inconsistencies in implemented behaviour

- `notes` advance `last_event_at`, so a colleague's open action dialog becomes stale after someone adds a note.
- Communications have no version check but also advance `last_event_at`.
- `cancel` is allowed for a WINDOW_CLERK (scope ALL) on any open transaction anywhere in the organization, without being the holder **(policy)**.
- Department heads have no `transaction.complete`; only the single window can complete **(policy)**.
- The deadline warning/overdue notification for a given recipient fires only once per transaction, even after a reopen.
