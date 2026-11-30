# Hostinger Business WhatsApp test mode

This is an isolated backend test configuration. It is not a production topology or a deployment instruction. Do not deploy until a separate external PostgreSQL test database, test-only credentials, and a dedicated HTTPS callback hostname are prepared.

## Runtime flags

Set both values explicitly for the Hostinger test app:

```dotenv
SOCKET_IO_ENABLED=false
WEBHOOK_PROCESSING_MODE=inline
```

Defaults are `SOCKET_IO_ENABLED=true` and `WEBHOOK_PROCESSING_MODE=queued`, preserving current Production behavior. `inline` is rejected unless Socket.IO is disabled. In test mode the REST API and WhatsApp webhook remain available; live inbox updates, socket presence, and socket-driven presence transitions are unavailable. Webhook events are persisted and processed during the request before a success response is returned. Failures are marked `FAILED` and return an error so Meta can retry. The five-second recovery poller is not started in inline mode. Duplicate payloads already marked processed are acknowledged without reprocessing; unfinished persisted duplicates are retried inline.

Inline processing is intended for low-volume text-message testing. Inbound media processing downloads media from Meta before completing, and unusually large deliveries or slow database/Meta requests can exceed callback or host time limits. Do not use this mode for production traffic or bulk processing. The Hostinger app request limit and Meta callback deadline should be confirmed against current account/provider documentation before live test traffic.

## API-only build and start

From the repository root, the API-only build command generates the ignored Prisma Client output and then compiles the API:

```powershell
npm run build:api
```

The API workspace `build` script also runs Prisma Client generation before TypeScript compilation.

The production entry remains `apps/api/dist/server.js`; from the API workspace the start command is:

```powershell
npm run start -w apps/api
```

At the repository root, `npm run start:api` invokes the same API production start script. Root `npm run build` is unchanged and continues to build the API and frontend.

Hostinger must install dependencies from the repository root so npm workspaces resolve. Configure the Node app root to the repository root, API-only build script to `build:api`, and runtime entry/start to the API start script (or `apps/api/dist/server.js`, according to the hPanel field semantics). Select Node 22 or 24 at a release meeting Prisma 7's minimum. This configuration has not been tested against Hostinger's deployment UI.

## Isolated PostgreSQL setup (later, after approval)

1. Create a new, empty PostgreSQL database with an external provider. Use a unique test database name and a database user scoped only to it.
2. Copy the provider's SSL-enabled connection URI into the Hostinger test app's `DATABASE_URL`. Follow that provider's documented TLS mode and certificate requirements; keep certificate verification enabled. The `pg` driver adapter receives the URI directly. Never use a production URI, local Docker URI, local `.env`/`.env.test` URI, or a shared database.
3. Generate fresh test-only values for `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_KEY` (32 random bytes encoded as 64 hex characters), and `PHONE_HASH_PEPPER`. They must not match local or Production values.
4. Set production runtime requirements with test-only values, including a unique `SUPER_ADMIN_PASSWORD`, `META_MODE=live`, `META_APP_ID`, `META_APP_SECRET`, `META_VERIFY_TOKEN`, `WHATSAPP_VERIFY_TOKEN`, and an HTTPS `META_WEBHOOK_URL`. Set `NODE_ENV=production` and the two test-mode flags above. Actual values belong only in the hosting environment-variable manager, never in source or `.env` files.
5. Only after verifying `DATABASE_URL` points to the empty test database, run `npm run db:deploy -w apps/api` once against that database. This applies the checked-in migrations; it is not part of API startup or deployment build.
6. Run `npm run db:seed -w apps/api` only against the test database to create baseline departments, roles, permissions, settings, and the initial admin. Do not run `db:seed -- --demo` for this test. Create a dedicated test team and configure a WhatsApp channel account through the authenticated application API/admin flow.
7. Store the WhatsApp access token through the existing encrypted channel-account mechanism. Use the test phone-number ID as the account external ID and the test WABA ID. Do not add the access token to environment files.

The schema stores webhook payloads, contacts, conversations, messages, and related CRM records. Webhook payloads can contain personal data, so the test database and any backups must remain separate and access-controlled. Never seed production records into it.

## Realtime and reply behavior

Socket.IO is not needed for webhook verification, signature checking, persistence, or the authenticated REST reply route. Without Socket.IO, inbox pages will not receive pushed updates and need to refresh/poll through the frontend's existing REST behavior. Sending a reply remains a REST action and uses the encrypted channel-account token to call Meta Graph API. A channel account, team, administrator, and valid test Meta credentials must exist first.
