# Data Flow

How data moves from an API call to the database and back. Flows are traced from the actual code.

## 1. Backend-to-database flow (generic write)

```mermaid
flowchart LR
  R[HTTP request] --> G[Guard: session + permission code]
  G --> P[ValidationPipe: DTO]
  P --> C[Controller]
  C --> S[Service]
  subgraph TX["one PostgreSQL transaction (pg Pool client)"]
    L[advisory lock 873202601] --> A[loadTransactionActor<br/>users+roles+departments+role_permissions]
    A --> RL[SELECT … FOR UPDATE target row<br/>with scope predicate]
    RL --> W[INSERT transaction_events<br/>UPDATE/INSERT projections<br/>UPDATE transactions]
    W --> N[INSERT notifications<br/>pg_notify masar_staff_updates]
    N --> AU[INSERT audit_logs]
    AU --> CM[COMMIT → deferred invariant triggers]
  end
  S --> TX
  CM --> RS[detailQuery → response]
  CM -. NOTIFY delivered after commit .-> LS[LISTEN client → Subject → SSE]
```

Read flows use the same pattern in a `REPEATABLE READ, READ ONLY` transaction with no lock: live actor → scoped `count()` → scoped page query.

## 2. Registration data flow

| Step | Table touched | Operation |
|---|---|---|
| Lock + live actor | `users`, `roles`, `departments`, `directorates`, `role_permissions` | SELECT |
| Source window, citizens, type, head | `departments`, `citizens`, `transaction_types` | SELECT |
| Eligibility | `users`, `roles`, `role_permissions` | SELECT |
| Policy | `settings` | SELECT |
| DB clock | — | `clock_timestamp()` |
| Daily counters | `daily_transaction_counters` | UPSERT … RETURNING |
| Drift check | `transactions` | `count(*)` per owner/submitter for the Damascus day |
| Tracking number | `tracking_counters` | UPSERT … RETURNING |
| Transaction | `transactions` | INSERT (status TRANSFERRED) |
| Events | `transaction_events` | INSERT CREATED, TRANSFERRED, [LIMIT_OVERRIDDEN], ACCESS_TOKEN_ISSUED |
| Notification | `notifications` | INSERT + `pg_notify` |
| Projections | `status_intervals` (NEW closed + TRANSFERRED open), `department_visits`, [`assignments`] | INSERT |
| Token | `citizen_access_tokens` | INSERT (SHA-256 only) |
| Audit | `audit_logs` | INSERT `transaction.create` |
| Response | `transactions` ⋈ `citizens`, `transaction_types`, `departments`, `users` | SELECT detail |

## 3. Lifecycle transfer (`finish-and-transfer`) data flow

```mermaid
sequenceDiagram
  autonumber
  participant C as Client
  participant S as TransactionLifecycleService
  participant DB as PostgreSQL
  C->>S: POST /transactions/:id/finish-and-transfer {expectedLastEventAt, departmentId, userId?}
  S->>DB: advisory lock; live actor
  S->>DB: SELECT transaction FOR UPDATE (read scope)
  S->>DB: SELECT departments (scope); SELECT open document_requests
  S->>S: version == last_event_at ?
  S->>DB: SELECT event time greatest(now, last+1ms)
  S->>DB: destination: dept+directorate active, head/user eligible
  S->>DB: INSERT transaction_events TRANSFERRED
  S->>DB: INSERT notifications (+pg_notify)
  S->>DB: UPDATE assignments SET ended_at (open)
  S->>DB: UPDATE department_visits SET left_at; INSERT new visit (if dept changes)
  S->>DB: INSERT assignments (if user chosen)
  S->>DB: UPDATE status_intervals end; INSERT TRANSFERRED interval (if status changes)
  S->>DB: UPDATE transactions (status, current_*, last_event_at)
  S->>DB: pg_notify actor / old holder / new holder
  S->>DB: INSERT audit_logs
  S->>DB: SELECT detail
  DB-->>S: COMMIT (deferred invariants validate visit/assignment/interval/last_event_at)
  S-->>C: 200 detail
```

## 4. Public tracking flow

```mermaid
sequenceDiagram
  participant Ci as Citizen app
  participant API as PublicTrackingController
  participant RL as PublicRateLimitService (memory)
  participant DB as PostgreSQL
  Ci->>API: POST /public/tracking {token}
  API->>RL: check(req.ip)
  API->>API: base64url decode → 32 bytes → sha256
  API->>DB: UPDATE citizen_access_tokens SET use_count+1 … RETURNING (live, TRACKING, not expired)
  API->>DB: SELECT transaction ⋈ type ⋈ current dept
  API->>DB: SELECT ≤101 allowlisted events ⋈ departments
  API->>DB: SELECT ≤101 open requested_documents
  API-->>Ci: allowlisted projection (no-store, no-referrer)
```

## 5. Notification flow

```mermaid
flowchart LR
  CMD[Command service] -- INSERT notifications<br/>pg_notify(user id) --> PG[(PostgreSQL)]
  DL[Deadline scanner 60 s] -- INSERT … ON CONFLICT DO NOTHING<br/>pg_notify --> PG
  PG -- NOTIFY masar_staff_updates --> LC[Dedicated LISTEN client<br/>DatabaseService.listenStaffUpdates]
  LC --> SUB[RxJS Subject<br/>NotificationStreamService]
  SUB -- filter id == user --> SSE[GET /notifications/stream<br/>event: update]
  SSE --> FE[Dashboard refetches<br/>GET /notifications, /unread-count]
```

Each API instance has its own LISTEN client, so multi-instance fan-out works through PostgreSQL. The SSE payload carries no data (`{}`); the client must re-read over REST.

## 6. Reporting and dashboard flow

- One REPEATABLE READ read-only transaction per request.
- `asOf` and `today` are taken from the database clock (`clock_timestamp()` → Damascus date).
- Visible set = `transactions WHERE transactionReadScope(actor, 'report.view' | 'dashboard.view')`.
- Per-row clocks (`transaction-time-sql.ts`) are correlated sub-queries over `status_intervals`.
- Reports: three statements per request (row count, page, optional totalCount), each re-running the CTE.

## 7. Authentication data flow

| Action | Tables |
|---|---|
| Login | `users`, `accounts` (snapshot ×2), Better Auth: `users`, `accounts`, `sessions` INSERT; principal: `users`, `roles`, `departments`, `directorates`, `role_permissions`; `sessions` SELECT; `audit_logs` INSERT |
| Each request | `sessions` ⋈ `users` (Better Auth `getSession`), principal queries (4–5 SELECTs) |
| Refresh | the above + `sessions` UPDATE (`expires_at`) |
| Password change | `users`, `roles`, `sessions`, `accounts` (FOR UPDATE), `accounts` UPDATE, `sessions` DELETE, `audit_logs` INSERT |

## 8. Data leaving the system

| Destination | Data | Controls |
|---|---|---|
| Staff dashboard | scoped records; private citizen fields only with `citizen.view_full` ALL; contact numbers only with current-scope `communication.log` | service-level projections |
| Citizen app | allowlisted tracking projection | token + rate limit |
| Logs | status codes, request ids, fixed messages | no PII by design |
| Third parties | **none** | telemetry not wired |
