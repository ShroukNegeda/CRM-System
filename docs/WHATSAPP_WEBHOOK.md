# WhatsApp Cloud API webhook

## CRM callback

Configure the WhatsApp webhook callback as:

`https://<public-api-host>/api/webhooks/meta/whatsapp`

The same URL handles Meta's GET subscription verification and signed POST event delivery. The API captures the exact JSON request bytes before parsing, validates `X-Hub-Signature-256` using `META_APP_SECRET`, persists an idempotent webhook event, and queues message/status processing through the existing channel pipeline. Incoming messages use the existing conversation, message, assignment, Lead, notification, and Socket.IO logic.

## Backend environment

Set these variables in the API service's secret/configuration store. Do not put real values in source control, `.env.example`, or the frontend:

- `WHATSAPP_VERIFY_TOKEN`: a random value used only for the GET handshake on this callback.
- `META_APP_SECRET`: Meta App Secret used to verify signed POST requests.
- `META_MODE=live`: selects real channel-provider behavior for outbound operations and live health checks.
- `META_APP_ID`: used by the existing channel health checks.
- `META_WEBHOOK_URL`: the exact public HTTPS callback URL above, used by existing channel health checks.

Generate a verification token locally with a cryptographically secure random generator, for example:

```sh
openssl rand -hex 32
```

Copy that value into the API environment as `WHATSAPP_VERIFY_TOKEN` and into Meta's Verify Token field. Never send it to the browser or include it in logs/reports.

`META_VERIFY_TOKEN` remains for the legacy shared Meta callback at `/webhooks/meta`; the dedicated WhatsApp callback uses `WHATSAPP_VERIFY_TOKEN` and does not fall back to channel-level tokens.

## Local verification

The local API listens on port 4000 at `http://127.0.0.1:4000`. You can test the GET handshake and rejected POST requests locally without a public tunnel. Meta's dashboard verification and actual deliveries do require a publicly reachable HTTPS URL; do not expose this local server until intentionally setting up that external callback.

The Channels page's generic fallback still displays the legacy `/webhooks/meta` path when `META_WEBHOOK_URL` is unset. For WhatsApp, use the dedicated `/api/webhooks/meta/whatsapp` path above; the legacy callback remains for the existing shared integration.

After setting a local verification token and restarting the API, test the GET handshake locally. This prompts for the token without echoing it:

```powershell
$secureToken = Read-Host 'Local WHATSAPP_VERIFY_TOKEN' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
try {
  $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  $uri = 'http://127.0.0.1:4000/api/webhooks/meta/whatsapp?hub.mode=subscribe&hub.verify_token=' + [uri]::EscapeDataString($token) + '&hub.challenge=local-check'
  $response = Invoke-WebRequest -Uri $uri -Method Get -UseBasicParsing
  "HTTP $([int]$response.StatusCode)"
  $response.Headers['Content-Type']
  $response.Content
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  Remove-Variable token -ErrorAction SilentlyContinue
}
```

A valid request returns HTTP 200 and the plain text `local-check`; an invalid or incomplete request returns HTTP 403.

To exercise POST locally, use Meta's webhook test delivery after configuring the callback, or submit a WhatsApp Cloud API sample payload signed with the test App Secret to the same callback. The `X-Hub-Signature-256` header must be the HMAC-SHA256 of the exact raw request body, prefixed with `sha256=`. An invalid signature returns 401. The dedicated endpoint accepts only `object: "whatsapp_business_account"`.

The CRM acknowledges accepted events after durable event persistence; processing runs asynchronously. Inspect the existing channel webhook failure/retry view if an event is accepted but Inbox processing fails. A successful handshake alone does not establish that an incoming real message reached the Inbox.

## Meta Developer Dashboard

In the Meta Developer App, open **Webhooks** and configure the **WhatsApp Business Account** object:

1. Set Callback URL to `https://<public-api-host>/api/webhooks/meta/whatsapp`.
2. Set Verify Token to the exact value configured as `WHATSAPP_VERIFY_TOKEN` on the API.
3. Complete Meta's Verify and Save handshake.
4. Subscribe the `messages` field at minimum. This field includes inbound messages and WhatsApp message status updates.
5. Ensure the app is subscribed to the intended WhatsApp Business Account and that the CRM's channel account uses the matching Phone Number ID and team.

The CRM does not register, migrate, or disconnect phone numbers. Keep the WhatsApp Business App/mobile setup unchanged unless an administrator separately decides to change it. Meta asset ownership, app permissions/review, WABA subscription, phone-number eligibility, and production HTTPS hosting are administrator/external tasks.

## Persistence prerequisite and verification limits

The existing durable webhook worker uses the Prisma `WebhookEvent` model. Migration `20261120000000_meta_webhook_durable_processing` is applied to the current CRM database. Verify migration status separately for every other environment before enabling the callback there.

Automated API workflow tests use the project's `resetDb()` helper, which truncates public tables. Do not run those tests against a development or production database. The pure unit suite is safe for local execution; integration coverage should only run after an isolated test database is explicitly configured.
