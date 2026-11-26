# CRM System — Comprehensive Implementation Audit

**Audit date:** 2026-11-21
**Repository:** `C:\CRM-System`, branch `main`
**Scope:** all 21 phases in the supplied plan, current source, schema, migrations, tests, deployment files, local configuration metadata, and existing Git work. This is an evidence review, not an implementation change.

## Executive finding

This is a functioning CRM foundation with substantial authentication, organisation, RBAC, Inbox, Sales, contract and Treasury code. The requested plan is **not complete end to end**. Operations, Translation, Finance, Ads and Reports are still placeholder pages with no corresponding workflow routes. Meta channel code exists, but the current local configuration is `META_MODE=mock`, required Meta configuration is absent, and the latest Meta migration is pending against the configured development database. Therefore real Meta delivery is blocked and must not be treated as verified.

Overall phase completion estimate: **61%** (unweighted average of the phase-level estimates below; estimates reflect requirements present and verified by source or safe checks, not story points). The current project has no verified live Meta workflow, no verified production deployment, and no destructive integration-test results from the configured local database.

### Status summary

| Phase | Name | Status | Estimate |
|---:|---|---|---:|
| 1 | Project Foundation | PARTIAL | 70% |
| 2 | Database Design | PARTIAL | 85% |
| 3 | Backend Foundation | PARTIAL | 75% |
| 4 | Frontend Foundation | PARTIAL | 85% |
| 5 | Authentication & Session Management | PARTIAL | 90% |
| 6 | Departments, Teams & Users | PARTIAL | 85% |
| 7 | Roles, Permissions & Data Security | PARTIAL | 88% |
| 8 | WhatsApp & Facebook Integration | BLOCKED | 70% |
| 9 | Unified Inbox | PARTIAL | 85% |
| 10 | Conversation Assignment & Lead Management | PARTIAL | 88% |
| 11 | CRM & Sales | PARTIAL | 90% |
| 12 | Payments & Cashier / Treasury | PARTIAL | 78% |
| 13 | Operations | MISSING | 5% |
| 14 | Translation | MISSING | 10% |
| 15 | Finance & Commissions | PARTIAL | 25% |
| 16 | Ads & Marketing | PARTIAL | 25% |
| 17 | Notifications & SLA | PARTIAL | 48% |
| 18 | Dashboards & Analytics | PARTIAL | 45% |
| 19 | Search, Audit Logs & Settings | PARTIAL | 60% |
| 20 | Testing, Security & Performance | PARTIAL | 55% |
| 21 | Production Deployment | PARTIAL | 25% |

The status vocabulary is used as requested. `UNVERIFIED` is used at requirement level where implementation exists but safe runtime evidence does not. `EXTERNAL ACTION REQUIRED` is used for Meta or hosting work that cannot be done from this repository.

## Architecture and execution paths

- **Monorepo:** npm workspaces `apps/*`; the actual apps are `apps/api` and `apps/web`. There is no `packages/shared` directory/package. Root `package.json` nevertheless invokes `npm run build -w packages/shared`, so the root build script references a missing workspace.
- **Frontend:** React 18, TypeScript, Vite, React Router, TanStack Query and a local UI kit. `apps/web/src/App.tsx` lazy-loads pages, protects routes with the effective permissions returned by `/api/auth/me`, and still routes Operations, Translation, Finance, Ads and Reports to a `Soon` placeholder. `Layout.tsx` controls permission-aware navigation.
- **Backend:** Node.js/Express/TypeScript modular monolith. `apps/api/src/app.ts` configures middleware and mounts auth, organisation, RBAC, Channels, Notifications, Reassignment, Payments, Inbox and Sales routers. `middleware/http.ts` provides authentication, permission checks, Zod validation and common error handling.
- **Persistence:** PostgreSQL + Prisma 7, one schema at `apps/api/prisma/schema.prisma`. Current migrations are initial schema, Treasury, and Meta durable webhook processing. The configured database is PostgreSQL `crm` on localhost port `5433`; `npx prisma migrate status` reported three migrations and one unapplied migration (`20261120000000_meta_webhook_durable_processing`). No migration was applied during this audit.
- **Jobs/realtime:** `common/queue.ts` is an in-process retry/backoff/dead-letter queue. Socket.IO authenticates with access tokens, joins user/team/admin rooms, and publishes scoped event identifiers. Redis is present in Docker Compose but unused by the queue; `/health/redis` explicitly says not configured.
- **Storage/email:** `common/storage.ts` writes private files with random keys and serves signed, short-lived media URLs through the API. It is local-filesystem only; production object storage is not wired. `common/mailer.ts` uses SMTP only when configured; Mailpit is a local Docker service.
- **Configuration:** `.env` is ignored and was inspected only for key presence and nonsecret operational settings. It currently reports `NODE_ENV=development`, `META_MODE=mock`, no `META_APP_ID`, no `META_WEBHOOK_URL`, and no configured Meta app secret or verify token. Secret values were not read into the report. `apps/api/.env.example` has Meta placeholders and Graph version `v27.0`.
- **Execution flow:** browser request → typed API helper → Express route → `authenticate` loads fresh actor/permissions → route permission/resource scope → Prisma/service/transaction → audit/event → response/socket. Incoming Meta POST → raw body capture → app-secret signature check → unique `WebhookEvent` → queue/recovery scan → provider parser → idempotent conversation/message/Lead persistence → assignment/notification/socket.

## Git and existing work preservation

- Current branch: `main`.
- Recent commits visible locally: `486460c Fix CI environment variables for tests`; `340f5be Initial CRM project setup`.
- The working tree already contains substantial uncommitted work. This audit did not revert or overwrite it. The current diff includes Security changes (`security-config.ts`, auth config/routes/seed/tests); Treasury/payment work (new payments route/page/tests, Treasury migration, RBAC, sales integration, contract form, layout/app); Meta setup/webhook changes; and Docker/package-lock updates. Some files such as `schema.prisma`, `config.ts`, `App.tsx`, `Layout.tsx`, and `dict.ts` contain overlapping work from those areas.
- `.env` is ignored and was not changed. No commit, branch change, seed, migration, reset, or database write was performed.

## Phase-by-phase findings

### Phase 1 — Project Foundation

**Status: PARTIAL — 70%.**

- **Implemented:** npm workspaces for `apps/*`; API and web packages use TypeScript; Zod configuration validation; PostgreSQL/Prisma; Docker Compose for PostgreSQL, Redis and Mailpit; `/health` and `/health/db`; pino request logging and request IDs; ESLint/Prettier/EditorConfig; GitHub Actions file.
- **Incomplete/broken:** root build script references missing `packages/shared`; the root workspace glob does not include a shared package. `/health/redis` reports `not_configured`. No Husky/lint-staged hooks are present. Docker is a local dependency stack, not an application image or production deployment.
- **External/runtime:** actual Docker service health and browser visual quality were not tested in this audit.
- **Evidence:** `package.json`, `apps/api/package.json`, `apps/web/package.json`, `apps/api/src/app.ts`, `apps/api/src/common/config.ts`, `apps/api/src/common/logger.ts`, `docker/docker-compose.yml`, `.github/workflows/ci.yml`, `.editorconfig`, `eslint.config.js`.
- **Tests:** no phase-specific foundation test. API typecheck passed in this session; web test/build limitations are recorded in Phase 20.
- **Dependencies/next:** settle the root build/shared-package mismatch and repair CI YAML before using those scripts as acceptance gates. Then decide whether shared types are required or remove the stale script/reference.

### Phase 2 — Database Design

**Status: PARTIAL — 85%.**

- **Implemented:** Prisma schema has the CRM and future-module models, relations, Decimal monetary fields, encrypted/hashed phone fields, histories, indexes and uniqueness constraints. `Contract.fileId` is unique (at most one contract per file); Customer has many files; CustomerFile has an optional Conversation and no unique conversation constraint. Conversation is unique by channel account/contact; Lead is unique by conversation; Message is unique by conversation/external message ID; WebhookEvent event key is unique.
- **Migration state:** `20260101000000_init` and `20261119000000_treasury_payments` are applied to the currently configured development DB according to `prisma migrate status`; `20261120000000_meta_webhook_durable_processing` is pending. The pending migration adds `WebhookEvent.processingAt`, an index, and `ChannelAccount.webhookSubscriptionConfirmedAt`. Schema validation passed. Prisma migrate status does not prove general schema drift is absent.
- **Integrity concern:** API prevents another open CustomerFile for the same conversation using a read/check inside a transaction, but schema has no unique/partial constraint and the check does not lock the conversation. Two concurrent creates can race. Historical closed files are allowed, consistent with customer-many-files behavior.
- **Evidence:** `apps/api/prisma/schema.prisma`; `apps/api/prisma/migrations/20260101000000_init/`; `apps/api/prisma/migrations/20261119000000_treasury_payments/`; `apps/api/prisma/migrations/20261120000000_meta_webhook_durable_processing/`; `docs/DATABASE.md`.
- **Tests:** schema validation passed; migration status was read-only. No migration was applied and no reset was run.
- **Dependencies/next:** Meta runtime depends on applying the pending migration after explicit approval and a backup/check. Investigate file-creation concurrency and verify production DB migration state separately.

### Phase 3 — Backend Foundation

**Status: PARTIAL — 75%.**

- **Implemented:** Express middleware, response envelope, error classes, Zod validation, pagination, rate limiting, audit/settings services, transaction helper, local private storage with signed URLs, Socket.IO auth/scoping, phone privacy utilities, and queue retry/backoff/dead-letter behavior.
- **Partial:** queue is process-local, no Redis/BullMQ transport or distributed job execution; file storage is local only; no generated OpenAPI UI; no shared API type package. Webhook persistence/recovery adds a database scan but does not make the queue distributed.
- **Unverified:** production mail, storage, proxy/TLS, CORS, and multi-instance behavior are not exercised.
- **Evidence:** `apps/api/src/app.ts`, `common/{response,errors,logger,queue,storage,settings,audit,prisma,phone}.ts`, `middleware/{http,pagination}.ts`, `realtime/socket.ts`.
- **Tests:** covered indirectly by app tests, most of which reset DB; no separate backend foundation suite.
- **Dependencies/next:** address deployment transport/storage before multi-instance deployment; add generated API contract only if product/dev workflows need it.

### Phase 4 — Frontend Foundation

**Status: PARTIAL — 85%.**

- **Implemented:** React/Vite, lazy route loading, protected routes and 403/404 views, permission-aware navigation, English/Arabic dictionaries, RTL/LTR handling, local UI kit, typed API helper, React Query, theme support and responsive layout.
- **Partial:** “every string”/visual parity and real-browser usability are not fully verified. Operations, Translation, Finance, Ads and Reports are placeholders. Web tests currently fail before executing because `@testing-library/dom` is unavailable; `npm run build` type-checks test files and reports missing `fireEvent`, `screen`, `within` exports plus an implicit `any` in the existing test code. The Vite bundle itself passed previously.
- **Evidence:** `apps/web/src/App.tsx`, `components/Layout.tsx`, `components/ui.tsx`, `lib/{api,auth,i18n,dict,theme,socket}.tsx`, `styles.css`, all files in `pages/`.
- **Tests:** `npm test` in `apps/web` was run safely: both suites failed at module load (`Cannot find module '@testing-library/dom'`), so zero web tests executed.
- **Dependencies/next:** resolve frontend test dependency/types in an approved dependency task; perform browser review after workflows are implemented.

### Phase 5 — Authentication & Session Management

**Status: PARTIAL — 90%.**

- **Implemented:** password login with lockout, short-lived access JWT, rotating HttpOnly refresh cookie and reuse detection, logout/logout-all, invitation accept/resend/revoke, forgot/reset password, change password, session revocation on password reset/change and disabled-user kill switch. Production guard rejects missing/default Super Admin password at startup and seed. Reset now marks all unused reset tokens for the user as used in the same transaction that changes the password and revokes refresh sessions.
- **Security review:** `/reset-password` uses a hashed one-time token and atomically updates password, all outstanding reset tokens and sessions. Production cookie flags are secure/strict. Reset audit is recorded. These behaviors are supported by source and database-free config tests; full integration behavior is not reverified against an isolated DB in this audit.
- **Evidence:** `apps/api/src/modules/auth/auth.routes.ts` (`/refresh`, `/reset-password`, `killUserSessions`), `apps/api/src/common/{config,security-config}.ts`, `apps/api/src/seed/base.ts`, `apps/web/src/pages/AuthPages.tsx`, `apps/web/src/lib/auth.tsx`, `apps/api/tests/{auth,config-security}.test.ts`.
- **Tests:** config-security tests passed (3); auth integration tests contain `beforeEach(resetDb)` and were not run locally.
- **Dependencies/next:** run auth integration tests only with isolated `crm_test` configuration. Review password-reset concurrency/token consumption under concurrent requests.

### Phase 6 — Departments, Teams & Users

**Status: PARTIAL — 85%.**

- **Implemented:** department/team CRUD and deactivation, leader assignment, invitations, user enable/disable/move, membership histories, pending-work reporting and UI. Team size has no member-count limit; `maxOpenChats` caps assignment load, not team membership. Team Leader team creation pins the department to their own; account creation pins the leader to their current team/department; role assignment prevents handing out permissions the actor lacks and blocks administrative roles.
- **Partial/risk:** backend enforces many constraints in route handlers, but some user/team mutation routes need continued route-by-route authorization matrix review. `team.leader.assign` is treated as a broad permission; its safe use depends on not granting it to Team Leaders. The default Sales Team Leader role does not have it.
- **Evidence:** `apps/api/src/modules/org/org.routes.ts`; `modules/rbac/permissions.ts`; `pages/{Departments,Teams,Users}.tsx`; `components/ReassignWizard.tsx`.
- **Tests:** `org.test.ts` and related tests exist but call `resetDb`; not run in this audit. CI declares a separate `crm_test` service but actual CI run status is unavailable.
- **Dependencies/next:** run org/RBAC integration suite against isolated DB and add explicit leader cross-department/privilege-escalation assertions.

### Phase 7 — Roles, Permissions & Data Security

**Status: PARTIAL — 88%.**

- **Implemented:** permission catalog and editable system/custom roles; effective role permissions plus expiring per-user ALLOW/DENY overrides; centralized `scopeWhere` for own/team/department/all; 404 for out-of-scope resources; phone reveal/masking policy; route guards on frontend and backend; permissions delivered through `/auth/me`. Treasury permission keys are present and assigned to the default Treasury Employee role without granting all employee roles Treasury access.
- **Partial:** documentation states the route × role authorization matrix test is not exhaustive. Each future module needs server-side resource-scope checks, not only route-level permission checks. `requirePermission` is any-of semantics; broad legacy `payment.confirm` is accepted as an alternative on some Treasury routes, so custom roles must be reviewed carefully.
- **Evidence:** `modules/rbac/{permissions,policy,rbac.routes}.ts`, `middleware/http.ts`, `modules/{sales,inbox,payments,channels}/*.routes.ts`, `apps/web/src/App.tsx`, `Layout.tsx`, `tests/rbac.test.ts`.
- **Tests:** policy/security integration tests use resetDb and were not run; safe config tests passed. No exhaustive all-routes matrix result available.
- **Dependencies/next:** complete automated permission/resource-scope matrix; review every OR-permission route and prove Sales sees only in-scope payments/files.

### Phase 8 — WhatsApp & Facebook Integration

**Status: BLOCKED — 70%.**

#### Implemented in the CRM

- `providers.ts` implements WhatsApp Cloud API and Messenger send text/media, WhatsApp template send/listing, Messenger profile name lookup, download media and parsing of inbound messages/statuses.
- `app.ts` captures raw JSON body. `verifySignature` validates `X-Hub-Signature-256` using the app secret. `GET /webhooks/meta` verifies the token and returns `hub.challenge`; `POST /webhooks/meta` routes `whatsapp_business_account` and `page` payloads. Legacy `/webhooks/whatsapp` and `/webhooks/messenger` POST routes remain.
- The handler persists unique event hashes, message IDs are unique per conversation, and inbound conversation identity is unique by account/contact. Lead upsert repairs a previously partial conversation/Lead write. Webhook processing claims event rows, retries in-process, and scans for received/stale events. Channel token fields are encrypted and DTOs return only token-presence booleans.
- Channel management is behind `channel.manage`. Health checks make Graph calls only in live mode; Messenger can subscribe Page messages; WhatsApp webhook subscription is manually confirmed. Send failures can mark a channel `NEEDS_ATTENTION`; failed events have retry UI/API.
- WhatsApp inbound phone hashes can associate a matching same-team Customer. Messenger Page events normally provide a PSID but no CRM phone, so automatic identity matching is not assured. Cross-channel merge exists as a leader action elsewhere.

#### Blocking/unverified

- Local `.env` reports mock mode and lacks Meta App ID, App Secret, verify token, and callback URL. No actual Business Portfolio, WABA, phone, Page, live token or subscription was verified. No real Meta messages were sent or received.
- The pending migration adds fields used by the current webhook poller/channel health implementation. The configured development DB is behind it. Do not run the new implementation against that DB as if it were ready; the affected queries can fail until migration state is resolved.
- No OAuth/Embedded Signup. Administrator must provision tokens and assets externally. WhatsApp Webhooks object/field setup is not API-writable per Meta docs; WhatsApp messages subscription requires App Dashboard setup. Existing `docs/META_SETUP.md` is stale: it lists separate callback URLs, while current code exposes one shared `/webhooks/meta` callback.
- Queue remains in-process; polling/recovery is database-backed but production multi-instance behavior and crash recovery were not integration-tested.
- `Conversation`/Lead/Message processing spans multiple transactions. Lead creation is repairable/idempotent, but conversation/message/assignment/notification failure boundaries need isolated integration and concurrency testing.
- Media is copied into local storage, but private-storage retention, Meta media URL expiry, media-download retries, and production storage were not verified.

#### External requirements and evidence

- Set `META_MODE=live`, `META_APP_ID`, `META_APP_SECRET`, `META_VERIFY_TOKEN`, `META_WEBHOOK_URL=https://<public-api-host>/webhooks/meta`, and an approved `META_GRAPH_VERSION`; provision encrypted per-channel access tokens/IDs through Channels UI. Secret values must remain in secure configuration, not reports.
- In Meta, associate the Developer App, Business Portfolio, WABA/phone, and Facebook Page; grant required WhatsApp/Messenger permissions; configure callback and subscriptions; make app live and satisfy review/business verification requirements for the intended use.
- Current source: `apps/api/src/modules/channels/{providers,channels.routes,conversation.service}.ts`, `apps/api/src/app.ts`, `apps/web/src/pages/Channels.tsx`, `apps/api/src/common/{config,crypto,queue,storage}.ts`, schema `ChannelAccount`, `Conversation`, `Message`, `Lead`, `WebhookEvent`; pending migration `20261120000000_meta_webhook_durable_processing`.
- Safe tests: `unit.test.ts` contains signature/parser/routing unit tests; 15 passed. `inbox.test.ts` contains webhook handshake, invalid signature, duplicate event/message and Lead tests but calls `resetDb()` before each test. Those integration tests were not run here. Real-message tests require external setup and an HTTPS-accessible deployment/tunnel.

### Phase 9 — Unified Inbox

**Status: PARTIAL — 85%.**

- **Implemented:** conversation filters/search/pagination, message history, outbound text/media/templates, attachments, internal notes in a separate table, read/unread, statuses, qualification, manual assignment/history, help request to leader, presence board and socket events.
- **Missing:** typing indicator and reactions are absent from source and called out in `docs/PHASES_CHECKLIST.md`. Full real-time scoping and upload UX have not been browser-verified. WebSocket transport is process-local and would need a shared adapter for horizontal scale.
- **Evidence:** `apps/web/src/pages/Inbox.tsx`; `apps/api/src/modules/inbox/{inbox.routes,serializers}.ts`; `channels/conversation.service.ts`; `realtime/socket.ts`; schema `Conversation`, `Message`, `MessageAttachment`, `ConversationNote`, `ConversationAssignmentHistory`, `HelpRequest`.
- **Tests:** `inbox.test.ts` is broad but destructive via `resetDb`; not run. Unit parser tests passed but do not prove persistence, message delivery or socket visibility.
- **Dependencies/next:** first establish Meta; then run Inbox tests on isolated test DB and complete missing typing/reaction scope if required by plan.

### Phase 10 — Conversation Assignment & Lead Management

**Status: PARTIAL — 88%.**

- **Implemented:** inbound conversations create one Lead per conversation; round-robin/least-loaded/manual strategy among online agents and cap; unassigned queue drain on presence; manual assignment history; qualify/bulk qualify; Lead table/board and convert action; customer merge available to leaders.
- **Partial:** assignment algorithm and lead recovery are not safely integration-verified against DB; saved filters are browser local storage rather than server persistence. Lead/assignment notifications depend on currently synchronous in-process queue/events.
- **Evidence:** `apps/api/src/modules/channels/conversation.service.ts` (`ingestMessage`, `autoAssign`, `drainUnassigned`), `modules/sales/sales.routes.ts`, `modules/sales/reassignment.routes.ts`, `modules/inbox/inbox.routes.ts`; `apps/web/src/pages/{Leads,Inbox}.tsx`; schema `Lead`, assignment history.
- **Tests:** `inbox.test.ts`, `sales.test.ts`, `reassignment.test.ts` use `resetDb`; not run. Unit tests verify only parser-level Meta routing.
- **Dependencies/next:** Meta/Inbox prerequisites, then isolated idempotency, assignment fairness, presence and scope tests.

### Phase 11 — CRM & Sales

**Status: PARTIAL — 90%.**

- **Workflow found:** no standalone `POST /customers` or customer-create page. Sales can convert a Lead from Leads page (`POST /leads/:id/convert`), which uses `ensureCustomer`, deduplicating by same-team phone hash when available. Independently, an authorized employee can open a scoped Inbox conversation and use **Create customer file**; the API ensures or links a Customer and creates CustomerFile + Contract + line items in one transaction. Thus file creation can be the customer registration path when the lead was not explicitly converted.
- **Relations:** one Customer can have multiple CustomerFiles (`Customer.files[]`). A CustomerFile can have at most one Contract (`Contract.fileId @unique`). A conversation can have multiple historical files; API blocks another open file at creation but DB has no constraint for one open file.
- **Translation/contract:** Inbox modal has Translation Required checkbox; backend requires positive translation amount when checked. Contract separates `serviceAmount`, `translationRequired`, `translationAmount`, `totalAmount`, and SERVICE/TRANSLATION line items. Edits use `computeContract`, row lock and price history. UI and API create file/contract atomically.
- **Limitations:** standalone customer registration is not implemented; file creation is conversation-bound. CustomerFile open-per-conversation uniqueness is application-level and race-prone. User-entered current-file payment amount is not a direct payment record; payment proof/receipt flow is in Treasury.
- **Evidence:** `apps/web/src/pages/{Leads,Inbox,Files,Customers,CustomerDetail}.tsx`, `components/ContractForm.tsx`; `apps/api/src/modules/sales/{sales.routes,customers.service,contract-math}.ts`; schema `Lead`, `Customer`, `CustomerFile`, `Contract`, `ContractLineItem`, `Sequence`.
- **Tests:** sales tests cover conversion/file/contract behaviors but call `resetDb`; not run locally. Pure contract-math tests passed as part of safe 15 unit tests.
- **Dependencies/next:** stable incoming lead/customer flow depends on Phase 8/9. Add DB-level concurrent open-file protection if one-open-file is a hard invariant.

### Phase 12 — Payments & Cashier / Treasury

**Status: PARTIAL — 78%.**

- **Implemented:** payment requests link to a file/contract; request amounts positive and bounded to contract remaining at creation; sales scope enforced for requests; treasury review/rejection; full/partial receipt with account/method/date/reference/notes/proof; transactional receipt processing locks Contract, PaymentRequest, TreasuryAccount; expected version prevents stale confirmation; currencies must match; overpayment/duplicate reference protections; confirmed receipt updates contract and file classification; account balances and summary derive from confirmed payments grouped by account/currency; inactive accounts cannot accept receipts; account deactivate preserves history; audit and lifecycle events are written; no direct balance mutation route.
- **Permissions:** default Treasury Employee has view/review/receipt/transactions/reports, but not account create. Super Admin has all. Sales has request permissions and file scope. Some endpoints accept legacy `payment.confirm` as a broad alternative, which should remain tightly assigned.
- **Gaps/risks:** request creation does not subtract existing pending/open requested amounts, so multiple requests can cumulatively exceed the then-current remaining balance (receipt confirmation still blocks actual overpayment). Legacy `/files/:id/payment-request` remains alongside `/payments/requests`, enabling duplicate requests. UI request filters are narrower than API filters; full date/currency/method/customer filter set is not present for requests. No separate expenses/outgoing transaction, opening balance or transfer workflow. Transaction history represents confirmed Payment rows, not a separate immutable ledger model. Commission workflows/reports remain absent.
- **Migration:** Treasury migration `20261119000000_treasury_payments` is applied to configured DB. Meta migration remains pending.
- **Evidence:** `apps/api/src/modules/payments/payments.routes.ts`, `sales.routes.ts`, `apps/web/src/pages/Payments.tsx`, `App.tsx`, `Layout.tsx`, `rbac/permissions.ts`; schema `PaymentRequest`, `Payment`, `TreasuryAccount`, `PaymentProof`, `TreasuryReview`, `Contract`; migration directory above.
- **Tests:** `payments.test.ts` covers account/permissions/receipts/partial/overpayment/currency/concurrency/audit paths, but calls `resetDb`; not run. Prior test suite report does not constitute a current DB-backed execution.
- **Dependencies/next:** after migration/test DB readiness, resolve duplicate request semantics and add focused isolated tests for pending-request aggregation, account scope, concurrency, proof rollback and reports.

### Phase 13 — Operations

**Status: MISSING — 5%.**

- **Present only:** schema models `OperationsTransfer`, `DocumentRequirement`, `OperationsSubmission`, `OperationsOutcome`; file status enum/state transition map; Sales can add a translation line while a file is with operations; documents can be uploaded to a file.
- **Missing:** no operations route/service, assignment dashboard, document review, submission/outcome action API, completion record, full operational task workflow, or usable Operations page. `/operations` renders `Soon`.
- **Evidence:** schema models above; `sales/contract-math.ts` `FILE_TRANSITIONS`; `sales.routes.ts` document upload and translation line routes; `App.tsx` placeholder.
- **Tests:** no operations workflow tests.
- **Dependencies/next:** after Phase 11 file/contract and Phase 12 eligibility rules, implement operations assignment, checklist/review/submission/outcome and audit/reassignment.

### Phase 14 — Translation

**Status: MISSING — 10%.**

- **Present only:** `TranslationRequest`, `TranslationDocument`, document/status enums, `CustomerFile.translatorId`, and `WAITING_TRANSLATION` state. Contract checkbox and separate fee exist in Phase 11.
- **Missing:** request creation when translation is selected, no-request behavior when unchecked, translator queue/assignment, original upload, translated document workflow, review/delivery/closure APIs and UI. `/translation` renders `Soon`.
- **Evidence:** schema `TranslationRequest`, `TranslationDocument`, `DocumentRequirement`, `apps/web/src/components/ContractForm.tsx`, `App.tsx`; search of `apps/api/src/modules` shows no translation route/service.
- **Tests:** none for translation workflow.
- **Dependencies/next:** depends on contract and operations document model. Build an idempotent translation request trigger and translator workflow; test both checked and unchecked contracts.

### Phase 15 — Finance & Commissions

**Status: PARTIAL — 25%.**

- **Implemented:** Decimal contract math; `computeContract().commissionBase` returns service amount only; sales/file and payments DTOs expose service-based commission base. Translation stays separately itemized. Existing unit test verifies 10% of 10,000 is 1,000 when translation is 1,000.
- **Present only:** `Revenue`, `ExpenseCategory`, `Expense`, `CommissionRule`, `CommissionEntry` schema models and finance permission keys.
- **Missing:** finance/commission APIs, commission accrual calculation from rules, approval/payment process, expense/revenue workflow, financial reports, Finance page (placeholder), coverage that every commission/report path excludes translation. No persisted `CommissionEntry` writer found.
- **Evidence:** `sales/contract-math.ts`, `sales.routes.ts`, `payments.routes.ts`; schema finance/commission models; `rbac/permissions.ts`; `App.tsx`.
- **Tests:** pure contract math passes; no commission posting/report tests.
- **Dependencies/next:** operations and confirmed revenue/payment data are upstream; define commission base and accrual timing before implementing ledger/report APIs.

### Phase 16 — Ads & Marketing

**Status: PARTIAL — 25%.**

- **Implemented:** schema `AdCampaign`, `AdSpend`, campaign/referral IDs on Lead; inbound Meta referral parser may associate a matching campaign ID. Ads role/permission and route entry exist.
- **Missing:** no campaign CRUD, budget/spend recording, Facebook Page/company ad management, marketing API sync, performance analytics, or Ads UI beyond `Soon`.
- **Evidence:** `providers.ts` referral parsing; `conversation.service.ts` Lead campaign association; schema `AdCampaign`, `AdSpend`; `rbac/permissions.ts`; `App.tsx`.
- **Tests:** no campaign/attribution workflow tests.
- **Dependencies/next:** define internal/manual campaign scope first; Meta Marketing API spend sync is external integration and separate from messaging webhooks.

### Phase 17 — Notifications & SLA

**Status: PARTIAL — 48%.**

- **Implemented:** persisted in-app notifications, unread APIs, Socket.IO notification event, invitation/password-reset email paths, conversation assignment/new-message/help notifications, follow-up tasks, HelpRequest and SlaTimer rows for help SLA.
- **Missing:** no SLA timer scheduler/worker was found; `SlaTimer` is created/resolved for help but nothing scans due timers, sends reminders, escalates overdue timers, or executes automatic operations forwarding. SMTP is optional and local Mailpit is only a dev service. No email delivery/production SMTP proof.
- **Evidence:** `modules/notifications/notifications.ts`, `common/mailer.ts`, `modules/inbox/inbox.routes.ts`, `modules/sales/sales.routes.ts` task routes, schema `Notification`, `SlaTimer`, `FollowUpTask`, `HelpRequest`, `apps/web/src/pages/Tasks.tsx`.
- **Tests:** notification behavior covered only through DB-bound tests; no SLA scheduler tests.
- **Dependencies/next:** implement durable scheduled work (likely Redis/BullMQ or DB polling with concurrency control) after job infrastructure decision; add email and overdue alert tests.

### Phase 18 — Dashboards & Analytics

**Status: PARTIAL — 45%.**

- **Implemented:** role-aware home dashboard queries unread conversations, new leads, files, overdue tasks, presence, users, teams and channel status; simple file-classification counts; Treasury summary shows per-currency totals, accounts, request counts and recent confirmed receipts.
- **Missing:** no dedicated Reports UI/API (`/reports` is `Soon`); no actual sales/finance/commission/ad/team performance reports or robust date-filtered analytics. Dashboard counters query at most 100 rows and report a `+` if a next cursor exists; file classification chart counts only that first page, not the full population.
- **Evidence:** `apps/web/src/pages/{Dashboard,Payments}.tsx`; `apps/api/src/modules/payments/payments.routes.ts` `/summary`; Inbox presence endpoint; `App.tsx` Reports placeholder.
- **Tests:** no analytics correctness tests; integration tests are destructive.
- **Dependencies/next:** implement aggregate endpoints with explicit access scope, currency separation and time windows; verify against seeded isolated fixtures.

### Phase 19 — Search, Audit Logs & Settings

**Status: PARTIAL — 60%.**

- **Implemented:** per-module search for Inbox, customers, files, users and payment requests/transactions; HMAC phone hash search; audit service/table and Audit page/API; settings read/write with permission; department, role and permission configuration.
- **Missing:** no cross-module global search; no full audit activity timeline for each entity, nor all CRUD paths consistently audited. Several simple paths (e.g. task creation/completion, notification reads) are not audited, which may be acceptable but must be specified. User-level override routes are audited on set/remove; verification of every sensitive action is incomplete.
- **Evidence:** `modules/system/system.routes.ts`, `common/audit.ts`, `modules/{sales,inbox,org,rbac,payments,channels}/*.ts`, `apps/web/src/pages/{Audit,Settings}.tsx`, schema `AuditLog`, `SystemSetting`.
- **Tests:** audit assertions in several DB-bound tests; no full audit event catalog test.
- **Dependencies/next:** define audit coverage catalog and retention/privacy policy; then global search with resource-level access and safe phone output.

### Phase 20 — Testing, Security & Performance

**Status: PARTIAL — 55%.**

- **Security implemented:** password guard/reset invalidation, fresh actor load per request, route permissions, data scopes, phone encryption/masking, short-lived signed file links, upload limits/MIME allowlists, raw webhook signature verification, token encryption, safe production errors, audit service and financial row locks.
- **Tests present:** API auth, org, RBAC, sales, inbox, realtime, reassignment, payments, extras, unit, config-security; web App/DataTable tests. All database API test files invoke `resetDb()` in `beforeEach`; `tests/helpers.ts` truncates all public tables. Do not point those tests at the configured dev database. CI YAML describes a separate `crm_test` PostgreSQL service and migrates that DB before tests, but no CI result was checked.
- **Tests actually run for this audit:** API `typecheck` passed; `unit.test.ts` + `config-security.test.ts` passed (18 tests) with a dummy unreachable DB URL and no DB client helper imported. One initial test invocation failed because its temporary ENCRYPTION_KEY was malformed; corrected invocation passed. Web `npm test` failed during import because `@testing-library/dom` is missing; zero tests executed. Prior current-session Vite bundle succeeded; `npm run build` failed on existing TS test typing errors (`App.test.tsx`, `DataTable.test.tsx`).
- **Performance gaps:** process-local queue, no load tests, no measured query plan/perf testing; some endpoints aggregate without explicit bounded date/tenant ranges, and dashboard list sampling can misstate metrics.
- **Evidence:** `apps/api/tests/*`, `apps/web/src/**/*.test.tsx`, `.github/workflows/ci.yml`, `tests/helpers.ts`, auth/RBAC/storage/channels/payments code.
- **Next:** repair frontend test dependencies/types in an authorized code task; create/verify isolated local test DB before running API integration tests; expand authorization, concurrency, financial, Meta and security coverage; add load/performance baselines.

### Phase 21 — Production Deployment

**Status: PARTIAL — 25%.**

- **Implemented:** local Docker Compose PostgreSQL/Redis/Mailpit; production config rejects default Super Admin password/JWT access secret and requires live Meta config/HTTPS callback; API/web build scripts exist; CI workflow attempts test database setup.
- **Missing/unverified:** no API/web production Dockerfiles, hosting manifests, deployment/release workflow, production database backup/restore plan, migration approval process, production storage driver, distributed queue/socket adapter, secret-manager integration, monitoring/alerting, TLS/public webhook proof, or deployment environment validation. No production deployment was tested. The CI YAML is malformed: root-level `env:` interrupts the `jobs.test` mapping, while `steps:` is indented beneath that root env block. It must be repaired before relying on CI.
- **Evidence:** `docker/docker-compose.yml`, `.github/workflows/ci.yml`, `apps/api/src/common/config.ts`, `.env.example`, package scripts.
- **Tests:** no deployment or container build test executed.
- **Dependencies/next:** settle hosting, DB, secrets, storage, Redis/BullMQ and CI; deploy staging, apply reviewed migrations only with approval, then exercise real Meta webhooks and rollback/restore.

## End-to-end business workflow verification

### Customer acquisition → Lead → Customer

1. Meta webhook reaches `webhookRouter` only if HTTPS callback, verify token, app secret signature and channel account are configured. Current local setup is mock, and DB schema is behind the pending migration.
2. `parseWhatsApp` / `parseMessenger` normalize payloads. `ingestMessage` creates/finds Conversation by channel account + external contact, persists idempotent Message, repairs/creates one Lead per Conversation and calls `autoAssign`. The team comes from ChannelAccount; online assignment strategy is from Team.
3. Leads UI allows status/qualification and **Convert to customer**. `POST /leads/:id/convert` calls `ensureCustomer`; conversion scopes lead by actor and links Customer to Conversation.
4. Standalone customer creation is not present. The supported alternative is **Create customer file** from an authorized Inbox conversation; that path `ensureCustomer`s and creates the Customer if absent.

**Critical prerequisite:** Meta phase is not ready. Do not test later customer/file/Treasury workflow as requested until real or approved Meta-test-number delivery is verified. Unit payload parsing is not an end-to-end pass.

### Customer File + Contract

- Inbox `Create customer file` modal submits `/api/files` with conversation, service type, service price, optional customer fields, translation checkbox and fee.
- In one transaction the API ensures Customer, allocates `CF-YYYY-NNNNNN`, creates CustomerFile, creates Contract, creates SERVICE and optional TRANSLATION lines, records assignment/lifecycle/audit, and marks linked Lead converted.
- Customer → many files. File → zero-or-one contract in schema; the UI path creates one together. The API prevents another *open* file for same conversation but this is not DB-enforced and may race.
- Contract total = service + translation; `computeContract.commissionBase = service`. Contract edits use row locking, preserve operational translation lines, update pricing history, and require reason after submission.

### Payment collection

- Sales can use file-level **Send payment details** (`POST /files/:id/payment-request`), which sends configured WhatsApp text and creates a request, or create a request in Payments (`POST /payments/requests`). These parallel routes have no unified duplicate/open-request prevention.
- Treasury with request-review/receipt permissions can reject with reason or record full/partial receipt. API serializes contract/request/account updates, validates active/currency/amount/version and optional transaction reference; confirmed receipt and contract/file balance update are transactional. `Payment.status=CONFIRMED` rows are the source for Treasury balances; currency totals are grouped.
- **Confirmed issue:** payment request creation subtracts confirmed receipts from contract total but not existing outstanding requests, so several pending requests can over-request the collectible balance. Actual receipts remain capped against contract and request remaining.
- `payments.test.ts` contains substantial workflow/concurrency tests but is destructive locally due `resetDb()` and was not executed against a dedicated local test database.

### Operations → Translation → delivery

The schema has operation and translation data models and the status enum has workflow states, but no Operations or Translation routes/pages implement assignment/review/submission/translation/delivery. The Files page can upload documents and Operations permission can add a translation fee line; these are supporting actions, not the required workflow. No automatic translation request creation/no-request branch exists.

### Finance / commission rule

- **Verified implemented math:** `computeContract` separates service/translation and sets commissionBase to service; the contract response and Payments DTO also expose service amount as commission base. The pure test checks 10% of 10,000 = 1,000 while total is 11,000.
- **Not implemented:** no `CommissionEntry` writer, commission approval/payment, Finance API/UI, or reports. Therefore translation exclusion in future ledger/report calculation paths is **not yet verifiable end-to-end**. Do not infer compliance from the model or display field alone.

## Meta integration readiness in detail

| Check | WhatsApp | Messenger |
|---|---|---|
| Provider/parser/send implementation | Implemented in source; untested live | Implemented in source; untested live |
| Shared webhook callback | `/webhooks/meta` dispatch by object | `/webhooks/meta` dispatch by object |
| Signature / verify handshake | Raw-body HMAC-SHA256 and GET token/challenge source present | Same shared handlers |
| Asset identifiers | Phone Number ID + WABA ID fields/UI; actual asset not verified | Page ID field/UI; actual Page not verified |
| Access-token storage | Encrypted database field; local token absent | Encrypted database field; local token absent |
| App ID/secret/verify token/callback | Local missing | Local missing |
| App field subscription | Meta Dashboard required; manual confirmation UI | Page/app `messages` health checks, Page subscribe action |
| Event idempotence | Event hash + unique message ID/conversation | Same |
| Conversation/Lead path | Implemented; no safe DB E2E result | Implemented; no safe DB E2E result |
| Migration/runtime DB | Blocked by pending Meta migration | Blocked by pending Meta migration |
| Actual Meta Business connection | Not verified; local `mock` | Not verified; local `mock` |

Current Meta-specific migration is pending and must remain unapplied until explicitly authorized. The schema has `processingAt` and `webhookSubscriptionConfirmedAt`; the configured DB does not yet have those columns. The read-only migration check is evidence of deployment status, not permission to apply it.

## Critical confirmed issues and risks

1. **Meta runtime blocked by pending migration.** Current code queries/writes the newly modeled webhook/channel fields; the configured DB lacks them. Do not represent live event handling as verified.
2. **Meta configuration is mock and incomplete.** No real App ID, App Secret, verify token, callback, WABA/Page token or subscription is configured locally; external Meta actions remain.
3. **CI workflow YAML has invalid structure.** `env:` is at root between `jobs.test.services` and `jobs.test.steps`; steps are incorrectly indented under that root mapping. CI reliability is unverified.
4. **Root build references missing `packages/shared`.** Root `npm run build` cannot build that nonexistent workspace.
5. **Local API integration tests are destructive.** `resetDb()` truncates every public table. CI points at `crm_test`; local `.env.test` was not found. Do not run API integration suites with the current dev URL.
6. **Web test suite currently does not execute.** `@testing-library/dom` is unavailable; TypeScript build also reports Testing Library export/type issues in test source.
7. **Pending Treasury requests can over-request.** Multiple requests are each checked against the same confirmed-paid remaining balance; pending request amounts are not accumulated. Receipt-side locks prevent actual overpayment but do not prevent duplicate/customer confusion.
8. **Open CustomerFile-per-conversation is not a database invariant.** The transaction check can race because no unique constraint or row lock protects it.
9. **Modules shown as menu entries are placeholders.** Operations/Translation/Finance/Ads/Reports do not implement the workflows represented by their names.
10. **Stale documentation:** `docs/META_SETUP.md` still documents separate WhatsApp/Messenger callback URLs although current code uses the shared callback. `docs/PHASES_CHECKLIST.md` describes prior phase/test totals and treats later modules as future work despite uncommitted Treasury/Meta additions.

## Recommended immediate sequence

1. Keep application data and migration history untouched. Obtain approval for a safe migration plan; verify backup and test DB, then apply the Meta migration to an isolated development/test DB only.
2. Configure a Meta test app/test number or Page, public HTTPS callback and credentials; use Channels health checks and confirm app + asset subscription.
3. Run webhook integration tests only against a verified isolated database; confirm duplicate payload, duplicate message, Lead creation/repair, team scope and socket visibility.
4. Fix CI YAML and frontend test setup/root build references in a separate approved implementation task.
5. Harden customer-file open uniqueness and payment-request outstanding aggregation, with focused concurrency tests.
6. Implement Operations and Translation before Finance/Commission reports; ensure commission ledger and every report consume service-only commission base.

See `CRM_EXECUTION_ROADMAP.md` for acceptance criteria and a dependency-aware sequence.
