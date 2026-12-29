# Authentication and Authorization

## 1. Overview

- **Staff** sign in with username + password. The session is a Better Auth database session held in an HttpOnly cookie.
- **Citizens** have no accounts. They hold a 256-bit bearer token (the QR on the receipt) and can only call `POST /public/tracking`.
- Authorization is **database-driven RBAC**: one role per user; each role has a set of `(permission, scope)` grants. The role, grants, ban state and placement are re-read from the database on **every request** and again **inside every service transaction**.

## 2. Better Auth configuration (`src/modules/auth/auth.factory.ts`)

| Setting | Value |
|---|---|
| Adapter | Drizzle, `provider: 'pg'`, `usePlural: true` (tables `users`, `sessions`, `accounts`, `verifications`) |
| IDs | UUID |
| Base path | `/internal-auth`. **The Better Auth HTTP handler is not mounted**, so none of its routes (sign-up, admin plugin, etc.) are reachable. Only `auth.api.*` is called in process. |
| Email/password | enabled, **sign-up disabled** |
| Plugins | `username()`, `admin({ defaultRole: 'DEPT_EMPLOYEE' })` (schema + ban hooks only) |
| Cookie | prefix `masar` → `masar.session_token` (`__Secure-masar.session_token` in production); `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` in production |
| Session | `expiresIn` 30 min (sliding), `updateAge` 5 min, **cookie cache disabled** |
| Trusted origins | `STAFF_ORIGINS` |
| Absolute lifetime | 8 h from `sessions.created_at`, enforced by the app (`ABSOLUTE_MS` in `auth.service.ts`) |

`scripts/better-auth-schema.config.ts` exists only to regenerate the auth tables with the Better Auth CLI. It must stay in sync with the runtime factory.

## 3. Staff authentication flows

### 3.1 Login — `POST /auth/login` (`StaffAuthService.login`)

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser (trusted Origin)
  participant G as StaffAccessGuard
  participant S as StaffAuthService
  participant L as LoginLimiter (in-memory)
  participant BA as Better Auth
  participant DB as PostgreSQL
  B->>G: POST /auth/login {username,password}
  G->>G: @Public, but /auth/* requires trusted Origin
  G->>S: login(dto)
  S->>L: check(client IP, username) 30/IP, 10/user per 15 min
  S->>DB: credential snapshot (user id, account id, hash)
  S->>BA: signInUsername(rememberMe)
  BA->>DB: verify hash, INSERT session
  alt failure
    S->>DB: audit auth.sign_in_failed (actor null)
    S-->>B: 401 INVALID_CREDENTIALS (429/503 passthrough)
  end
  S->>DB: credential snapshot again (detect concurrent reset)
  alt snapshot changed
    S->>DB: DELETE session; audit failure
    S-->>B: 401 INVALID_CREDENTIALS
  end
  S->>DB: PrincipalService.load (role active, not banned, placement valid)
  S->>DB: audit auth.sign_in
  S-->>B: 200 {data: StaffSession} + Set-Cookie
```

### 3.2 Every authenticated request (`StaffAuthService.authenticate`)

1. No `Cookie` header → `401 SESSION_EXPIRED`.
2. `auth.api.getSession` with `disableCookieCache` and **`disableRefresh: true`**. Ordinary requests never extend the session.
3. If the optional header `X-Masar-Session-User` is present and differs from the session's user id → 401. This is an anti-stale-tab guard, not a credential.
4. Session older than 8 h → session row deleted, 401.
5. `PrincipalService.load(userId)` in a read-only REPEATABLE READ transaction:
   - user exists, `banned = false`, role `is_active`;
   - anchor DEPARTMENT: `department_id` set, `directorate_id` null, department and parent directorate active; the principal's `directorateId` is taken from the department;
   - anchor DIRECTORATE: `directorate_id` set, `department_id` null, directorate active;
   - anchor NONE: no placement.
   Any failure → session deleted, 401.
6. Only `POST /auth/refresh` calls `getSession` again with refresh enabled (sliding renewal) and forwards the new `Set-Cookie`.

Result attached to `req.staff`: `StaffSession = { id, name, username, roleCode, departmentId, directorateId, permissions: [{code, scope}], expiresAt, absoluteExpiresAt }`.

### 3.3 Logout — `POST /auth/logout` → 204

Better Auth `signOut` (deletes the session, clears the cookie) and `auth.sign_out` audit.

### 3.4 Password change — `POST /auth/change-password`

Limiter check → hash new password **before** locks → one DB transaction: lock user (`FOR UPDATE`), check role active, lock current session (must be live, < 8 h), lock credential, verify current password, reject an NFKC-identical new password, update hash, **delete all of the user's sessions**, audit `auth.password_changed` → best-effort `signOut` cookie cleanup → `{ reauthenticationRequired: true }`.

### 3.5 Session revocation triggers

Session rows are deleted on: logout, ban (`/users/:id/disable`), admin password reset, own password change, role/placement change of the user, role grant/anchor/active change (all members), absolute expiry, principal no longer valid.

### 3.6 Rate limiting

| Limiter | File | Key | Limits | Scope |
|---|---|---|---|---|
| `LoginLimiter` | `src/modules/auth/login-limiter.service.ts` | HMAC of `req.ip` (socket address unless `TRUST_PROXY` is set) and of username | 30 per IP and 10 per username per 15 min; max 10,000 buckets | login **and** change-password; successful attempts are given back; single process |
| `PublicRateLimitService` | `src/modules/public-tracking/public-rate-limit.service.ts` | `req.ip` | 60/min per IP, 600/min global | public tracking; single process |

`trust proxy` is not configured, so behind a reverse proxy every client has the proxy's IP. See [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md) H-2.

### 3.7 First administrator

`npm run auth:bootstrap-admin` with `MASAR_BOOTSTRAP_USERNAME`, `MASAR_BOOTSTRAP_NAME`, `MASAR_BOOTSTRAP_PASSWORD` (12–128) and `DATABASE_URL`. It refuses if any user exists.

## 4. The global guard (`src/common/auth/staff-access.guard.ts`)

```mermaid
flowchart TD
  A[Request] --> B{Policy metadata on handler/class?}
  B -- none --> X1[403 fail closed]
  B -- yes --> C{staff route?<br/>policy != public OR path starts /auth/}
  C -- yes --> D{Origin header present<br/>and not in STAFF_ORIGINS?}
  D -- yes --> X2[403]
  D -- no --> E{unsafe method<br/>without Origin?}
  E -- yes --> X3[403 CSRF guard]
  E -- no --> F
  C -- no --> F{policy public?}
  F -- yes --> OK[allow]
  F -- no --> G[authenticate → req.staff]
  G --> H{policy = permission?}
  H -- no (session) --> OK
  H -- yes --> I{has grant code<br/>any scope?}
  I -- no --> X4[403]
  I -- yes --> OK
```

The guard checks only that the permission **code** is granted. **Scope is enforced in the services.**

Decorators (`src/common/auth/access.decorators.ts`):

| Decorator | Meaning |
|---|---|
| `@Public()` | no session (health, login, public tracking) |
| `@SessionOnly()` | any valid session; the service may check more |
| `@RequirePermission('code')` | session + that permission code |
| `@CurrentStaff()` | parameter decorator returning `req.staff` |

Method-level metadata overrides class-level (`getAllAndOverride`), as used by `GET /citizens/:id/transactions`.

CSRF defence = SameSite=Lax cookie + mandatory trusted `Origin` on every unsafe staff request. No CSRF token.

## 5. Scopes

| Scope | Meaning |
|---|---|
| `OWN` | records the user holds or touched |
| `DEPARTMENT` | records currently in, or that visited, the user's department |
| `DIRECTORATE` | records that visited any department of the user's directorate |
| `ALL` | everything |

Helpers in `src/common/auth/scope.ts`:

- `transactionReadScope(staff, permission='transaction.view')`: **history-aware read** predicate (see [DATABASE_RELATIONSHIPS.md §4](DATABASE_RELATIONSHIPS.md)). Must never authorize a write.
- `transactionCurrentScope(staff, permission)`: **current-holder** predicate for writes (communications, documents, external).
- `reportVisitScope(...)` (`transaction-report-scope.ts`): scope on the individual visit for reports/dashboard distributions.
- `requireAll(actor, code)`: the grant must have scope ALL. Used for all administration, citizen management, settings, audit, registration and token issue.
- `canViewCitizenPrivate(staff)`: `citizen.view_full` ALL → national ID, phone, WhatsApp, exact-match search on them, real citizen names in citizen reports.

Out-of-scope records return **404**, not 403, so their existence is not revealed.

## 6. Permission catalog and seeded grants (`drizzle/0005_rbac_seed.sql`)

29 permissions. Scopes per system role (blank = not granted):

| Permission | ADMIN | DIRECTORATE_MANAGER | DEPT_HEAD | DEPT_EMPLOYEE | WINDOW_CLERK |
|---|---|---|---|---|---|
| transaction.create | ALL | | | | ALL |
| transaction.view | ALL | DIRECTORATE | DEPARTMENT | DEPARTMENT | ALL |
| transaction.receive | ALL | | OWN | OWN | OWN |
| transaction.assign | ALL | | DEPARTMENT | | |
| transaction.transfer | ALL | | OWN | OWN | OWN |
| transaction.change_status | ALL | | OWN | OWN | OWN |
| transaction.complete | ALL | | | | OWN |
| transaction.reject | ALL | | OWN | OWN | |
| transaction.cancel | ALL | | | | ALL |
| transaction.reopen | ALL | DIRECTORATE | DEPARTMENT | | |
| transaction.redirect | ALL | DIRECTORATE | | | |
| transaction.add_note | ALL | | OWN | OWN | OWN |
| transaction.send_external | ALL | | OWN | OWN | |
| document.request | ALL | | OWN | OWN | OWN |
| document.review | ALL | | DEPARTMENT | OWN | OWN |
| communication.log | ALL | | OWN | OWN | ALL |
| access_token.issue | ALL | | | | ALL |
| daily_limit.override | ALL | | | | |
| citizen.manage | ALL | | | | ALL |
| citizen.view_full | ALL | | | | ALL |
| dashboard.view | ALL | DIRECTORATE | DEPARTMENT | | |
| report.view | ALL | DIRECTORATE | DEPARTMENT | | |
| user.manage, role.manage, org.manage, type.manage, external_entity.manage, settings.manage, audit.view | ALL | | | | |

`document.review` is seeded but no current endpoint uses it (the review feature was removed).

Role anchors: ADMIN = NONE; DIRECTORATE_MANAGER = DIRECTORATE; DEPT_HEAD, DEPT_EMPLOYEE, WINDOW_CLERK = DEPARTMENT. `WINDOW_CLERK` must be placed in the single-window department (app rule).

`docs/contracts/rbac-matrix.json` is a machine-readable copy of this seed for the frontend.

## 7. Administrative authorization rules

| Rule | Where |
|---|---|
| All admin reads/writes need the permission with scope **ALL**, re-checked live inside the transaction | `requireAll` + `loadTransactionActor` in each service |
| Admin writes hold the global advisory lock and re-check the live actor | `lockAdmin` (`src/common/auth/admin-transaction.ts`) |
| Roles can only be created/updated by a user whose role is literally `ADMIN`; every granted `(code, scope)` must be covered by the actor's own grants; global-only permissions must have scope ALL; scope must fit the anchor | `RbacService.validate` |
| The `ADMIN` role cannot be edited (`PROTECTED_ROLE`); system roles keep name/anchor and stay active | `RbacService.update` |
| A non-ADMIN manager cannot create, edit, reset or disable an ADMIN account, or assign a role with grants they don't hold | `UsersService.authorizeRole`, `AccountStatusService` |
| No self-disable; no self role/placement change; no admin reset of own password | services |
| A user holding an open assignment or heading a department cannot be disabled, moved or re-roled (`USER_HAS_RESPONSIBILITIES`) | services + trigger |
| At least one unbanned `ADMIN` with `user.manage` ALL must remain (`LAST_ADMIN`) | services + deferred trigger (the trigger accepts any role with that grant) |
| `GET /roles` is `SessionOnly` but requires live `role.manage` or `user.manage` with ALL | `RbacService.list` |

Transaction command authorization (state + scope + holder) is described in [BUSINESS_LOGIC.md §3](BUSINESS_LOGIC.md).

## 8. Citizen (public) access

`POST /public/tracking { token }`:

1. DTO: exactly 43 base64url characters. Service: decodes to exactly 32 bytes and re-encodes canonically, otherwise 404 `TRACKING_LINK_INVALID`.
2. `UPDATE citizen_access_tokens SET last_used_at, use_count+1 WHERE token_hash = sha256(raw) AND purpose='TRACKING' AND revoked_at IS NULL AND expires_at > clock_timestamp() RETURNING …`. Unknown, expired and revoked tokens all return the same 404. A token with `expires_at IS NULL` never matches, so legacy non-expiring tokens are dead.
3. Returns an allowlisted projection: tracking number, type name, status, current department name, timestamps, up to 100 history events (type, status, time, department name), up to 100 open requested-document titles/statuses, plus truncation flags. No citizen identity, subject, notes, staff names or UUIDs.
4. Response headers `Cache-Control: no-store, private`, `Referrer-Policy: no-referrer`.

Tokens are created at registration and by `POST /transactions/:id/receipt/reissue`. Only the SHA-256 is stored; the raw token is returned **once** in the response.
