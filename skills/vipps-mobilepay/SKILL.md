---
name: vipps-mobilepay
description: "Integrate Vipps MobilePay payments into web backends, with TypeScript helpers and framework-neutral API guidance. ALWAYS use this skill when the user mentions: Vipps, MobilePay, Norwegian payments, Danish payments, Finnish payments, Nordic payment processing, Scandinavian billing, or wants to accept payments in NOK/DKK/EUR via Vipps MobilePay. Covers ePayment (one-time purchases), ePayment Express, Recurring (subscriptions), Login, and HMAC-authenticated webhooks. Also trigger for captures, refunds, webhook verification, test credentials, and Node.js, Python/FastAPI, or other server integrations."
---

# Vipps MobilePay Integration

## Quick start — pick your path

> **TL;DR:** Copy `scripts/vipps-client.ts` into your project as `lib/vipps.ts`, set up env vars, then follow the pattern for your use case below.

| I want to... | API to use | Reference file |
|---|---|---|
| Add a "Pay with Vipps" button | **ePayment** | `references/epayment.md` |
| Replace my entire checkout (payment + shipping + address) | **Checkout** | `references/checkout.md` |
| Set up subscriptions or recurring billing | **Recurring** | `references/recurring.md` |
| Add "Log in with Vipps" | **Login** | `references/login.md` |
| Listen for payment status changes in real time | **Webhooks** | `references/webhooks.md` |

**Official docs:** https://developer.vippsmobilepay.com/

## Source-of-truth and production rules

The provider's current OpenAPI specifications and product documentation are authoritative; do not infer payloads, event names, or identifiers from old MobilePay integrations. Before implementing, check the current ePayment, Recurring, and Webhooks specifications. In particular:

- ePayment operations use the merchant-created **`reference`**. The create response returns `reference` and `redirectUrl`; do not model a `paymentId` as the ePayment operation identifier.
- `pspReference` identifies a provider operation (create, capture, cancel, or refund), and changes between operations. Store it for reconciliation and event deduplication; never use it in the reference path for GET/capture/cancel/refund.
- Save the merchant reference before redirecting. It must be 8–64 characters and match `^[a-zA-Z0-9-]+$`.
- Persist one idempotency key per logical mutation and reuse it for a network retry. Generating a fresh key on retry can create duplicate payments, agreements, or charges.
- A redirect is only a UX transition. Use a verified webhook and/or a server-side GET before granting access, fulfilling, capturing, or changing local state.
- Webhook authentication is **not** a simple HMAC of the body. It signs the method, path/query, date, host, and SHA-256 hash of the raw body. Use the bundled verifier or the official algorithm in `references/webhooks.md`.
- Use an HTTPS `returnUrl`/merchant URL that works without a browser session. The provider may open it in the default browser, another tab, or not at all.

---

## Step 1: Set up the Vipps client

Copy the bundled helper script into the project:

```bash
cp <skill-path>/scripts/vipps-client.ts lib/vipps.ts
```

This gives you:
- **`getAccessToken()`** — exchanges API keys for a JWT, caches it until near-expiry
- **`vippsHeaders()`** — builds the standard headers every Vipps request needs
- **`vippsFetch()`** — convenience wrapper that handles auth, headers, and idempotency automatically
- **`verifyWebhookSignature()`** — HMAC-SHA256 verification for incoming webhooks (timing-safe)
- **`toMinorUnits()` / `fromMinorUnits()`** — convert between human-readable amounts and Vipps minor units

Then update `"Vipps-System-Name"` in the headers to match the project name.

## Step 2: Environment variables

Create `.env.local` (or equivalent) with these values from the [Vipps portal](https://portal.vipps.no):

```env
VIPPS_CLIENT_ID=your_client_id
VIPPS_CLIENT_SECRET=your_client_secret
VIPPS_SUBSCRIPTION_KEY=your_ocp_apim_subscription_key
VIPPS_MSN=your_merchant_serial_number
VIPPS_WEBHOOK_SECRET=your_webhook_hmac_secret
NEXT_PUBLIC_BASE_URL=https://your-app.example.com
```

For Login, add separately:
```env
VIPPS_LOGIN_CLIENT_ID=your_login_client_id
VIPPS_LOGIN_CLIENT_SECRET=your_login_client_secret
```

## Step 3: Read the relevant API reference

Each API has its own detailed reference with endpoints, request/response examples, and complete Next.js integration patterns. Read the one that matches what you're building:

- **ePayment API** (one-time payments): Read `references/epayment.md`
- **Checkout API** (full checkout experience): Read `references/checkout.md`
- **Recurring API** (subscriptions): Read `references/recurring.md`
- **Login API** (OAuth2/OIDC): Read `references/login.md`
- **Webhooks** (event notifications): Read `references/webhooks.md`

---

## Environments

| Environment | Base URL | Notes |
|---|---|---|
| **Test (sandbox)** | `https://apitest.vipps.no` | Auto-selected when `NODE_ENV !== "production"` |
| **Production** | `https://api.vipps.no` | Auto-selected when `NODE_ENV === "production"` |

Always build and test against the test environment first. Create or retrieve test users through the Vipps MobilePay portal and use a user in the same market and currency as the test sales unit. Do not put test phone numbers into production, and do not assume a hard-coded phone number auto-approves payments. Freestanding `CARD` ePayment is not available in the test environment.

## Authentication

Every API call requires an access token. The bundled `vippsFetch()` handles this automatically, but here's what happens under the hood:

```typescript
// POST /accesstoken/get with client_id, client_secret, subscription key, and MSN in headers
// Returns { access_token, token_type, expires_in, ext_expires_in }
// Token lasts ~1h in test, ~24h in production
```

### Standard headers for all API requests

```typescript
{
  "Content-Type": "application/json",
  "Authorization": "Bearer <access_token>",
  "Ocp-Apim-Subscription-Key": "<subscription_key>",
  "Merchant-Serial-Number": "<msn>",
  "Idempotency-Key": "<uuid>",        // for POST/PUT/PATCH
  "Vipps-System-Name": "your-app",
  "Vipps-System-Version": "1.0.0",
}
```

The `Idempotency-Key` lets you safely retry requests without creating duplicates. Generate a unique UUID for each new operation, but reuse the same key when retrying.

## Amount format

Amounts are always in **minor units** (oere/cents). This is the single most common mistake — getting it wrong means charging 100x too much or too little.

| Human-readable | Minor units | Code |
|---|---|---|
| 100.00 NOK | `10000` | `toMinorUnits(100)` |
| 49.99 NOK | `4999` | `toMinorUnits(49.99)` |
| 1.00 NOK | `100` | `toMinorUnits(1)` |

```typescript
const amount = {
  currency: "NOK",  // or "DKK", "EUR"
  value: 4999,      // = 49.99 NOK
};
```

## Integration patterns by framework

### Next.js (App Router)

Use Route Handlers for the backend API calls:

```
app/
  api/
    vipps/
      create-payment/route.ts   # POST — creates payment, returns redirect URL
      callback/route.ts         # POST — webhook from Vipps
      capture/route.ts          # POST — capture after fulfillment
  checkout/
    page.tsx                    # "Pay with Vipps" button
    return/page.tsx             # Landing page after Vipps redirect
```

### Payload CMS

Integrate Vipps in custom endpoints or collection hooks:

```typescript
// 1. Create a custom API endpoint for initiating payment
// 2. Use Payload's afterChange hook on Orders to trigger capture
// 3. Handle the Vipps webhook callback to update order status
```

### Express / Fastify / other Node.js

The `lib/vipps.ts` helper is framework-agnostic. Just use `vippsFetch()` in your route handlers and parse the webhook body with your framework's raw body parser.

## Common pitfalls

1. **Don't trust the redirect URL alone.** After the user returns from Vipps, always verify payment status server-side via `GET /epayment/v1/payments/{reference}` or via webhooks. The return redirect only means the user came back — not that payment succeeded.

2. **Token caching matters.** Don't request a new access token for every API call. The bundled helper caches automatically, but if you roll your own, make sure to cache and refresh before expiry.

3. **Amounts are in minor units.** 100 NOK = `10000`, not `100`. Use `toMinorUnits()` and `fromMinorUnits()` from the helper to avoid mistakes.

4. **The `reference` field must be unique** per sales unit (MSN). Use a combination of order ID + random suffix: `order-${orderId}-${crypto.randomUUID().slice(0, 8)}`.

5. **Use the test environment** during development. The helper auto-switches based on `NODE_ENV`.

6. **Webhook secrets are shown only once.** When you register a webhook via the API, save the returned `secret` immediately as `VIPPS_WEBHOOK_SECRET`.

7. **Respond to webhooks fast.** Return 2xx within a few seconds. Do heavy processing (order fulfillment, emails) asynchronously. Vipps retries on timeout.

8. **Don't modify the `redirectUrl`** returned by create payment — open it exactly as-is. Never embed it in an iframe (use Checkout API for iframes).

9. **Capture reflects fulfillment.** For digital services, a deliberate immediate-capture policy may be appropriate after server-side authorization verification. For physical goods, capture only when ready to dispatch and verify the captured amount before shipping.

10. **Recurring is merchant-scheduled.** An active agreement does not automatically create future charges. Schedule them durably, use `retryDays >= 2`, and protect the scheduler with a database uniqueness constraint or lock.

11. **Use webhooks first, polling second.** Start a polling fallback after five seconds, then poll about every two seconds while the flow remains pending. Back off on HTTP 429, stop at a terminal state, and do not make the redirect a prerequisite for reconciliation.

12. **Treat transient provider responses carefully.** Preserve the original idempotency key and identical body when retrying. Retry HTTP 423 only after the resource lock is released; surface RFC 7807 error data and its `traceId`/`extraDetails` in safe operational logs.

13. **Respect payment expiry.** The standard payment window is ten minutes (five minutes to open and five to approve). Do not mark a payment failed or cancel its order early; an `EXPIRED` payment is final, so create a new payment for a retry.

14. **Protect app-switch and redirect UX.** Use ePayment `WEB_REDIRECT` and open the returned URL directly from the customer's click/tap. Do not put it in an iframe/web view or trigger it from `useEffect`, timers, or script-driven `window.location` redirects. Return pages must work without cookies or the originating browser session.

15. **Register reachable webhook endpoints.** Webhook URLs must be public HTTPS endpoints with no redirect hop. Keep their response path fast, use normal ports, and reconcile registration drift instead of registering duplicates (the provider permits up to 25 registrations per event per MSN).
