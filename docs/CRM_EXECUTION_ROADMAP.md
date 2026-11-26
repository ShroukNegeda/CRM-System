# CRM System — Execution Roadmap

**Basis:** `CRM_IMPLEMENTATION_AUDIT.md` and `CRM_IMPLEMENTATION_STATUS.json`, audited 2026-11-21. This is a work plan, not authorization to apply migrations or modify production data. Preserve the existing Security, Treasury and Meta work and all current uncommitted changes.

## Recommended sequence and gates

### Gate 0 — Preserve state and restore trustworthy validation

**Phases:** 1, 4, 20, 21 support work.

- Repair `.github/workflows/ci.yml` indentation so the dedicated `crm_test` service, environment, and steps belong to `jobs.test`.
- Fix the root `build` target that references nonexistent `packages/shared`; make the root build correspond to actual workspaces.
- Resolve the web test setup (`@testing-library/dom` missing; test TypeScript names/types fail) without broad dependency changes unless approved.
- Keep CI tests on the `crm_test` service. Never use `apps/api/.env`/current `crm` as a reset test target. No `resetDb()` suite until the connection has been independently confirmed as a disposable database.

**Acceptance:** GitHub Actions YAML parses; CI setup/migrations/tests pass against isolated PostgreSQL; root typecheck/build commands refer only to existing workspaces; web tests execute; CI evidence is attached to the handoff.

**Tests:** YAML parse/lint; CI run; API typecheck; web typecheck and web Vitest. No local DB reset.

### Gate 1 — Phase 8 Meta verification (current product gate)

Do not test Lead → Customer → File → Payment/Treasury against the business workflow until this gate passes.

1. Obtain explicit approval for the migration procedure. Back up the configured development DB and validate migration against a disposable clone first. Do not `migrate dev` against a valuable DB without reviewing the generated SQL; never reset.
2. Apply `20261120000000_meta_webhook_durable_processing` only after approval and on the intended DB. Verify `prisma migrate status` and schema columns without reading/writing CRM records.
3. Configure a Meta Developer test app, Business Portfolio, WhatsApp test number/WABA and/or test Facebook Page. Add token permissions, assign app and assets, set `META_MODE=live`, App ID/secret, verify token and `META_WEBHOOK_URL=https://<host>/webhooks/meta` using secure environment management. Keep secrets out of source/report.
4. Configure app-level Webhooks for `whatsapp_business_account.messages` and `page.messages`. Confirm GET handshake. Subscribe Messenger Page messages with CRM action and verify app + Page subscriptions. WhatsApp subscription must be checked/configured in Meta Dashboard and then manually confirmed in CRM.
5. In Channels UI, create entries with phone/page ID, WABA ID for WhatsApp, access token and receiving Sales team. Run health checks and ensure the channel cannot claim ready in mock mode.
6. Send test messages, inspect safe DB-backed results, Inbox, Lead, assignment, duplicate delivery, and event status. Use an isolated test DB or a controlled Meta test environment; use a public HTTPS tunnel only for a controlled local test.

**Acceptance:** health check verifies real asset/token and subscriptions; callback handshake succeeds; a real/test incoming message is persisted once as correct channel/contact, creates one conversation and Lead, team assignment/scope is correct, retries do not duplicate, and logs contain no credentials. Only then open downstream customer workflow testing.

**External actions:** Meta app/asset/token/business setup and public HTTPS host. Existing code has no OAuth/Embedded Signup.

### Phase 2/3 support — Schema safety and durable infrastructure

- The Meta migration is the immediate schema blocker. Other future module models are scaffolding, not working features.
- Decide whether to keep DB-polling recovery with the in-process queue or move to Redis/BullMQ before multi-instance production. The current code provides a recoverable single-process path; production delivery guarantees are not proven.
- Decide production file storage (S3-compatible driver) and Socket.IO adapter.

**Acceptance:** migration history and schema match in isolated staging; recovery behavior survives controlled process restart; duplicate claims are safe across multiple workers if multi-instance is supported.

## Phase plans

### Phase 1 — Project Foundation (PARTIAL)

- **Missing:** valid CI definition, correct root build graph/shared package decision, hooks if required.
- **Verify first:** workspace inventory and CI YAML parse. Do not add new workspace by assumption.
- **Dependencies:** none; unblocks trusted testing.
- **Implementation:** fix workflow indentation; remove or fulfill `packages/shared` build target; define lint/format hooks only if project policy requires them.
- **Acceptance:** clean install/build/typecheck/test on CI; no missing workspace references; required status jobs succeed.
- **Suggested tests:** npm workspace resolution, API/web typecheck, YAML lint, complete CI against disposable DB.

### Phase 2 — Database Design (PARTIAL)

- **Missing:** Meta migration application and proof of schema drift status; DB-enforced open-file constraint if required.
- **Verify first:** DB target and backup, existing migration state, isolated migration test. No migration applied during audit.
- **Dependencies:** Phase 1 reliable CI; Meta runtime requires the new fields.
- **Implementation:** review and apply the Meta migration only after approval; decide concurrency invariant and add forward-only migration if needed.
- **Acceptance:** isolated deploy applies all migrations once; schema/migration status is clean; customer/file/contract cardinality and referential deletion behavior tested.
- **Suggested tests:** Prisma validate, migrate deploy on disposable Postgres, non-destructive invariant tests; never run migrate reset on current DB.

### Phase 3 — Backend Foundation (PARTIAL)

- **Missing:** durable multi-worker queue, production object storage/Socket.IO transport, OpenAPI if required.
- **Verify first:** production scale and hosting decisions; current `/health/redis` reports unused Redis.
- **Dependencies:** Phase 21 hosting architecture.
- **Acceptance:** workers recover jobs without loss/duplicate side effects; shared socket rooms preserve access scope; file authorization remains intact through chosen storage.
- **Suggested tests:** worker crash/retry/concurrency integration on isolated infra; signed URL and scope tests; no live customer files.

### Phase 4 — Frontend Foundation (PARTIAL)

- **Missing:** executable frontend tests, resolved test type errors and real visual/browser review.
- **Verify first:** package lock, workspace dependency tree, Vite/Vitest config.
- **Dependencies:** Phase 1.
- **Acceptance:** web tests run; TypeScript check excludes no meaningful production code; route/locale/theme/loading/error states pass; browser review documented.
- **Suggested tests:** App route permission cases, DataTable interactions, Arabic/RTL smoke test; no API/DB needed.

### Phase 5 — Authentication & Session Management (PARTIAL)

- **Missing:** safe full integration verification and concurrency test around simultaneous reset consumption.
- **Verify first:** dedicated test database URL; inspect `resetDb()` destructive behavior.
- **Dependencies:** Phase 1/2.
- **Acceptance:** missing/default production Super Admin password is refused in startup and seeding; reset invalidates all user reset tokens and all refresh sessions; old token cannot be reused; invitations/password/session flows pass.
- **Suggested tests:** config tests (already pass), auth integration suite only on isolated PostgreSQL.

### Phase 6 — Departments, Teams & Users (PARTIAL)

- **Missing:** full authorization matrix verification and UI review.
- **Verify first:** role permission assignments and target scoping in every mutating route.
- **Dependencies:** Phases 5 and 7.
- **Acceptance:** Team Leader creates only within department/own team, cannot assign permissions they do not hold, member count has no fixed cap, cross-team targets are 404/403 as intended; history and pending-work are preserved.
- **Suggested tests:** leader cross-department/team, privilege escalation, invitation lifecycle and disable/reassign cases on isolated DB.

### Phase 7 — Roles, Permissions & Data Security (PARTIAL)

- **Missing:** exhaustive endpoint/resource matrix and review of broad legacy permission aliases.
- **Verify first:** permission catalog and every backend route; frontend visibility is supplementary only.
- **Dependencies:** phases 5–6; required by every feature phase.
- **Acceptance:** direct API requests cannot bypass permission or team scope; Sales cannot access out-of-scope customer/file/payment; Treasury cannot exceed explicit assigned rights; phone/token secrecy verified.
- **Suggested tests:** parameterized route × role × scope matrix on test DB, serializer/CSV/socket privacy tests, 404 existence-hiding tests.

### Phase 8 — WhatsApp & Facebook Integration (BLOCKED)

- **Missing/blocking:** apply pending migration with approval, Meta setup, real asset/token/subscription, integration verification, production durable transport decision. No OAuth/Embedded Signup.
- **Verify first:** migration status/backup; actual `.env` configuration via presence only; Meta account permissions.
- **Dependencies:** Phases 1–3, external Meta setup, public HTTPS endpoint.
- **Acceptance:** signature and GET challenge pass; each channel's app/asset subscription is verified; test messages create one conversation/Lead, team mapping is correct, duplicate payload/message is idempotent, retries are recoverable; no tokens in responses/logs.
- **Suggested tests:** unit parser/signature; isolated webhook handshake/processing and duplicate/retry/concurrency tests; real Meta test-number/Page smoke test. No reset against `crm`.

### Phase 9 — Unified Inbox (PARTIAL)

- **Missing:** typing/reactions if required, real browser/live channel behavior, multi-instance socket scale.
- **Verify first:** Phase 8 passes and role scopes are tested.
- **Dependencies:** Phases 7–8.
- **Acceptance:** correct conversation filters, private notes, files/templates, delivery states, notifications and socket recipients; another team's conversation is inaccessible by direct request.
- **Suggested tests:** isolated Inbox integration tests and browser interaction; controlled external test conversation.

### Phase 10 — Conversation Assignment & Lead Management (PARTIAL)

- **Missing:** isolated proof of assignment strategies/recovery; server-persisted saved views only if required.
- **Verify first:** team strategy/max-open configuration and presence rules.
- **Dependencies:** Phases 6–9.
- **Acceptance:** one Lead per Conversation; online eligible agents only; cap respected; manual/no-agent queue works; Lead conversion/merge preserves scope/history.
- **Suggested tests:** simultaneous new contacts, message retries, assignment fairness, team isolation and offline drain tests.

### Phase 11 — CRM & Sales (PARTIAL)

- **Missing:** standalone customer creation is not a feature; only add if business explicitly requests it. Main remaining fix is open-file concurrency. Downstream tests wait for Phase 8 verification.
- **Verify first:** agreed acquisition gate; `ensureCustomer` phone hash behavior and current Customer/Conversation links.
- **Dependencies:** Phases 8–10.
- **Acceptance:** lead conversion and Inbox file creation reuse same-team customer by hash; new customer/file/contract are atomic; customer can own multiple files; one contract per file; translation checkbox/fee separate; commission base is service only.
- **Suggested tests:** CRM integration with existing/new contact, multiple files, concurrent create, contract edits/price history and translation math on isolated DB.

### Phase 12 — Payments & Treasury (PARTIAL)

- **Missing:** pending request aggregate checks, eliminate or unify duplicate legacy payment request path; broader UI filters; non-scope items expenses/transfers/opening balance remain excluded unless approved.
- **Verify first:** Treasury migration applied status (already reported applied on configured DB) and test isolation; compare all balance formulas.
- **Dependencies:** Phases 7, 11; Meta gate before business workflow tests.
- **Acceptance:** requests cannot collectively exceed collectible balance; confirmation cannot exceed contract/request outstanding even under concurrency; only confirmed receipts change balances; correct currency/account/reason/audit; receipts immutable.
- **Suggested tests:** partial/full/rejected/cancelled, duplicate reference, concurrent two-receipt, rollback/proof, permission/scope and currency report tests against disposable DB.

### Phase 13 — Operations (MISSING)

- **Missing:** entire operational workflow API/UI; only models/state constants/supporting document upload exist.
- **Verify first:** define eligibility (payment or other), assignment model, document requirements, review states, return/reject/delivery criteria.
- **Dependencies:** Phases 11–12; translation integration in Phase 14.
- **Acceptance:** permitted Sales/Operations transitions, assigned responsibility history, required-document validation, outcome/final document, delivery and audit lifecycle; unauthorized team access blocked.
- **Suggested tests:** state-transition matrix, authorization, reassignment, document upload and payment eligibility tests.

### Phase 14 — Translation (MISSING)

- **Missing:** create/assign/translate/review/deliver workflow and UI.
- **Verify first:** translator's role and file/document access; define when a TranslationRequest is created (checkbox true) and no request when false.
- **Dependencies:** Phases 11 and 13.
- **Acceptance:** exactly one intended request on selected contract, none on unchecked; translator only sees assigned requests; document lifecycle and review/delivery audited; translation fee remains separate.
- **Suggested tests:** checked/unchecked cases, duplicate creation, team/user scope, upload/security and completion.

### Phase 15 — Finance & Commissions (PARTIAL)

- **Missing:** commission posting/approval/payment, expense/revenue APIs, Finance UI/reports, proof all reports use service amount only.
- **Verify first:** commission rate ownership, accrual event, reversals, payment treatment, expense categories and revenue-recognition policy.
- **Dependencies:** Phases 11–14 and 12 confirmed receipt records.
- **Acceptance:** for service 10,000 + translation 1,000 at 10%, commission = 1,000 everywhere; ledger reconciles; approvals/actions audit; currency not mixed.
- **Suggested tests:** Decimal edge cases, translation/no translation, edits/refunds/reversals, role access and report-total reconciliation.

### Phase 16 — Ads & Marketing (PARTIAL)

- **Missing:** campaign management, budgets/spend, performance and any Marketing API sync.
- **Verify first:** internal manual data vs Meta Marketing API scope; attribution IDs and KPI definitions.
- **Dependencies:** Phase 8 messaging referral IDs and Phase 18 reporting.
- **Acceptance:** campaign spend and lead attribution traceable; scoped ad-user access; performance values reconcile to source and currencies/time zones are explicit.
- **Suggested tests:** campaign CRUD/permissions, referral attribution mapping, spend summaries; live Meta Ads tests require separate credentials/review.

### Phase 17 — Notifications & SLA (PARTIAL)

- **Missing:** timer worker, overdue notifications/escalation/auto-forward, production email proof.
- **Verify first:** SLA definitions, business calendar/time zone, recipients and retry/once-only semantics.
- **Dependencies:** Phase 3 queue and Phases 9, 11, 13, 14.
- **Acceptance:** due timer triggers exactly once, resolves/cancels correctly, audit captures actor/system, no duplicate email/notification on worker retry.
- **Suggested tests:** fake clock/timer tests and worker crash/retry integration; SMTP sandbox only.

### Phase 18 — Dashboards & Analytics (PARTIAL)

- **Missing:** scoped aggregate/report endpoints, date filters, finance/sales/team/employee reports; current list-based counters sample first 100 rows.
- **Verify first:** metric definitions, date/time zone, currency grouping, access scope and source-of-truth tables.
- **Dependencies:** Phases 12, 15, 16, 17.
- **Acceptance:** dashboard counts are complete aggregates, show currency separately, respect role scope, and reconcile to source data.
- **Suggested tests:** generated isolated fixtures with independent expected totals; large-result pagination test and per-role scope tests.

### Phase 19 — Search, Audit Logs & Settings (PARTIAL)

- **Missing:** global search and documented audit coverage policy.
- **Verify first:** which fields are searchable and who may see each result; PII masking and retention.
- **Dependencies:** Phases 7 and 11–18.
- **Acceptance:** global results are resource-scoped and masked; important security/financial/admin actions appear with actor/entity/time and before/after where appropriate.
- **Suggested tests:** cross-team search, phone privacy, audit event matrix, CSV formula handling.

### Phase 20 — Testing, Security & Performance (PARTIAL)

- **Missing:** reliable web tests, isolated local API test setup, complete authz/Meta/finance coverage, performance baselines.
- **Verify first:** test database name/credentials and that it is not `crm`; inspect every helper for destructive behavior.
- **Dependencies:** all feature phases; use incremental test gates.
- **Acceptance:** safe unit suite passes; all DB tests run on disposable DB only; coverage records meaningful financial/security boundaries; load test has documented SLOs; no secret leakage.
- **Suggested tests:** CI, threat-model tests, API role matrix, webhook/receipt concurrency, k6/Artillery only against isolated staging.

### Phase 21 — Production Deployment (PARTIAL)

- **Missing:** deployment topology/manifests, secrets manager, backups/restore, object storage, distributed queue/socket, monitoring, rollback and migration runbook.
- **Verify first:** hosting/database provider, data residency, uptime/backup objectives, public callback DNS/TLS, Meta production permissions.
- **Dependencies:** all prior release gates, particularly Phases 8, 12, 20.
- **Acceptance:** reproducible deploy; readiness/liveness and alerts; reviewed forward migration/rollback strategy; tested backup restore; Meta test inbound in staging; no default secrets; no data reset; release operator sign-off.
- **Suggested tests:** image build, staging deployment, migration dry run/review, restore drill, webhook retry and rollback drills.

## Parallel work vs sequential gates

### Must remain sequential

1. Repair CI/test isolation before DB integration tests.
2. Review/approve Meta migration plan before applying it to any valuable DB.
3. Configure/test Meta before business workflow testing, per business instruction.
4. Operations before a complete Translation delivery workflow; both before meaningful Finance/commission reporting.
5. Data model/financial rule agreement before reports and production release.

### Can proceed in parallel after Gate 0

- Meta external setup and migration review can proceed in parallel; neither implies applying the migration.
- Frontend test repair can proceed alongside Meta external setup.
- Requirements/design for Operations, Translation, Finance and Ads can be drafted in parallel, but implementation dependencies above remain sequential.
- CI, production topology, backup and storage planning can proceed while business requirements are clarified.

## Never-run safety rules for the next session

- Do not run API integration suites until `DATABASE_URL` is verified as a disposable test DB: `tests/helpers.ts::resetDb()` executes `TRUNCATE ... RESTART IDENTITY CASCADE`.
- Do not run `prisma migrate reset`, seed/demo commands, truncate/drop commands, or apply the pending Meta migration without explicit approval and target confirmation.
- Never print `.env` content. Inspect only key presence or sanitized endpoint metadata.
- Preserve all existing diffs and untracked migrations/modules; no reset/checkout/clean/revert.
