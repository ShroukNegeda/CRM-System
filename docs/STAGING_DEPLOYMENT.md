# Alafandy CRM — Staging Deployment Handoff

This document describes a separate, isolated staging environment. It does not authorize deployment, database changes, Meta setup, or reuse of local credentials. Production readiness is not implied.

## Runtime and build

- CI uses Node.js 22 (`.github/workflows/ci.yml`); local development is Node.js 24.15.0. The package manifests do not declare an `engines` range. Use Node 22 for staging to match CI until the project formally declares and tests another runtime.
- Install from the repository root with `npm ci` after dependencies have been reviewed and the lockfile is approved.
- Generate Prisma Client and build the API from the root with `npm run build -w apps/api`; run it with `npm run start -w apps/api` (`node dist/server.js`). The API listens on `PORT`, default 4000.
- Build the static web application with `npm run build -w apps/web`; serve `apps/web/dist` from the staging web host.
- The root `npm run build` builds both API and web. `VITE_API_URL` is embedded into the web build; it is not a runtime API setting.

## Required services and network boundaries

1. A new, dedicated PostgreSQL database for staging. Keep it on a private network and do not publish its database port to the public Internet.
2. A persistent, private writable volume/path for API uploads, configured with `STORAGE_DIR`. The current storage driver writes to local disk; it is not an S3 driver. Back up this volume and restrict filesystem and web access.
3. SMTP is optional in code, but should be configured for staging to verify invitations and password-reset workflows. Without `SMTP_URL`, messages are only placed in the in-process outbox and are not delivered.
4. Redis is **not currently integrated**: the API `/health/redis` endpoint reports `not_configured`; the job queue is in-process. Do not count on Redis for durable jobs, cross-process queueing, or Socket.IO authorization invalidation. Keep staging to one API instance until queue and Socket.IO Redis adapters are implemented and verified.
5. Terminate public HTTPS at a trusted reverse proxy/load balancer. Forward WebSocket upgrades for `/socket.io`, preserve the request host/protocol, and configure Express proxy trust consistently with that topology. Do not expose PostgreSQL or Redis through this proxy.

The existing `docker/docker-compose.yml` is local-development configuration, not a staging stack. It uses fixed `crm` database credentials, publishes PostgreSQL on host port 5433, publishes unauthenticated Redis on 6379, and exposes Mailpit on 1025/8025. Keep it for local development; do not deploy it on a public staging host or reuse its credentials. Provision staging services separately with private networking, unique credentials, health monitoring, and backups.

## Environment variables

Set values in the staging platform's secret/configuration store. Never copy local `.env` values, use the values in CI, or place secrets in the frontend or Git. The API's current configuration is in `apps/api/src/common/config.ts`; frontend configuration is in `apps/web/src/lib/api.ts`.

| Variable | Staging use |
|---|---|
| `NODE_ENV` | Current allowed values are `development`, `test`, `production`; there is no `staging` mode. A staging deployment should use production security behavior, subject to the Meta startup constraint below. |
| `PORT` | API listen port; defaults to 4000. Keep it private behind the HTTPS proxy. |
| `DATABASE_URL` | Required private URL to the new staging PostgreSQL database. Set it explicitly for Prisma commands too. |
| `JWT_ACCESS_SECRET` | Required unique staging secret, at least 32 characters. |
| `JWT_REFRESH_SECRET` | Required, independently generated staging secret, at least 32 characters. |
| `ENCRYPTION_KEY` | Required 32-byte key encoded as 64 hex characters. Keep it stable and backed up securely; it encrypts stored channel credentials. |
| `PHONE_HASH_PEPPER` | Required unique staging value for phone hashing. |
| `CORS_ORIGINS` | Exact allowed staging frontend origin(s), comma-separated; no wildcard with credentialed cookies. |
| `WEB_URL` | Public staging frontend origin used to build invitation and password-reset links. |
| `VITE_API_URL` | Public staging API origin baked into the frontend build; use an empty value only if the web host proxies `/api` and `/socket.io` same-origin. This is not secret. |
| `STORAGE_DIR` | Persistent private API file-storage location. |
| `SMTP_URL` | SMTP transport URL; optional in schema but required for actual email delivery. Store credentials as a secret. |
| `MAIL_FROM`, `APP_NAME` | Sender address and displayed application name. |
| `SUPER_ADMIN_EMAIL` | Initial Super Admin account email. |
| `SUPER_ADMIN_PASSWORD` | Required for production startup/seeding; provide a unique strong value, never the default. Do not reuse the local or production password. |
| `META_MODE` | Keep `mock` until public HTTPS, secure Meta settings, and the required subscription have been configured and verified. |
| `META_APP_ID`, `META_APP_SECRET`, `META_VERIFY_TOKEN`, `WHATSAPP_VERIFY_TOKEN`, `META_WEBHOOK_URL`, `META_GRAPH_VERSION` | Meta integration settings. `META_APP_SECRET` and verification tokens are server-only secrets. `META_WEBHOOK_URL` must be the exact public HTTPS callback when live. |
| `BCRYPT_ROUNDS`, `RATE_LIMIT_ENABLED` | Optional tuning; retain secure defaults unless the staging owner has reviewed the impact. |

**Startup blocker:** when `NODE_ENV=production`, the current API configuration rejects startup unless `META_MODE=live`, `META_APP_ID`, `META_APP_SECRET`, `META_VERIFY_TOKEN`, `WHATSAPP_VERIFY_TOKEN`, and an HTTPS `META_WEBHOOK_URL` are present. Therefore this code cannot currently run with production security mode and Meta kept in mock mode. Do not work around this by using `NODE_ENV=development` on staging. The team must either complete the authorized staging Meta setup before production-mode startup, or make a separately reviewed change that supports a safe staging mode.

The Prisma CLI configuration (`apps/api/prisma.config.ts`) has a local fallback database URL if `DATABASE_URL` is absent. Always set and verify the dedicated staging `DATABASE_URL` before invoking Prisma; never rely on the fallback.

## Public URLs, CORS, health, and webhooks

- API base URL: the HTTPS origin assigned to the staging API service.
- Frontend URL: the HTTPS origin assigned to the staging web service.
- Set `CORS_ORIGINS` to the exact frontend origin and `WEB_URL` to that same public frontend origin. Configure the reverse proxy to support `/socket.io` WebSocket upgrades and the API's credentialed requests.
- Liveness: `GET /health`. Database readiness: `GET /health/db`. Redis endpoint currently reports `not_configured`; it is not a Redis readiness check.
- WhatsApp callback, only after the startup blocker and Meta prerequisites are resolved: `https://<staging-api-host>/api/webhooks/meta/whatsapp` for both GET verification and POST events. Set `META_WEBHOOK_URL` to that exact URL. Subscribe the WhatsApp Business Account to `messages` in Meta. Do not enable real traffic or claim connectivity until an actual event is processed.
- Messenger is outside this staging handoff; do not change its assets or configuration as part of WhatsApp setup.

## New staging database and migrations

Create a **new empty staging database** that is isolated from local, test, and production databases. The migrations present in this repository are ordered as follows:

1. `20260101000000_init`
2. `20261119000000_treasury_payments`
3. `20261120000000_meta_webhook_durable_processing`
4. `20261125000000_payment_date_unknown_legacy`

Safe staging procedure, to be performed by the staging owner after reviewing the target connection:

1. Configure the staging API's `DATABASE_URL` and export the exact same isolated URL in the Prisma command environment. Verify the host and database name with the platform owner; do not use a production or developer database.
2. From `apps/api`, run `npx prisma migrate status` and confirm the target is the new staging database.
3. Generate the client (`npx prisma generate`) and apply the repository's forward migrations (`npx prisma migrate deploy`). Do not use `migrate reset` or `db push`.
4. Run `npx prisma migrate status` again and confirm no pending migrations.
5. Seed only the base system data using `npm run db:seed -w apps/api` after verifying `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD`. Do not pass `--demo`; demo seed creates sample users and channels and is not for staging.

`20261125000000_payment_date_unknown_legacy` makes `Payment.paymentDate` nullable, drops its default, and sets dates to `NULL` for rows whose `reportedAt` predates the successful Treasury migration's `started_at`. It does not invent a receipt date. A truly empty new staging database has no historical payment rows, so its update should affect zero rows. If staging is ever populated from an existing database, first inspect this predicate against a restorable copy and preserve a verified backup; do not infer dates from `reportedAt` or `confirmedAt`.

## GitHub inclusion and exclusion

- Include approved source, package manifests plus the matching `package-lock.json`, Prisma schema and all four migration directories, tests, CI workflow, and project documentation. Review the current uncommitted working tree before staging because this repository already has substantial uncommitted changes.
- Keep `.env`, `apps/api/.env`, `apps/web/.env`, local storage/uploads, logs, `node_modules`, `dist`, generated Prisma artifacts under `apps/api/src/generated`, database dumps, private certificates, and all real credentials out of Git.
- `.gitignore` excludes `.env` and `.env.*` while allowing `.env.example`; the current API and Web templates use placeholders/empty values. Do not add local secrets to these templates.
- This audit did not stage or commit anything. A high-confidence pattern scan found no credential-shaped matches in the two-commit Git history. It did find local ignored `.env` and ignored generated Prisma files, which are not upload candidates. No dedicated Gitleaks binary is installed, so this does not certify against every secret format or third-party secret-scanning rule.

## Current readiness

This handoff is **not a deployment approval**. The staging blocker for production mode with Meta mock remains; dependency advisories remain unresolved; the payment-date migration has not been tested against a restored isolated database; production hosting, HTTPS, SMTP, persistent storage, and Meta authorization are external tasks. Keep local and production data separate throughout staging setup.
