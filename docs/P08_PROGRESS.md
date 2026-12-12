# P08 — Integration / QA (FE-18, BE-17)
Status: OPEN — checkpoint 1 static quality and frontend loading. References: MASAR_COMPLETION_PLAN v2.2, FRONTEND_COMPLETION_PLAN FE-18, BACKEND_COMPLETION_PLAN BE-17, IMPLEMENTATION_PLAN v1.2 §8. Same branch chore/p00-repository-hygiene; owner executes functional acceptance. No server, build, DB, migration, tests or deployment run in this checkpoint.

## Checkpoint 1: source work and evidence
- Dashboard baseline ESLint: 16 errors, 3 warnings. Fixed effect-driven pagination correction (guarded render adjustment when returned page exceeds total), split reusable model/column exports from React components, reset settings forms by revision identity, use RHF useWatch and retain duplicate-submit guard in the actual submit event. No lint suppression. Full dashboard lint and TypeScript passed.
- Citizen baseline: 6 errors, 1 warning. Separate context/provider; component-local cancellable requests scoped to token/revision, no TanStack cache or persistent token storage added; URL stripping retains only invalid-link boolean in history state. Full citizen lint and TypeScript passed. Saved references remain explicit opt-in as previously designed. Browser navigation, refresh and link revocation need manual acceptance.
- Backend baseline: 17 warnings, 0 errors. Explicit allowed DTO field mapping (preserves omitted vs null), strict string env validation, filename control-character filtering without weakening scanner. Final oxlint: 0 warnings / 0 errors, no-emit TypeScript exit 0.
- Shared Cairo font-face moved out of nested Tailwind imports into a direct CSS entrypoint in both apps; source file verified present, only one font-face, no new font asset. Vite asset emission and actual browser font loading not tested.
- Dashboard: 32 page modules lazy-loaded, login eager; permission gates retained, local Suspense and route error boundary with Arabic reload action. No build or browser measurements; bundle-size improvement is not yet verified.
- Route inventory: 34 explicit Dashboard path entries including compatibility redirect and wildcard (plus index); citizen 5 path entries including compatibility route and wildcard (plus index), corresponding to three main screens. OpenAPI draft.18: 113 operations marked implemented-in-source, contract:check passed. This metadata is not proof of each route's runtime behavior. No json-server, MSW, Firebase, Recharts, legacy mock flags or db.json found in inspected runtime manifests/source. No schema change.

## Next source-review checkpoints
- Reconcile concrete HTTP route/method/DTO/response with each OpenAPI operation and caller; inspect unmounted/unused routes and placeholder UI. Check search, filters, sorting, stable page counts; test recovery when filters shrink and out-of-range pages (including report URL pagination).
- Review permission matrix and transaction scopes for all commands, org/admin routes, read-only reports and audit. Review personal data field projection, permission changes, cache clearing and stale responses; verify idle timeout interaction with authenticated polling; review concurrent sign-in/reset, password mutation handling.
- Review transaction event/projection invariants, SQL report field/enum accuracy, daily-limit semantics, elapsed/admin clocks, public tokens, uploads/scanner/size/storage, error envelopes and request IDs. Review report-only filter option permissions. Check no secrets/log leakage; review PWA/static hosting.
- Audit responsive RTL, focus and keyboard, loading/error/empty states, all tables shared pagination, direct links, toast dedupe. Owner verifies browser rendering and font/bundle outputs. No visual acceptance claimed.
- Remaining known blockers/policies: D01/D02/D03/D04/D05/D06/D07/D09/D10 unresolved where previously documented; settings values required; existing indefinite tracking tokens require replacement; type_requirements DELETE grant must be explicitly approved/applied if missing; private storage and ClamAV configuration; backup/restore and production controls. No live environment changes.

## Owner manual acceptance matrix (not executed)
| ID | Scenario | Expected result |
|---|---|---|
| QA-01 | Two concurrent creates with same national ID | One citizen; safe conflict on duplicate |
| QA-02 | Owner/submitter daily limit at Damascus midnight, concurrent creates, authorized override | No overshoot; correct day and audited reason |
| QA-03 | Login/logout, expired session, disabled employee, password change on device A with device B logged in | Both prior sessions revoked; old password rejected; new password works; cache cleared |
| QA-04 | Five roles, direct URLs and HTTP access outside scope, invalid commands and last-admin protection | Server denies unauthorized access; no PII leakage; last admin retained |
| QA-05 | Registration, auto routing, simultaneous receipt, transfer, return, reopen, completion/rejection/cancellation | One current holder; stable tracking number; append-only history and consistent visits/assignments |
| QA-06 | Missing docs: partial/complete upload, review, reject/reupload, resume | Correct transitions and authorization; only valid request tokens work |
| QA-07 | PDF/JPEG/PNG, malformed/oversize/malicious input on isolated scanner, private download | Invalid files rejected; no public file path or unrestricted preview; scanner fail closed |
| QA-08 | External transfer/return and contact attempt; WhatsApp manual open | Correct event/duration; no claim that WhatsApp message was sent |
| QA-09 | Expired/revoked/guessed QR and completion link; citizen browser refresh/back/forward, saved refs | No other citizen data, no token in logs/referrers/query cache; explicit local opt-in only |
| QA-10 | Independently compare dashboard and all reports with known isolated data including reopened/overlapping intervals | Accurate counts and both time clocks; no duplicate intervals; scopes and pagination correct |
| QA-11 | Notifications across users, read/read-all and permission change | Only visible recipient rows; deduplication; no background push |
| QA-12 | Arabic forms, invalid input, offline/timeout, 401/403/404/409/422/429/5xx, keyboard, phone/Desktop, Cairo, navigation | Accessible states and correct messages, no stale data, no blind replay, no charts |
| QA-13 | Build and clean install in separate staging, deep links and asset loading, isolated migration/restore/rollback | Reproducible assets, valid HTTPS, verified restore; no production mutation |
All outcomes remain pending manual/runtime verification. Record build/log evidence, test data, actor/role, actual result and defects before sign-off. P08 remains open; P09 release is not authorized by this checkpoint.
