# ePayment API Reference

The ePayment API handles one-time payments — both online and in-store. It replaces the older eCom API.

**API base path:** `/epayment/v1`
**Full docs:** https://developer.vippsmobilepay.com/docs/APIs/epayment-api/

## Table of contents

- [Endpoints](#endpoints)
- [Create payment](#create-payment)
- [Payment states](#payment-states)
- [Get payment details](#get-payment-details)
- [Capture payment](#capture-payment)
- [Refund payment](#refund-payment)
- [Cancel payment](#cancel-payment)
- [Next.js example: complete flow](#nextjs-example-complete-payment-flow)
- [Gotchas & tips](#gotchas--tips)

## Endpoints

| Operation | Method | Path |
|-----------|--------|------|
| Create payment | POST | `/epayment/v1/payments` |
| Get payment | GET | `/epayment/v1/payments/{reference}` |
| Get payment event log | GET | `/epayment/v1/payments/{reference}/events` |
| Capture payment | POST | `/epayment/v1/payments/{reference}/capture` |
| Refund payment | POST | `/epayment/v1/payments/{reference}/refund` |
| Cancel payment | POST | `/epayment/v1/payments/{reference}/cancel` |

## Create payment

```typescript
const res = await vippsFetch("/epayment/v1/payments", {
  method: "POST",
  body: JSON.stringify({
    amount: {
      currency: "NOK",
      value: 4999, // 49.99 NOK in minor units
    },
    paymentMethod: {
      type: "WALLET", // "WALLET" or "CARD"
    },
    customer: {
      phoneNumber: "4712345678", // Optional for WEB_REDIRECT
    },
    reference: `order-${orderId}`, // Must be unique per MSN
    returnUrl: `${process.env.BASE_URL}/checkout/return?reference=order-${orderId}`,
    userFlow: "WEB_REDIRECT",
    paymentDescription: "Order #123 - 1x Widget",
  }),
});

const { redirectUrl, reference } = await res.json();
// Redirect the user to redirectUrl
```

### UserFlow options

| Flow | Use when | Notes |
|------|----------|-------|
| `WEB_REDIRECT` | Standard online payments | User is redirected to Vipps landing page, then to `returnUrl`. **Recommended default.** |
| `NATIVE_REDIRECT` | Mobile app-to-app | Direct app switch. Not recommended — use WEB_REDIRECT instead for better compatibility. |
| `PUSH_MESSAGE` | You know the customer's phone number | Sends push notification directly. Requires approval from Vipps. Requires `customer.phoneNumber`. |
| `QR` | In-store, kiosk, or display | Returns a QR code the customer scans. Set `customerInteraction: "CUSTOMER_PRESENT"`. |

### Payment method types

- `WALLET` — User pays via the Vipps/MobilePay app. Includes delegated SCA (Strong Customer Authentication).
- `CARD` — User enters card details + 3D Secure. Not available in test environment.

### Optional fields

```typescript
{
  // All the required fields above, plus:
  expiresAt: "2026-06-01T00:00:00Z",       // Payment expiry (for long-living payments)
  minimumUserAge: 18,                        // Age restriction
  customerInteraction: "CUSTOMER_PRESENT",   // For QR / in-store
  receipt: { /* order line items */ },        // Digital receipt
  profile: { scope: "name email phoneNumber" }, // Request user profile data
  metadata: { myInternalId: "abc123" },      // Custom metadata (string values only)
}
```

## Payment states

```
CREATED → AUTHORIZED → CAPTURED (success)
                     → CANCELLED
                     → REFUNDED (after capture)
         → ABORTED (user cancelled or timeout)
         → EXPIRED
         → FAILED
```

The normal flow for online payments:
1. `CREATED` — Payment initiated
2. `AUTHORIZED` — User approved in the app, funds reserved
3. `CAPTURED` — Merchant captured the funds (money transferred)

## Get payment details

```typescript
const res = await vippsFetch(`/epayment/v1/payments/${reference}`);
const payment = await res.json();

// payment.state will be one of: CREATED, AUTHORIZED, CAPTURED, etc.
// payment.amount.value — the original amount
// payment.aggregate — summary of captured, refunded, cancelled amounts
```

Always check payment status server-side after the user returns from Vipps. The `returnUrl` redirect alone does not confirm successful payment.

## Capture payment

After the user has authorized and you're ready to fulfill the order:

```typescript
const res = await vippsFetch(`/epayment/v1/payments/${reference}/capture`, {
  method: "POST",
  body: JSON.stringify({
    modificationAmount: {
      currency: "NOK",
      value: 4999, // Can be less than or equal to authorized amount
    },
  }),
});
```

You can do partial captures — just specify a lower amount. The remaining authorized amount can be captured later or cancelled. Capture immediately before releasing the product or service, verify `aggregate.capturedAmount` equals the intended amount, and cancel any unused authorization promptly.

Capture deadlines depend on the sales unit's market: Norway permits capture for up to 180 days, while Danish and Finnish sales units have a 14-day window unless Vipps MobilePay grants an extension. Partial capture must also be enabled for Danish and Finnish sales units.

## Refund payment

After capture, you can refund (full or partial):

```typescript
const res = await vippsFetch(`/epayment/v1/payments/${reference}/refund`, {
  method: "POST",
  body: JSON.stringify({
    modificationAmount: {
      currency: "NOK",
      value: 4999,
    },
  }),
});
```

## Cancel payment

Cancel an authorized (but not yet captured) payment:

```typescript
const res = await vippsFetch(`/epayment/v1/payments/${reference}/cancel`, {
  method: "POST",
});
```

## Next.js example: complete payment flow

### Route handler — create payment

```typescript
// app/api/vipps/create-payment/route.ts
import { NextRequest, NextResponse } from "next/server";
import { vippsFetch } from "@/lib/vipps";
import crypto from "crypto";

export async function POST(req: NextRequest) {
  const { orderId, amount, description } = await req.json();

  const reference = `order-${orderId}-${crypto.randomUUID().slice(0, 8)}`;

  const res = await vippsFetch("/epayment/v1/payments", {
    method: "POST",
    body: JSON.stringify({
      amount: { currency: "NOK", value: amount },
      paymentMethod: { type: "WALLET" },
      reference,
      returnUrl: `${process.env.NEXT_PUBLIC_BASE_URL}/checkout/return?reference=${reference}`,
      userFlow: "WEB_REDIRECT",
      paymentDescription: description,
    }),
  });

  if (!res.ok) {
    const error = await res.json();
    return NextResponse.json({ error }, { status: res.status });
  }

  const data = await res.json();
  // Save reference to your database linked to the order

  return NextResponse.json({
    redirectUrl: data.redirectUrl,
    reference,
  });
}
```

### Return page — verify payment

```typescript
// app/checkout/return/page.tsx
import { vippsFetch } from "@/lib/vipps";
import { redirect } from "next/navigation";

export default async function ReturnPage({
  searchParams,
}: {
  searchParams: Promise<{ reference: string }>;
}) {
  const { reference } = await searchParams;

  const res = await vippsFetch(`/epayment/v1/payments/${reference}`);
  const payment = await res.json();

  if (payment.state === "AUTHORIZED") {
    // Payment successful — update order status in your database
    // Capture can happen now or later (e.g., when shipping)
    return (
      <div>
        <h1>Payment successful!</h1>
        <p>Your order has been confirmed.</p>
      </div>
    );
  }

  if (payment.state === "ABORTED" || payment.state === "FAILED") {
    redirect("/checkout?error=payment-failed");
  }

  return <div><p>Processing your payment...</p></div>;
}
```

### Capture route handler

```typescript
// app/api/vipps/capture/route.ts
import { NextRequest, NextResponse } from "next/server";
import { vippsFetch } from "@/lib/vipps";

export async function POST(req: NextRequest) {
  const { reference, amount } = await req.json();

  const res = await vippsFetch(`/epayment/v1/payments/${reference}/capture`, {
    method: "POST",
    body: JSON.stringify({
      modificationAmount: { currency: "NOK", value: amount },
    }),
  });

  if (!res.ok) {
    const error = await res.json();
    return NextResponse.json({ error }, { status: res.status });
  }

  return NextResponse.json({ success: true });
}
```

## Gotchas & tips

1. **`reference` must be unique per MSN.** Use `order-${orderId}-${randomSuffix}` to avoid collisions. If you reuse a reference, the API returns a 409 Conflict.

   The reference is the ePayment identifier for GET, capture, refund, and cancel. The create response contains `reference` and `redirectUrl`; do not replace the reference with a provider-specific `paymentId` field.

2. **Capture windows depend on market.** Norway allows up to 180 days; Danish and Finnish sales units have a 14-day window unless explicitly extended. For physical goods, capture when you ship; for digital goods, capture when the service is released.

3. **Partial captures are cumulative.** You can capture in multiple steps (e.g., ship items separately), as long as the total doesn't exceed the authorized amount.

4. **`CARD` payment method is not available in test.** Only `WALLET` works in the test environment. Test card payments in production with small amounts.

5. **The `returnUrl` redirect does NOT mean payment succeeded.** The user might have cancelled, or the payment might still be processing. Always verify server-side.

6. **Error responses include a `type` field** with a machine-readable error code. Common ones: `INVALID_VALUE`, `RESOURCE_NOT_FOUND`, `IDEMPOTENCY_KEY_CONFLICT`.

7. **Reuse idempotency keys only for retries.** Persist the key with the local operation before sending a POST. A new checkout attempt needs a new key and reference; retrying the same attempt needs the original key.

8. **Keep the payment reference immutable.** `pspReference` changes for each create, capture, refund, and cancel operation. Keep it as operation metadata, use `reference` for every ePayment path, and use the event log to reconcile a disputed or interrupted flow.

9. **Handle provider backpressure.** Stop or slow polling on HTTP 429. Retry HTTP 423 only after a delay with the same operation idempotency key and identical request. Log safe RFC 7807 fields such as status, title, traceId, and extraDetails; never log credentials.

10. **QR and force-approve are specialized.** QR is a one-time in-person flow (`userFlow: "QR"`), not a browser checkout fallback. Force approve is test-environment only, does not support Express, and must never be included in production behavior.

11. **Wait out the payment timeout.** A normal payment has ten minutes in total: five minutes to open it and five minutes to approve. Do not cancel an order or show a final failure before that window ends. `EXPIRED` is terminal; create a fresh payment/reference if the customer wants to retry.

12. **Preserve universal-link behavior.** For browser and app flows use `WEB_REDIRECT`, then open the returned URL directly inside the payment button's user gesture. Iframes, web views, `window.location` redirects, and effect/timer-driven navigation can block app switching and harm conversion.

13. **Make return pages stateless.** The operating system can open the result URL in the user's default browser rather than the browser/session that initiated the payment. Pass only a non-secret correlation value, then poll or fetch server-side state; never require the initiating browser's cookie/session to reconcile payment.
