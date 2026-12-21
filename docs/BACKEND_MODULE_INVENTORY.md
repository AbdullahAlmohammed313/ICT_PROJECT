# Backend Module Inventory

Status legend: **Impl** implemented and reachable · **Partial** reachable but incomplete · **Unused** present but not called by runtime code · **Removed** existed in history, gone now · **Unverified** behaviour depends on runtime/deployment not checked here.

Nothing in this inventory was executed against a database; "Impl" means present and wired in source.

## 1. Bootstrap and configuration

| Symbol | File | Kind | Status | Notes |
|---|---|---|---|---|
| `bootstrap()` | `src/main.ts` | function | Impl | CORS, shutdown hooks, listen |
| `AppModule` | `src/app.module.ts` | module | Impl | global pipe + filter |
| `validateEnvironment(raw)` | `src/config/env.ts` | function | Impl | see CONFIGURATION doc |

## 2. Common

| Symbol | File | Kind | Status |
|---|---|---|---|
| `ACCESS`, `AccessPolicy`, `Public()`, `SessionOnly()`, `RequirePermission(code)`, `CurrentStaff` | `src/common/auth/access.decorators.ts` | decorators | Impl |
| `requireAll(actor, perm)`, `lockAdmin(tx, actor, perm)`, `AdminTx` | `src/common/auth/admin-transaction.ts` | functions/type | Impl |
| `PermissionScope`, `Grant`, `StaffPrincipal`, `StaffSession`, `StaffRequest` | `src/common/auth/principal.ts` | types | Impl |
| `scopeFor`, `transactionReadScope`, `transactionCurrentScope`, `canViewCitizenPrivate` | `src/common/auth/scope.ts` | functions | Impl |
| `StaffAccessGuard.canActivate` | `src/common/auth/staff-access.guard.ts` | guard | Impl |
| `ApiException`, `DomainErrorCode` | `src/common/errors/api-exception.ts` | class | Impl |
| `databaseConflict(error)` | `src/common/errors/database-conflict.ts` | function | Impl |
| `errorCatalog`, `domainErrors` (46 codes) | `src/common/errors/error-catalog.ts` | constants | Impl. **Unused codes:** `DOCUMENT_UPLOAD_BUSY`, `DOCUMENT_STORAGE_UNAVAILABLE`, `DOCUMENT_SCAN_UNAVAILABLE`, `DOCUMENT_SCAN_BLOCKED`, `INVALID_DOCUMENT_REQUEST`, `UPLOAD_LINK_INVALID`, `UPLOAD_POLICY_REQUIRED`, `TRACKING_POLICY_INVALID` |
| `HttpExceptionFilter.catch` | `src/common/errors/http-exception.filter.ts` | filter | Impl |
| `RequestValidationException`, `validationException(errors)` | `src/common/errors/validation-exception.ts` | class/function | Impl |
| `success`, `paginated`, `ApiSuccess`, `ApiPage`, `Pagination` | `src/common/http/api-response.ts` | helpers | Impl |
| `PageQueryDto` | `src/common/http/page-query.dto.ts` | DTO | Impl |

## 3. Database layer

| Symbol | File | Status | Notes |
|---|---|---|---|
| `DatabaseModule` | `src/database/database.module.ts` | Impl | |
| `DatabaseService` (`db`, `listenStaffUpdates`, `ping`, `onApplicationShutdown`) | `src/database/database.service.ts` | Impl | listener has no reconnect |
| Schema tables/enums/relations | `src/database/schema/*.ts` (15 files) | Impl | relations objects exist, but code uses joins, not the relational query API |
| `projectEvents(events)` | `src/database/projections/projection.ts` | Unused at runtime | used by `projection.spec.ts` and DB tests |
| `computeDurations(input, asOf)` | same | Impl | used by time summary |
| `projection.spec.ts` | same dir | test | 7 unit tests |
| SQL reference copies | `src/database/sql/*.sql` | not applied | `app_grants.sql` drifted from `drizzle/0006` |

## 4. Modules

### 4.1 Health — `src/modules/health/`
| Class / method | Route | Status |
|---|---|---|
| `HealthController.live()` | GET /health/live | Impl |
| `HealthController.ready()` | GET /health/ready | Impl |

### 4.2 Auth — `src/modules/auth/`
| Class / method | Route / role | Status |
|---|---|---|
| `createStaffAuth()`, `STAFF_AUTH`, `StaffAuth` (`auth.factory.ts`) | Better Auth factory | Impl |
| `StaffAuthController.login/me/refresh/profile/changePassword/logout` | 6 routes | Impl |
| `StaffAuthService.login` | credential snapshots, sign-in, principal | Impl |
| `StaffAuthService.authenticate` | used by guard | Impl |
| `StaffAuthService.profile` | | Impl |
| `StaffAuthService.changePassword` | | Impl |
| `StaffAuthService.logout` | | Impl |
| private `headers`, `cookies`, `audit`, `sessionView`, `credentialSnapshot` | helpers | Impl |
| `PrincipalService.load(id)` | | Impl |
| `LoginLimiter.check(ip, username)` | in-memory | Impl / Unverified behind proxy |
| `LoginDto`, `ChangePasswordDto` | DTOs | Impl |

### 4.3 Users — `src/modules/users/`
| Class / method | Route | Status |
|---|---|---|
| `UsersController.list/get/create/update/reset` | GET/POST /users, GET/PATCH /users/:id, POST /users/:id/reset-password | Impl |
| `UsersService.list/get/create/update/resetPassword` | | Impl |
| private `authorizeRole`, `placement` | | Impl |
| `AccountStatusController.disable/reactivate` | POST /users/:id/disable, /reactivate | Impl |
| `AccountStatusService.setDisabled` | | Impl |
| `CreateUserDto`, `UpdateUserDto`, `ResetPasswordDto`, `UserQueryDto`, `DisableUserDto` | | Impl |

### 4.4 RBAC — `src/modules/rbac/`
| Class / method | Route | Status |
|---|---|---|
| `RbacController.list/get/create/update/permissions` | /roles, /roles/:code, /permissions | Impl |
| `RbacService.list/get/permissionList/create/update`, private `grants`, `validate` | | Impl |
| `GrantDto`, `CreateRoleDto`, `UpdateRoleDto` | | Impl |

### 4.5 Organization — `src/modules/organization/`
| Class / method | Route | Status |
|---|---|---|
| `DirectorateController.list/get/create/update` | /directorates | Impl |
| `DirectorateService.*`, private `validate` | | Impl |
| `DepartmentController.list/get/create/update` | /departments | Impl |
| `DepartmentService.*`, private `validate` | | Impl |
| `CreateDirectorateDto`, `UpdateDirectorateDto`, `CreateDepartmentDto`, `UpdateDepartmentDto`, `DepartmentQueryDto` | | Impl |

### 4.6 Citizens — `src/modules/citizens/`
| Class / method | Route | Status |
|---|---|---|
| `CitizensController.historyList/list/get/create/update` | /citizens… | Impl |
| `CitizensService.list/get/create/update`; module fns `safe`, `ensure`, `duplicate` | | Impl |
| `CitizenHistoryService.list` | GET /citizens/:id/transactions | Impl |
| `normalizeDigits`, `normalizeName`, `normalizePhone` | `citizen-normalization.ts` | Impl |
| `CreateCitizenDto`, `UpdateCitizenDto` | | Impl |

### 4.7 Transaction types — `src/modules/transaction-types/`
| Class / method | Route | Status |
|---|---|---|
| `TransactionTypeController.list/get/create/update` | /transaction-types | Impl |
| `TransactionTypeService.*`, private `validate` | | Impl |
| `RequirementsController.list/replace` | GET/PUT /transaction-types/:id/requirements | Impl (removal needs migration 0007) |
| `RequirementsService.list/replace` | | Impl |
| `CreateTransactionTypeDto`, `UpdateTransactionTypeDto`, `RequirementDto` | | Impl |

### 4.8 Documents — `src/modules/documents/`
| Class / method | Route | Status |
|---|---|---|
| `DocumentTypeController.list/get/create/update` | /document-types | Impl |
| `DocumentTypeService.*`, private `validate` | | Impl |
| `DocumentRequestController.list/history/detail/cancel` | /document-requests…, /transactions/:id/document-requests | **Partial** |
| `DocumentRequestService.list/detail/cancel`, private `canManage`, `lock` | | **Partial**: no create/upload/review |
| `DocumentRequestReasonDto`, `CreateDocumentTypeDto`, `UpdateDocumentTypeDto` | | Impl |
| `DocumentUploadController/Service`, private storage service, public document access service, upload DTO | — | **Removed** in `6f4af15` |

### 4.9 Transactions — `src/modules/transactions/`
| Class / method | Route | Status |
|---|---|---|
| `TransactionsController` (28 handlers) | /transactions… | Impl |
| `TransactionReadService.list(actor, q, mode)` | list / inbox / mine | Impl |
| `TransactionReadService.get` | detail | Impl |
| `detailQuery(db, id, scope?)` | exported helper, used by 4 services | Impl |
| `TransactionCreateService.create` | POST /transactions | Impl |
| `TransactionLifecycleService.run(actor,id,action,input)` | 12 commands | Impl |
| `TransactionLifecycleService.available` | GET :id/actions | Impl |
| `TransactionLifecycleService.assignees` | GET :id/assignee-options | Impl |
| private `authorize`, `destination` | | Impl |
| `actionPermissions`, `Action` | exported map | Impl |
| `TransactionOptionsService.assignees/currentUsers/types/departments` | options routes | Impl |
| `TransactionHistoryService.events/assignmentList/time/visits`, private `visible` | history routes | Impl |
| `TransactionReceiptService.change(actor,id,input,issue)` | reissue / revoke | Impl |
| `loadTransactionActor(tx, actor)` | `transaction-actor.ts` | Impl (shared everywhere) |
| `assignedRecipientPredicate()`, `eligibleRecipient()` | `transaction-recipient.ts` | Impl |
| `reportVisitScope()` | `transaction-report-scope.ts` | Impl |
| `transactionTimeExpressions(asOf)` | `transaction-time-sql.ts` | Impl |
| DTOs: `CreateTransactionDto`, `TransactionQueryDto`, `AssigneeQueryDto`, `LifecycleAssigneeQueryDto`, `EventQueryDto`, `VersionDto`, `CommandDto`, `AssignCommandDto`, `TransferCommandDto`, `RedirectCommandDto`, `ReasonCommandDto`, `ReopenCommandDto`, `NoteCommandDto` | | Impl |

### 4.10 External — `src/modules/external/`
| Class / method | Route | Status |
|---|---|---|
| `ExternalController` (11 handlers) | /external-entities…, /external-transfers…, /transactions/:id/(external-*, send-external, return-external) | Impl |
| `ExternalEntitiesService.list/options/get/create/update` | | Impl |
| `ExternalTransfersService.list/get/available/change` | | Impl |
| `ExternalEntityInputDto`, `ExternalEntityUpdateDto`, `SendExternalDto`, `ReturnExternalDto` | | Impl |

### 4.11 Communications — `src/modules/communications/`
| Class / method | Route | Status |
|---|---|---|
| `CommunicationsController.list/actions/create` | /transactions/:id/communications, /communication-actions | Impl |
| `CommunicationsService.list/actions/create`, `validOutcomes` | | Impl |
| `CreateCommunicationDto` | | Impl |

### 4.12 Public tracking — `src/modules/public-tracking/`
| Class / method | Route | Status |
|---|---|---|
| `PublicTrackingController.track` | POST /public/tracking | Impl |
| `PublicTrackingService.track` | | Impl |
| `PublicRateLimitService.check` | in-memory | Impl / Unverified behind proxy. Exported, but no other module imports it now. |
| `TrackingDto` | | Impl |

### 4.13 Notifications — `src/modules/notifications/`
| Class / method | Route | Status |
|---|---|---|
| `NotificationsController.streamUpdates/list/unreadCount/markAllRead/markRead` | /notifications… | Impl |
| `NotificationsService.list/unreadCount/markRead/markAllRead`, `visibleScope`, `safePayload` | | Impl |
| `NotificationStreamService` (`updates` Subject) | | Impl (no reconnect) |
| `DeadlineNotificationsService.scan` | timer | Impl |
| `createTransactionNotification`, `createStaffNotification` | `notification-writer.ts` | Impl |
| `NotificationQueryDto` | | Impl |

### 4.14 Settings — `src/modules/settings/`
| Class / method | Route | Status |
|---|---|---|
| `SettingsController.list/update` | /settings, /settings/:key | Impl |
| `SettingsService.list/update`, `definitions` (3 keys), `validate` | | Impl |
| `UpdateSettingDto` | | Impl |

### 4.15 Audit — `src/modules/audit/`
| Class / method | Route | Status |
|---|---|---|
| `AuditController.list/detail` | /audit-logs, /audit-logs/:id | Impl |
| `AuditService.list/detail`, `redact`, `sensitiveKey` | | Impl |
| `AuditQueryDto` | | Impl |

### 4.16 Dashboard — `src/modules/dashboard/`
| Class / method | Route | Status |
|---|---|---|
| `DashboardController.summary` | GET /dashboard/summary | Impl |
| `DashboardService.summary`, `shiftDate`, `validDate` | | Impl |
| `DashboardQueryDto` | | Impl |

### 4.17 Reports — `src/modules/reports/`
| Class / method | Route | Status |
|---|---|---|
| `ReportsController.list` | GET /reports | Impl |
| `ReportsService.list` (15 kinds), `shift`, `valid` | | Impl |
| `ReportQueryDto`, `REPORT_KINDS` | | Impl |

## 5. Scripts

| File | Purpose | Status |
|---|---|---|
| `scripts/bootstrap-admin.mjs` | create first ADMIN | Impl |
| `scripts/audit-contract-routes.mjs` | static route ↔ OpenAPI audit | Impl (run at inspection: 0 issues) |
| `scripts/better-auth-schema.config.ts` | Better Auth CLI schema generation config | Impl (dev only) |

## 6. Tests (inventory only; nothing was run)

| File | Count | Covers |
|---|---|---|
| `src/database/projections/projection.spec.ts` | 7 | projection rebuild, durations |
| `test/database/schema.db-spec.ts` | 22 | migrations, constraints, guards, append-only, privileges |
| `test/database/lifecycle.db-spec.ts` | 15 | full lifecycle, deferred invariants |
| `test/database/concurrency.db-spec.ts` | 5 | concurrent connections |
| `test/database/{actions,db,fixtures}.ts` | helpers | DB-level action helpers (not the Nest services) |
| `test/app.e2e-spec.ts` | 1 | `/health/live` |

There are **no unit or e2e tests for the Nest services, guards or controllers**. `test/jest-e2e.json` lacks the `.js` → source `moduleNameMapper` that `jest.config.ts` has, so `npm run test:e2e` may fail to resolve imports (**NOT VERIFIED**, not run).

## 7. Database inventory summary

30 tables, 15 enums, 11 trigger functions, 18 triggers (3 BEFORE INSERT core triggers, 6 deferred invariant constraint triggers, 5 user/department guards of which 1 is deferred, 4 append-only), 1 EXCLUDE constraint, 8 migrations. Details: [DATABASE_DESIGN.md](DATABASE_DESIGN.md).

## 8. Important queries

| Query | Location | Notes |
|---|---|---|
| History-aware scope predicates | `src/common/auth/scope.ts` | correlated EXISTS on assignments / department_visits |
| Admin and elapsed clocks | `src/modules/transactions/transaction-time-sql.ts` | correlated SUM over status_intervals per row |
| Daily counter drift check | `transaction-create.service.ts` | `count(*)` on transactions by owner/submitter + Damascus day |
| Deadline candidates | `deadline-notifications.service.ts` | CTE over all open transactions every 60 s |
| Report CTE | `reports.service.ts` | `visible` CTE + 15 query variants, executed up to 3× per request |
| Dashboard aggregates | `dashboard.service.ts` | 5 queries in one snapshot |
| Public tracking atomic token use | `public-tracking.service.ts` | UPDATE … RETURNING |
