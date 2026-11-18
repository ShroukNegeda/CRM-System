# Afandy - Travel — Phases 1–11: verification checklist

Legend: ✅ built and covered by automated tests · 🟢 built (UI/behaviour verified by type-check/build/unit tests, not by a person clicking) · ⚠️ partial / needs your input · ❌ not built.
Totals at the time of writing: **118 API tests + 17 web tests**, ESLint 0 errors, production build OK.

## Phase 1 — Foundation
| Item | Status | Where |
|---|---|---|
| Monorepo (api + web), TypeScript strict | ✅ | `apps/api`, `apps/web` |
| Zod-validated env, fail-fast on missing/default secrets in production | ✅ | `common/config.ts` |
| Prisma + PostgreSQL, scripts (migrate/generate/seed/studio) | ✅ | `apps/api/package.json` |
| docker-compose (Postgres, Redis, Mailpit), `.env.example` | ✅ | `docker/` |
| Health endpoints `/health`, `/health/db` | ✅ | `app.ts` |
| `/health/redis` | ⚠️ | answers `not_configured` (queue is in-process, see Phase 3) |
| pino logging, request id, secrets/phones redacted | ✅ | `common/logger.ts` |
| ESLint + Prettier + EditorConfig, CI (GitHub Actions) | ✅ | `eslint.config.js`, `.github/workflows/ci.yml` |
| Husky / lint-staged git hooks | ❌ | needs a git repo: run `git init && npx husky init` |

## Phase 2 — Database
| Item | Status |
|---|---|
| Full schema for all 21 phases (≈55 tables, enums, indexes, uniques, FKs) | ✅ |
| Money `Decimal(14,2)`, soft history (no hard deletes), history tables | ✅ |
| Seed: departments, permission catalog, default roles, settings, Super Admin, demo data | ✅ |
| `docs/DATABASE.md` with ERD + rules | ✅ |
| Migration generated with a helper script (Prisma engine blocked in build sandbox) | ⚠️ review once with `prisma migrate dev` — see DATABASE.md |

## Phase 3 — Backend core
| Item | Status | Notes |
|---|---|---|
| Uniform response envelope, pagination (cursor), error classes, central handler | ✅ | |
| Zod validation middleware, helmet, CORS allow-list, compression, body limits | ✅ | |
| Rate limiting (global + strict on auth) | ✅ | disabled in tests only |
| Audit service, settings service (cached), transaction helper | ✅ | |
| Private file storage, MIME/size checks, random keys, **signed short-lived URLs** | ✅ | local driver; S3 driver = same interface (Phase 21) |
| Job queue with retry/backoff/dead-letter | ⚠️ | in-process; BullMQ + Redis swap is for multi-instance production |
| Socket.IO with authenticated handshake and rooms | ✅ | |
| Phone privacy utility (mask / hash / encrypt) | ✅ | |
| OpenAPI/Swagger UI | ⚠️ | not generated; `docs/API.md` lists all 99 endpoints with permissions |
| Shared `packages/shared` types | ❌ | permissions catalog lives in the API and reaches the web through `/auth/me` |

## Phase 4 — Frontend foundation
| Item | Status |
|---|---|
| Professional design system, brand **Afandy - Travel**, logo | 🟢 |
| **Arabic (RTL) + English (LTR)**, every string translated, parity enforced by the type system + a test | ✅ |
| **Light / Dark / System** theme, persisted, no flash on load | 🟢 |
| Responsive layout (mobile drawer menu), permission-aware sidebar, route guard, 403/404 pages | ✅ (guard tested) |
| UI kit: Button, Field, Modal, **Drawer**, Tabs, Segmented, Badge/Status, Avatar, Stat, Skeleton, Empty, Toasts, **ConfirmDialog**, MaskedPhone, Money, **sortable DataTable**, file uploader with progress, date-range filters | ✅ / 🟢 |
| Typed API client, silent refresh, error → toast with translated messages | 🟢 |
| Placeholder pages for later modules (treasury, operations, …) keep their menu entry | ✅ |

## Phase 5 — Authentication
Login/logout, 15-min access token in memory + rotating httpOnly refresh cookie with **reuse detection**, lockout after 5 failures, generic errors, invitations (single-use, 72h, resend/revoke — API and **UI**), accept-invite, forgot/reset password (single-use, revokes sessions), change password, logout-all, instant kill-switch for disabled users (token + sockets), presence (Online/Busy/Idle/Offline) with idle detection, **bilingual e-mails**, audit of auth events — ✅ (tests: `auth.test.ts`, `realtime.test.ts`). Profile page (change password, sign out everywhere) 🟢.

## Phase 6 — Departments, teams, users
Departments CRUD ✅/🟢 · Teams CRUD with unlimited size/count, leader assignment (one per team), deactivate-instead-of-delete when history exists ✅ · Users: create/invite, edit, disable/enable (reports pending work), move between teams with history ✅ · **Leader limited to his own team/department, cannot create admin-level roles (no privilege escalation)** ✅ · UI: departments, teams (drawer), users (filters, invitations tab, reassignment entry point) 🟢.

## Phase 7 — Roles, permissions, data protection
Permission catalog (69 keys) ✅ · default roles + create/clone/edit custom roles, many users per role ✅ · per-user ALLOW/DENY overrides with expiry ✅ · effective-permissions view (UI) 🟢 · data scopes own/team/department/all applied through one function ✅ · **phone masked in the backend** for every response/socket/search/export path, full number only for Super Admin and the owning team's leader ✅ (response scanner test) · out-of-scope objects answer **404** ✅ · exports need `customer.export`, are audited and formula-safe ✅ · authorisation matrix test ⚠️ (covers the main routes × roles, not literally every route × every role).

## Phase 8 — WhatsApp & Facebook
Signed webhooks on the raw body ✅ · idempotency (event hash + unique message id) ✅ · Page A → Team A / Page B → Team B, dynamic number of pages/numbers ✅ · media downloaded to private storage ✅ · delivery statuses (forward-only) ✅ · outbound text/media/template ✅ · 24-hour window + approved-template list ✅ · Messenger display-name lookup ✅ · failures kept as FAILED, channel flagged `NEEDS_ATTENTION` and admins notified, failed-event list + retry (API and UI) ✅/🟢 · tokens encrypted, never returned ✅ · `docs/META_SETUP.md` ✅.
⚠️ **Not tested against real Meta** (needs your Business/App/tokens): everything is verified with Meta-format payloads and a mock provider. ⚠️ Messenger "human agent" tag (replies after 24h) is not implemented.

## Phase 9 — Unified inbox
Conversation list with filters (channel, page/number, status, qualification, assignee, unread, escalated, **date range**) and search ✅ · chat with attachments (**upload progress**), emoji, status ticks, template picker ✅/🟢 · internal notes (never sent, tested) ✅ · help-to-leader with notification + SLA timer, accept/resolve/take-over ✅ · assign/reassign with history ✅ · qualification toggle ✅ · realtime (only the assigned agent, his leader, admins — tested) ✅ · leader live board: presence, in-chat/free, open chats, last reply, average first response, slow-responder flag ✅.
❌ typing indicator, message reactions.

## Phase 10 — Distribution & leads
Lead auto-created once per contact/channel ✅ · round-robin / least-loaded / manual among **online** agents under a per-team cap ✅ · waiting queue picked up when an agent comes online ✅ · history of every assignment ✅ · potential / not potential (+ bulk) ✅ · lead → customer, cross-channel merge by a leader ✅ · leads table **and kanban board** 🟢 · saved filters 🟢 (stored per browser, not on the server).

## Phase 11 — Customer files, contracts, reassignment
Customer profile page, file with reference `CF-YYYY-NNNNNN` (concurrency-safe) ✅ · **three payment cases** computed on the server ✅ · **Translation Required** checkbox → separate fee line ✅ · total = service + translation, remaining auto ✅ · **commission base = service only** ✅ · **operations can add translation but never edit the service price** ✅ · price edits after submission need permission + reason, with price history ✅ · fixed payment-details message sent into the chat + payment request ✅ · documents upload per file with signed links ✅ · follow-up tasks (mine / team / overdue) ✅ · status machine with every later phase's states ✅ · **reassignment**: Reassign All / Bulk equal / Bulk manual, preview, permissions (Super Admin any, leader own team, agent none), atomic, history preserved, notifications, audit ✅ · reassignment wizard and disable-flow integration 🟢.
⚠️ Send-for-check, send-to-operations, treasury timers, auto-forward are Phases 12–13 (hooks and tables are ready).

## What only you can verify
1. Visual review in a real browser (I could not run one in my environment).
2. Real Meta connection (`docs/META_SETUP.md`).
3. `prisma migrate dev` on your machine (note in `docs/DATABASE.md`).
