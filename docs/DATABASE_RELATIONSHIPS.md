# Database Relationships

Derived from `src/database/schema/*.ts` and `drizzle/0001_schema.sql`. All FKs are `ON DELETE RESTRICT` except where marked CASCADE.

## 1. Entity-relationship diagram

```mermaid
erDiagram
  roles ||--o{ role_permissions : "grants (CASCADE)"
  permissions ||--o{ role_permissions : ""
  roles ||--o{ users : "users.role"
  directorates ||--o{ departments : ""
  directorates |o--o{ users : "directorate_id (DIRECTORATE anchor)"
  departments |o--o{ users : "department_id (DEPARTMENT anchor)"
  users |o--o| departments : "head_user_id (unique)"
  users ||--o{ sessions : "CASCADE"
  users ||--o{ accounts : "CASCADE"

  departments ||--o{ transaction_types : "initial_department_id"
  transaction_types ||--o{ type_requirements : "CASCADE"
  document_types ||--o{ type_requirements : ""

  citizens ||--o{ transactions : "citizen_id (owner)"
  citizens |o--o{ transactions : "submitter_citizen_id"
  transaction_types ||--o{ transactions : "type_id"
  departments |o--o{ transactions : "current / created / closed department"
  users |o--o{ transactions : "current_user / created_by / closed_by / limit_override_by"
  citizens ||--o{ daily_transaction_counters : ""

  transactions ||--o{ transaction_events : "append-only"
  transactions ||--o{ department_visits : ""
  departments ||--o{ department_visits : ""
  department_visits ||--o{ assignments : "visit_id"
  transactions ||--o{ assignments : "denormalized"
  users ||--o{ assignments : ""
  transactions ||--o{ status_intervals : ""
  transaction_events ||--o{ department_visits : "arrival / departure event"
  transaction_events ||--o{ assignments : "assign / receive / end event"
  transaction_events ||--o{ status_intervals : "start / end event"

  transactions ||--o{ citizen_access_tokens : ""
  citizens ||--o{ citizen_access_tokens : ""
  document_requests |o--o{ citizen_access_tokens : "UPLOAD only"

  transactions ||--o{ document_requests : ""
  document_requests ||--o{ requested_documents : ""
  document_types |o--o{ requested_documents : "nullable (ad-hoc)"
  requested_documents ||--o{ document_uploads : ""
  citizen_access_tokens |o--o{ document_uploads : "CITIZEN_LINK source"

  external_entities ||--o{ external_transfers : ""
  transactions ||--o{ external_transfers : ""
  users ||--o{ external_transfers : "internal_owner / sent_by / returned_by"
  transaction_events ||--o{ external_transfers : "send / return event"

  transactions ||--o{ communications : ""
  users ||--o{ communications : "actor"
  transaction_events |o--o{ communications : "event_id"

  users ||--o{ notifications : "recipient"
  transactions |o--o{ notifications : ""
  transaction_events |o--o{ notifications : ""

  users |o--o{ audit_logs : "actor (null = failed sign-in)"
  users |o--o{ settings : "updated_by"
  users ||--o{ citizens : "created_by / updated_by"
```

## 2. Cardinality rules beyond FKs

| Rule | Enforced by |
|---|---|
| A department has at most one head; a user heads at most one department | `departments.head_user_id` UNIQUE |
| The head belongs to the department and is not banned | trigger `departments_validate_head` |
| At most one single-window department | partial unique index `departments_single_window_unique` |
| A user's placement matches the role anchor (NONE → no unit, DEPARTMENT → department only, DIRECTORATE → directorate only) | trigger `users_validate_role` checks the *required* unit; the "no extra unit" half is checked only in the app (`PrincipalService.load`, `loadTransactionActor`, `UsersService.placement`) |
| One open department visit / assignment / status interval per transaction | partial unique indexes |
| One open external transfer per transaction | partial unique index |
| One live (unrevoked) TRACKING token per transaction | partial unique index `citizen_access_tokens_one_live_tracking` |
| Assignment's user is in the visit's department at insert time | trigger `assignments_validate` |
| Open transaction ⇔ exactly one open visit in `current_department_id`; `current_user_id` ⇔ open assignment | deferred trigger `check_transaction_invariants` |
| `AT_EXTERNAL` ⇔ one open external transfer | deferred trigger |
| `last_event_at` = latest event `occurred_at` | deferred trigger |
| UPLOAD token ⇔ `document_request_id` set | CHECK |
| Submitter ≠ owner | CHECK |
| Citizen national ID unique | UNIQUE |

## 3. Projection relationships (how the core tables relate in time)

```mermaid
flowchart LR
  E[transaction_events<br/>append-only log] -->|arrival / departure| V[department_visits]
  E -->|assign / receive / end| A[assignments]
  E -->|start / end| I[status_intervals]
  V -->|1:N| A
  T[transactions<br/>current state] -.must equal latest projection.-> V & A & I
```

- A **visit** is one stay in a department. `visit_no` increases only when the transaction comes back to a department it left earlier.
- An **assignment** is one person's responsibility inside a visit. Assignment wait = `visit.arrived_at` → first `assigned_at`; receipt wait = `assigned_at` → `received_at`; responsibility = `received_at` → `ended_at`.
- A **status interval** is one contiguous period in a status, the basis of citizen-wait, external, review and closed-period durations.

## 4. Relationships used by authorization

| Scope | Relationship used (`src/common/auth/scope.ts`) |
|---|---|
| Read OWN | `transactions.current_user_id` = me, or `created_by` = me, or any `assignments` row for me |
| Read DEPARTMENT | `current_department_id` = my department, or any `department_visits` in my department |
| Read DIRECTORATE | any `department_visits` whose department is in my directorate |
| Current (write) OWN / DEPARTMENT / DIRECTORATE | current holder / current department / current department's directorate |
| Report visit scope | the specific `department_visits` row (DEPARTMENT/DIRECTORATE) or an assignment of mine on that visit (OWN) |

## 5. Deletion behaviour

No business table is deleted by the application. The only runtime DELETEs are:

| Table | When |
|---|---|
| `sessions` | revocation (logout through Better Auth, ban, password change/reset, role/placement change, absolute expiry, failed login race) |
| `role_permissions` | role grant replacement |
| `type_requirements` | requirement list replacement (needs migration 0007 grant) |
| `verifications` | Better Auth housekeeping (unused) |

The CASCADE FKs (`sessions`, `accounts` → users; `role_permissions` → roles; `type_requirements` → transaction_types) only fire if a parent row is deleted, and the app never deletes users, roles or types.
