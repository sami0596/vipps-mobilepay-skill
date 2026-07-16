# Webhooks API Reference

The Webhooks API sends real-time notifications when payment events occur. Instead of polling for status, register a URL and Vipps will POST events to it.

**API base path:** `/webhooks/v1`
**Full docs:** https://developer.vippsmobilepay.com/docs/APIs/webhooks-api/

## Table of contents

- [Endpoints](#endpoints)
- [Register a webhook](#register-a-webhook)
- [Event types](#event-types)
- [Webhook payload format](#webhook-payload-format)
- [Verifying webhook authenticity](#verifying-webhook-authenticity)
- [Next.js webhook handler](#nextjs-webhook-handler)
- [Registering webhooks in test environment](#registering-webhooks-in-test-environment)
- [Gotchas & tips](#gotchas--tips)

## Endpoints

| Operation | Method | Path |
|-----------|--------|------|
| Register webhook | POST | `/webhooks/v1/webhooks` |
| List webhooks | GET | `/webhooks/v1/webhooks` |
| Delete webhook | DELETE | `/webhooks/v1/webhooks/{webhookId}` |

## Register a webhook

```typescript
const res = await vippsFetch("/webhooks/v1/webhooks", {
  method: "POST",
  body: JSON.stringify({
    url: `${process.env.BASE_URL}/api/vipps/webhook`,
    events: [
      "epayments.payment.created.v1",
      "epayments.payment.authorized.v1",
      "epayments.payment.captured.v1",
      "epayments.payment.cancelled.v1",
      "epayments.payment.refunded.v1",
      "epayments.payment.aborted.v1",
      "epayments.payment.terminated.v1",
      "epayments.payment.expired.v1",
    ],
  }),
});

const webhook = await res.json();
// webhook.id — webhook registration ID
// webhook.secret — HMAC secret for verifying webhook authenticity
// ⚠️ SAVE THIS SECRET — it's only returned once!
```

## Event types

### ePayment events

| Event | Triggered when |
|-------|---------------|
| `epayments.payment.created.v1` | Payment created |
| `epayments.payment.authorized.v1` | User approved payment |
| `epayments.payment.captured.v1` | Payment captured |
| `epayments.payment.cancelled.v1` | Payment cancelled |
| `epayments.payment.refunded.v1` | Payment refunded |
| `epayments.payment.aborted.v1` | User aborted payment |
| `epayments.payment.terminated.v1` | Payment terminated |
| `epayments.payment.expired.v1` | Payment expired |

### Recurring events

| Event | Triggered when |
|-------|---------------|
| `recurring.agreement-activated.v1` | Agreement approved by customer |
| `recurring.agreement-rejected.v1` | Agreement rejected |
| `recurring.agreement-stopped.v1` | Agreement cancelled |
| `recurring.agreement-expired.v1` | Agreement expired |
| `recurring.charge-reserved.v1` | Charge reserved |
| `recurring.charge-captured.v1` | Charge captured |
| `recurring.charge-canceled.v1` | Charge cancelled |
| `recurring.charge-refunded.v1` | Charge refunded |
| `recurring.charge-failed.v1` | Charge failed |
| `recurring.charge-creation-failed.v1` | Async charge creation failed |

### Checkout events

| Event | Triggered when |
|-------|---------------|
| `checkout.session.completed.v1` | Checkout session completed |

## Webhook payload format

```json
{
  "msn": "123456",
  "reference": "order-123-abc",
  "pspReference": "abc123def456",
  "name": "epayments.payment.authorized.v1",
  "amount": {
    "currency": "NOK",
    "value": 4999
  },
  "timestamp": "2026-03-18T12:00:00Z"
}
```

## Verifying webhook authenticity

When you register a webhook, you receive a `secret`. Do **not** verify a body-only HMAC. Vipps MobilePay requires an HMAC-SHA256 signature over `METHOD\\nPATH_AND_QUERY\\nDATE;HOST;CONTENT_HASH`, where `CONTENT_HASH` is the base64 SHA-256 hash of the exact raw body. Verify `x-ms-date`, `x-ms-content-sha256`, `Host`, and `Authorization`, and reject stale timestamps.

The bundled `scripts/vipps-client.ts` includes `verifyWebhookSignature()` which handles this with timing-safe comparison:

```typescript
import { verifyWebhookSignature } from "@/lib/vipps";

const body = await req.text(); // Raw body — NOT req.json()!
const date = req.headers.get("x-ms-date") ?? "";
const contentHash = req.headers.get("x-ms-content-sha256") ?? "";
const authorization = req.headers.get("authorization") ?? "";
const host = (req.headers.get("host") ?? "").split(":")[0];
const pathAndQuery = `${req.nextUrl.pathname}${req.nextUrl.search}`;

if (!verifyWebhookSignature(body, "POST", pathAndQuery, date, host, contentHash, authorization, process.env.VIPPS_WEBHOOK_SECRET!)) {
  return new Response("Invalid signature", { status: 401 });
}

const event = JSON.parse(body);
```

### Manual verification (if not using the helper)

Hash the raw body with SHA-256 and base64 encode it; it must equal `x-ms-content-sha256`. Then construct exactly `POST\\n<pathAndQuery>\\n<x-ms-date>;<host-without-port>;<content-hash>`, HMAC-SHA256 it with the webhook secret, base64 encode the result, and compare the full `Authorization` value using a timing-safe comparison. Do not parse JSON until both checks succeed.

```typescript
import crypto from "crypto";

function verifyWebhookSignature(
  body: string, method: string, pathAndQuery: string, date: string,
  host: string, contentHash: string, authorizationHeader: string,
  secret: string
): boolean {
  const actualHash = crypto.createHash("sha256").update(body).digest("base64");
  if (!safeEqual(actualHash, contentHash)) return false;
  const signed = `${method}\n${pathAndQuery}\n${date};${host};${contentHash}`;
  const signature = crypto.createHmac("sha256", secret).update(signed).digest("base64");
  const expected = `HMAC-SHA256 SignedHeaders=x-ms-date;host;x-ms-content-sha256&Signature=${signature}`;
  return safeEqual(authorizationHeader, expected);
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

## Next.js webhook handler

```typescript
// app/api/vipps/webhook/route.ts
import { NextRequest, NextResponse } from "next/server";
import { verifyWebhookSignature } from "@/lib/vipps";

export async function POST(req: NextRequest) {
  const body = await req.text();
  const date = req.headers.get("x-ms-date") ?? "";
  const contentHash = req.headers.get("x-ms-content-sha256") ?? "";
  const authorization = req.headers.get("authorization") ?? "";
  const host = (req.headers.get("host") ?? "").split(":")[0];
  const pathAndQuery = `${req.nextUrl.pathname}${req.nextUrl.search}`;

  // Verify signature
  if (!verifyWebhookSignature(body, "POST", pathAndQuery, date, host, contentHash, authorization, process.env.VIPPS_WEBHOOK_SECRET!)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  const event = JSON.parse(body);

  switch (event.name) {
    // ePayment events
    case "epayments.payment.authorized.v1":
      await updateOrderStatus(event.reference, "authorized");
      break;

    case "epayments.payment.captured.v1":
      await updateOrderStatus(event.reference, "captured");
      break;

    case "epayments.payment.aborted.v1":
    case "epayments.payment.cancelled.v1":
      await updateOrderStatus(event.reference, "cancelled");
      break;

    case "epayments.payment.refunded.v1":
      await updateOrderStatus(event.reference, "refunded");
      break;

    // Recurring events
    case "recurring.agreement-activated.v1":
      await activateSubscription(event.reference);
      break;

    case "recurring.agreement-stopped.v1":
      await deactivateSubscription(event.reference);
      break;

    case "recurring.charge-captured.v1":
      await markChargeComplete(event.reference);
      break;

    case "recurring.charge-failed.v1":
      await handleFailedCharge(event.reference);
      break;

    default:
      console.log(`Unhandled Vipps webhook event: ${event.name}`);
  }

  // Always respond 2xx quickly — Vipps retries on failure
  return NextResponse.json({ ok: true });
}
```

## Registering webhooks in test environment

The test environment webhook URL must be publicly accessible. During development, use a tunnel service:

```bash
# ngrok
ngrok http 3000
# Use the https URL as your webhook URL

# Or use Cloudflare Tunnel, localtunnel, etc.
```

### One-time setup script

You can create an API route to register the webhook once:

```typescript
// app/api/vipps/register-webhook/route.ts
// Call this once to set up webhooks, then save the returned secret
export async function POST(req: NextRequest) {
  const res = await vippsFetch("/webhooks/v1/webhooks", {
    method: "POST",
    body: JSON.stringify({
      url: `${process.env.NEXT_PUBLIC_BASE_URL}/api/vipps/webhook`,
      events: [
        "epayments.payment.authorized.v1",
        "epayments.payment.captured.v1",
        "epayments.payment.cancelled.v1",
        "epayments.payment.refunded.v1",
        "epayments.payment.aborted.v1",
        "recurring.agreement-activated.v1",
        "recurring.agreement-stopped.v1",
        "recurring.charge-captured.v1",
        "recurring.charge-failed.v1",
      ],
    }),
  });

  const data = await res.json();
  // ⚠️ Save data.secret as VIPPS_WEBHOOK_SECRET — shown only once!
  return NextResponse.json(data);
}
```

## Gotchas & tips

1. **The webhook `secret` is only returned ONCE** — when you register. If you lose it, you need to delete the webhook and register a new one.

2. **Read the raw body, not JSON.** Use `req.text()` to get the raw string for HMAC verification, then `JSON.parse()` it after verification passes. Using `req.json()` first will break the signature check.

3. **Respond quickly — within a few seconds.** Do heavy processing (order fulfillment, emails, database updates) asynchronously. If you don't respond in time, Vipps will retry the webhook.

4. **Expect duplicate events.** Vipps may send the same event multiple times (retries, network issues). Use `reference` + `name` + `pspReference` as the deduplication key. `pspReference` identifies the provider operation and differs between create, capture, refund, and cancel. Make handlers idempotent and never replace the stored merchant reference with it.

5. **Don't rely solely on webhooks.** Always verify payment status with a GET call before fulfilling orders. Webhooks complement server-side verification — they don't replace it.

6. **The webhook URL must be HTTPS** and publicly accessible, and it must not redirect to another URL. Use a normal reachable port (for example 443) and reconcile existing registrations before creating another; Vipps MobilePay permits up to 25 registrations per event per MSN. Use ngrok or a similar HTTPS tunnel during development.

7. **Validate the official signed headers.** A body-only HMAC is not the Vipps MobilePay webhook protocol. Verify `x-ms-content-sha256` and the signed method/path/query/date/host string with a timing-safe comparison.

8. **Register for only the events you need.** This reduces noise and makes your handler simpler. You can always add more events later by registering a new webhook.

9. **Use polling when webhook delivery is delayed.** Start the fallback after an appropriate timeout (Vipps MobilePay suggests five seconds, then roughly every two seconds). Reconcile the payment by merchant reference and stop at a terminal outcome.
