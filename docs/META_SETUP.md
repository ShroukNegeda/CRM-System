# Connecting Facebook Pages & WhatsApp (Meta)

The code is finished and tested against Meta's payload formats (`META_MODE=mock`). Going live needs **your** Meta accounts:

1. **Meta Business Portfolio** — create/verify your business (business.facebook.com). Business verification is needed for production WhatsApp.
2. **Meta Developer App** (developers.facebook.com → Create App → *Business*). Add the **WhatsApp** and **Messenger** products.
3. **Facebook Pages (×2)** — Messenger → Settings: add both pages and generate a **Page access token** for each (use a System User permanent token in production).
4. **WhatsApp Business Account** — add your number. ⚠️ A number already used in the WhatsApp mobile/Business *app* must be migrated/deregistered before it can run on the Cloud API — check eligibility first. Copy the **Phone number ID**.
5. **Webhooks** (App → Webhooks):
   - Callback URLs: `https://YOUR-DOMAIN/webhooks/whatsapp` (WhatsApp) and `https://YOUR-DOMAIN/webhooks/messenger` (Pages). Verification is answered by `GET /webhooks/meta`.
   - Verify token = the value of `META_VERIFY_TOKEN`.
   - Fields: WhatsApp → `messages`; Page → `messages`, `messaging_postbacks`, `message_deliveries`, `message_reads`.
6. **Backend env**: `META_MODE=live`, `META_APP_SECRET` (App → Settings → Basic), `META_VERIFY_TOKEN`.
7. **In the CRM** (Channels page, Super Admin): add each Page / WhatsApp number with its *external id* (Page ID / Phone number ID), its token, and the **sales team that receives its messages**. Page A → Team A, Page B → Team B; nobody sees the other team's chats.
8. **App Review** (to message real customers): `pages_messaging`, `pages_manage_metadata`, `whatsapp_business_messaging`, `whatsapp_business_management`.
9. **Templates**: WhatsApp allows free-form replies only within 24h of the customer's last message. Outside it, send an *approved template* (the inbox shows a Template button; the API answers `WINDOW_CLOSED` otherwise).
10. Go-live checklist: HTTPS + valid certificate, webhook verified, a test message from each page/number lands in the right team, token-rotation plan.

Built-in security: webhook **signature (X-Hub-Signature-256) is verified on the raw body**; payloads are stored once (idempotent); tokens are encrypted at rest and never returned by the API; failed events are visible and retryable (`GET /api/channels/webhook-events/failed`).
> Meta Marketing API (ad-spend sync) is a separate integration that belongs to the Ads phase.
