# Afandy - Travel — CRM

React + TypeScript · Node.js + Express + TypeScript · PostgreSQL + Prisma 7 · Socket.IO · Zod — modular monolith.

## Quick start
```bash
docker compose -f docker/docker-compose.yml up -d     # postgres (+ redis, mailpit)
cp apps/api/.env.example apps/api/.env                # then edit the secrets
npm install
cd apps/api && npx prisma generate && npx prisma migrate deploy && npm run db:seed -- --demo && cd ../..
npm run dev                                           # api :4000, web :5173
```
Demo logins (password `Demo12345`, only after the `--demo` seed): `leader.a@demo.test`, `agent.a1@demo.test`, `leader.b@demo.test`, `treasury@demo.test`, `ops.leader@demo.test` …
Super Admin = `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` from `.env`.

Design: Arabic (RTL) + English, Light / Dark / System theme. Lint: `npm run lint` · Format: `npm run format`.
Docs: `docs/PHASES_CHECKLIST.md` (what is done, honestly), `docs/API.md` (99 endpoints), `docs/DATABASE.md`, `docs/META_SETUP.md`.

Tests: `npm test` (API — needs the `crm_test` database from `apps/api/.env.test`) · `npm test -w apps/web`.

## Implemented (phases 1–11)
| # | Phase | Status |
|---|---|---|
| 1 | Foundation: monorepo, env validation, logging, health, CI, docker | ✅ |
| 2 | Database: full schema for all 21 phases | ✅ |
| 3 | Backend core: response envelope, errors, Zod, audit, settings, private storage + signed URLs, job queue, sockets, phone privacy | ✅ |
| 4 | Frontend foundation: RTL AR/EN, layout, permission-aware menu, route guard, UI kit, realtime | ✅ |
| 5 | Auth: login, rotating refresh tokens + reuse detection, lockout, invitations, password reset, instant kill-switch | ✅ |
| 6 | Departments, teams, users, leaders, moves with history; leaders limited to their own team | ✅ |
| 7 | RBAC: role/permission matrix, per-user overrides, data scopes, **phone masking in the backend**, 404-not-403 isolation | ✅ |
| 8 | WhatsApp + Messenger: signed webhooks, idempotency, page→team routing, media, statuses, 24h window + templates, failures, mock provider | ✅ (live: your Meta credentials → `docs/META_SETUP.md`) |
| 9 | Unified inbox: list/filters/search, chat, attachments, internal notes, help-to-leader, presence board, realtime | ✅ |
| 10 | Routing & leads: dedupe, round-robin / least-loaded among online agents, waiting-queue pick-up, potential / not potential, customer merge | ✅ |
| 11 | Files & contracts (3 payment cases, translation checkbox, commission base), payment-request message, follow-ups, **customer reassignment** (All / Bulk equal / Bulk manual; preview; atomic; history kept; audited) | ✅ |

Phases 12–21 (treasury, operations, translation, finance, ads, SLA engine, dashboards, search, hardening, deployment) build on the existing schema. Hooks already exist: `PaymentRequest`, `OperationsTransfer`, `SlaTimer`, `FILE_TRANSITIONS`, `CommissionEntry`.

## Rules covered by automated tests
- Customer phone shown to agents as `010******78`; full number only for Super Admin and the leader of the owning team — in every API response, socket payload and search path.
- Team A never sees team B (list/get/send/notes → 404). Internal notes never reach the customer (separate table, no outbound path).
- total = service + translation; remaining = total − paid; classification automatic; **commission base = service only**; operations can add a translation line but never edit the service price.
- Reassignment keeps all history, runs in one transaction, leader only inside own team, agents cannot reassign.

## Decisions
- Job queue is in-process with retry/backoff (`common/queue.ts`); swap the transport for BullMQ + Redis when running several instances.
- Never commit `.env`. Meta tokens are encrypted in the DB; the frontend holds no secrets (access token in memory, refresh token in an httpOnly cookie).
