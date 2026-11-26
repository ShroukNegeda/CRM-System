# CRM System — Codex Handoff Context

**Last audited:** 2026-11-21
**Repository:** `C:\CRM-System`, branch `main`. Start each implementation session by reading this file, `CRM_IMPLEMENTATION_AUDIT.md`, `CRM_IMPLEMENTATION_STATUS.json`, and `CRM_EXECUTION_ROADMAP.md`.

## Architecture

- npm monorepo with `apps/api` (Express + TypeScript + Prisma/PostgreSQL) and `apps/web` (React + TypeScript + Vite). There is no `packages/shared`, despite the root build command referencing it.
- API entry: `apps/api/src/app.ts`; core middleware: `src/middleware/http.ts`; RBAC scope policy: `src/modules/rbac/policy.ts`; permission catalog/default roles: `src/modules/rbac/permissions.ts`.
- Feature modules: auth, org, RBAC, channels, Inbox, sales/reassignment, payments/Treasury, system, notifications. Web pages are under `apps/web/src/pages`; routes and placeholder modules are in `App.tsx`; navigation is `components/Layout.tsx`.
- PostgreSQL schema: `apps/api/prisma/schema.prisma`; migrations under `apps/api/prisma/migrations`; private file storage is currently local filesystem; notifications/realtime use Socket.IO; job queue is process-local.
- Local ports from current configuration: API 4000, web 5173, Docker PostgreSQL host 5433, Redis 6379, Mailpit 8025/1025.

## Current verified environment/migrations

- `.env` was not printed or modified. Current nonsecret setting is `META_MODE=mock`; `META_APP_ID`, `META_APP_SECRET`, `META_VERIFY_TOKEN`, and `META_WEBHOOK_URL` are absent. The current database target is PostgreSQL `crm` on localhost port 5433.
- Read-only `npx prisma migrate status` reported three migrations; initial and Treasury migrations are applied and `20261120000000_meta_webhook_durable_processing` is pending. It adds `WebhookEvent.processingAt`, an index and `ChannelAccount.webhookSubscriptionConfirmedAt`. No migration was applied by the audit.
- Do not assume status remains the same in a future session; rerun the read-only migration status after confirming target without exposing credentials.

## Existing substantial work — preserve it

- **Security:** production Super Admin password guard exists in `common/config.ts`, `common/security-config.ts`, and `seed/base.ts`; default/missing production password is rejected. `auth.routes.ts` reset invalidates every unused reset token for that user and revokes refresh sessions. Safe config tests exist.
- **Treasury:** payments routes/page, role permissions, Treasury schema/migration, account creation/deactivation, payment requests, partial/full receipts, proof uploads, audit, contract balance updates and currency-separated confirmed balances exist. `20261119000000_treasury_payments` is applied per current migration status. No outgoing expenses/transfers/opening balance workflow; integration tests call `resetDb()` and must never run against the current DB.
- **Meta:** provider/parsers, GET verification, unified POST `/webhooks/meta`, signature check, idempotency, conversation/Lead creation, channel management/health, Messenger Page subscribe action and webhook recovery code exist. Live Meta setup is not verified; no OAuth/Embedded Signup. Meta migration is pending, making current DB incompatible with the new webhook fields. Existing `docs/META_SETUP.md` is stale about separate callback paths.
- **Sales:** lead conversion, customer/file/contract creation, Translation Required checkbox/fee, separate line items and service-only commission base exist. Customer has many files; a file has at most one contract. The inbox file creation route creates Customer if needed and file+contract atomically.

## Business rules that must not regress

1. Incoming message → scoped Conversation → one Lead per Conversation → team/employee assignment.
2. Customer is currently created through Lead conversion or `Create customer file` in Inbox; no standalone customer-create page/POST route. Team phone hash can dedupe same-team Customer. Messenger PSID usually cannot be matched to a phone automatically.
3. Customer may have multiple files; Contract `fileId` unique means at most one contract per file. API prevents a second open file for a conversation, but the invariant is not DB-protected against a race.
4. Service and translation fee remain separate. Contract total may include both; commission base is service amount only. Finance commission posting/reporting is not implemented yet.
5. Only confirmed receipts affect Treasury balances; currencies stay grouped. Treasury transactions are current confirmed Payment records. Row locks/version checks protect receipt confirmation; pending request totals are not accumulated when creating additional requests (known issue).
6. Scope all backend reads/writes using current permission model and `scopeWhere`/appropriate file policy. Frontend route hiding is never security enforcement.
7. Never disclose phone/token/app secret/reset token values. Phone values use encrypted/hash fields and role-dependent masking.

## Current Meta readiness and dependencies

- CRM config is mock and has no Meta app credentials/callback. No Business Portfolio/WABA/phone/Page connection or subscription was verified. Do not claim live connection.
- Desired callback after public hosting: `https://<public-api-host>/webhooks/meta`; configure one callback for GET verification and POST delivery. App Dashboard owns WhatsApp `whatsapp_business_account.messages`; Messenger requires app-level and Page-level `messages` subscription. Meta setup and credentials are external.
- Before using current webhook implementation against the configured DB, review and obtain approval for the pending Meta migration. Do not apply it during an audit or without explicit authorization.
- Do not test downstream Lead/Customer/File/Contract/Treasury workflow until a real/Meta-test inbound message is seen in Inbox and produces a Lead.

## Tests and safety

- `tests/helpers.ts::resetDb()` truncates all public tables. Most API integration files call it in `beforeEach`: auth, extras, inbox, org, RBAC, reassignment, sales and payments. Never run them against current `crm` database. CI workflow declares a `crm_test` PostgreSQL service, but its YAML indentation is malformed and there is no verified CI result.
- Database-free API tests: `unit.test.ts` (15) and `config-security.test.ts` (3) passed when run with temporary valid test env vars and an unreachable dummy DB URL; 18 tests total. No DB connection was used.
- API typecheck and Prisma validate passed. Web Vitest could not load because `@testing-library/dom` is missing (zero tests executed). Web `npm run build` TypeScript step reports Testing Library export/type errors in `App.test.tsx` and `DataTable.test.tsx`; Vite bundle passed in the prior session.
- A future session must inspect test setup and verify an isolated `crm_test` URL before any integration suite. Never run resetDb, migrate reset, seed/demo, truncate/drop or apply migrations without explicit task authorization.

## Known blockers and next step

1. **Immediate next phase:** Phase 8 Meta gate. First review the pending migration/test DB safely, then arrange Meta test assets and HTTPS callback; verify an inbound message before downstream business workflow tests.
2. Fix CI workflow indentation and root build's missing `packages/shared` reference so validation is trustworthy.
3. Resolve web test dependency/type setup.
4. Fix pending payment-request aggregate checks/legacy duplicate request route and open-file concurrency invariant before relying on those race conditions.
5. Operations and Translation are not workflows yet; Finance, Ads and Reports are placeholders/schema-only or partial. Build in dependency order from the roadmap.

## Git preservation instructions

- Working tree already has uncommitted Security, Treasury, Meta, Docker and lockfile work. Do not revert, reset, clean, overwrite or “restore” any file to HEAD. Do not commit or push unless explicitly requested.
- Files currently overlapping several efforts include `apps/api/prisma/schema.prisma`, `apps/api/src/common/config.ts`, `apps/api/src/app.ts`, `apps/api/src/modules/sales/sales.routes.ts`, `apps/api/src/modules/rbac/permissions.ts`, `apps/web/src/App.tsx`, `apps/web/src/components/Layout.tsx`, and `apps/web/src/lib/dict.ts`.
- `apps/api/.env` is ignored and user-owned; never edit or print it. `.env.example` is not a substitute for real secrets.
- Audit documentation is additive; when future implementation completes, update these docs without deleting historical blockers that remain unresolved.
