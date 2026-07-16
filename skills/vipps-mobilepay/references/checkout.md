# Checkout API Reference

The Checkout API provides an all-in-one checkout experience that combines payment, shipping, and user data collection. It wraps the ePayment, Login, and Recurring APIs into a single session.

**API base path:** `/checkout/v3`
**Full docs:** https://developer.vippsmobilepay.com/docs/APIs/checkout-api/

## Table of contents

- [When to use Checkout vs ePayment](#when-to-use-checkout-vs-epayment)
- [Endpoints](#endpoints)
- [Create a checkout session](#create-a-checkout-session)
- [Frontend integration](#frontend-integration)
- [Shipping integration](#shipping-integration)
- [External payment methods](#external-payment-methods)
- [Polling for session status](#polling-for-session-status)
- [Post-payment operations](#post-payment-operations)
- [Next.js example: full checkout flow](#nextjs-example-full-checkout-flow)
- [Gotchas & tips](#gotchas--tips)

## When to use Checkout vs ePayment

- **Checkout** — You want a complete checkout UI (shipping selection, address collection, payment) that Vipps hosts for you. Embed it as an iframe or redirect to it.
- **ePayment** — You already have your own checkout UI and just need the payment step.

## Endpoints

| Operation | Method | Path |
|-----------|--------|------|
| Create session | POST | `/checkout/v3/session` |
| Get session info | GET | `/checkout/v3/session/{sessionId}` |

Post-payment operations (capture, refund, cancel) use the **ePayment API** endpoints.

## Create a checkout session

```typescript
const res = await vippsFetch("/checkout/v3/session", {
  method: "POST",
  body: JSON.stringify({
    type: "PAYMENT", // "PAYMENT" or "SUBSCRIPTION"
    amount: {
      value: 49900, // 499.00 NOK
      currency: "NOK",
    },
    returnUrl: `${process.env.BASE_URL}/checkout/return`,
    callbackUrl: `${process.env.BASE_URL}/api/vipps/callback`,
    callbackAuthorizationToken: process.env.VIPPS_CALLBACK_SECRET!,
    paymentDescription: "Order #456",
    configuration: {
      elements: "PaymentAndContactInfo", // or "Full" or "PaymentOnly"
    },
    // Optional: prefill customer data
    prefillCustomer: {
      firstName: "Ola",
      lastName: "Nordmann",
      email: "ola@example.com",
      phoneNumber: "4712345678",
    },
  }),
});

const session = await res.json();
// session.token — session identifier
// session.checkoutFrontendUrl — URL for the checkout iframe/redirect
// session.pollingUrl — URL to poll for status
```

### Configuration elements

| Value | What's shown |
|-------|-------------|
| `Full` | Payment + shipping + address + contact info (default) |
| `PaymentAndContactInfo` | Payment + contact info (no shipping) |
| `PaymentOnly` | Payment method selection only |

## Frontend integration

### Option 1: Embedded iframe (recommended for webshops)

```html
<div id="vipps-checkout-frame-container"></div>
<script src="https://checkout.vipps.no/vippsCheckoutSDK.js"></script>
<script>
  const checkout = VippsCheckout({
    checkoutFrontendUrl: sessionData.checkoutFrontendUrl,
    iFrameContainerId: "vipps-checkout-frame-container",
    token: sessionData.token,
    language: "nb", // "nb", "en", "fi", "da"
  });
</script>
```

### Option 2: Full-page redirect

```html
<script src="https://checkout.vipps.no/vippsCheckoutSDK.js"></script>
<script>
  VippsCheckoutDirect({
    checkoutFrontendUrl: sessionData.checkoutFrontendUrl,
    token: sessionData.token,
    language: "nb",
  });
</script>
```

### In React / Next.js

```typescript
// components/VippsCheckoutEmbed.tsx
"use client";

import { useEffect, useRef } from "react";

declare global {
  interface Window {
    VippsCheckout: (config: any) => any;
  }
}

export function VippsCheckoutEmbed({
  checkoutFrontendUrl,
  token,
}: {
  checkoutFrontendUrl: string;
  token: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const script = document.createElement("script");
    script.src = "https://checkout.vipps.no/vippsCheckoutSDK.js";
    script.onload = () => {
      window.VippsCheckout({
        checkoutFrontendUrl,
        iFrameContainerId: "vipps-checkout-frame",
        token,
        language: "nb",
      });
    };
    document.head.appendChild(script);

    return () => {
      document.head.removeChild(script);
    };
  }, [checkoutFrontendUrl, token]);

  return <div id="vipps-checkout-frame" ref={containerRef} />;
}
```

## Shipping integration

Include shipping options in the session:

```typescript
{
  // ... other session fields
  logistics: {
    dynamicOptionsCallback: `${process.env.BASE_URL}/api/vipps/shipping-options`,
    // OR use fixed options:
    fixedOptions: [
      {
        brand: "POSTEN",
        amount: { value: 9900, currency: "NOK" },
        id: "posten-standard",
        title: "Posten - Standard",
        description: "Delivery in 3-5 business days",
        priority: 1,
      },
      {
        brand: "POSTNORD",
        amount: { value: 4900, currency: "NOK" },
        id: "postnord-pickup",
        title: "PostNord - Pickup point",
        description: "Delivery in 5-7 business days",
        priority: 2,
      },
    ],
  },
}
```

### Dynamic shipping callback

When using `dynamicOptionsCallback`, Vipps sends a POST with the customer's address to your endpoint. Return available shipping options:

```typescript
// app/api/vipps/shipping-options/route.ts
export async function POST(req: NextRequest) {
  const { streetAddress, postalCode, city, country } = await req.json();

  // Calculate shipping options based on address
  const options = await calculateShipping(postalCode, country);

  return NextResponse.json({
    fixedOptions: options.map((opt, i) => ({
      brand: opt.carrier,
      amount: { value: opt.priceMinorUnits, currency: "NOK" },
      id: opt.id,
      title: opt.title,
      description: opt.description,
      priority: i + 1,
    })),
  });
}
```

## External payment methods

You can add other payment options alongside Vipps:

```typescript
{
  externalPaymentMethods: [
    {
      paymentMethod: "Klarna",
      redirectUrl: `${process.env.BASE_URL}/checkout/klarna`,
    },
  ],
}
```

## Polling for session status

After the checkout completes, poll for the result:

```typescript
const res = await vippsFetch(session.pollingUrl.replace(VIPPS_BASE_URL, ""));
const result = await res.json();

// result.sessionState: "PaymentSuccessful" | "PaymentTerminated" | "SessionExpired"
// result.paymentMethod: "Wallet" | "Card"
// result.paymentDetails.state: "AUTHORISED"
// result.paymentDetails.amount: { value: 49900, currency: "NOK" }
```

### Terminal session states

| State | Meaning |
|-------|---------|
| `PaymentSuccessful` | Customer completed payment |
| `PaymentTerminated` | Customer cancelled or payment failed |
| `SessionExpired` | Session timed out (1 hour) |

## Post-payment operations

After a Checkout payment is authorized, use the **ePayment API** to capture, refund, or cancel. The `reference` from the checkout session maps to the ePayment reference. Capture deadlines depend on market: Norway permits up to 180 days, while Danish and Finnish sales units have a 14-day window unless Vipps MobilePay grants an extension.

## Next.js example: full checkout flow

```typescript
// app/api/vipps/create-checkout/route.ts
import { NextRequest, NextResponse } from "next/server";
import { vippsFetch } from "@/lib/vipps";

export async function POST(req: NextRequest) {
  const { orderId, amount, items } = await req.json();

  const res = await vippsFetch("/checkout/v3/session", {
    method: "POST",
    body: JSON.stringify({
      type: "PAYMENT",
      amount: { value: amount, currency: "NOK" },
      returnUrl: `${process.env.NEXT_PUBLIC_BASE_URL}/checkout/return?orderId=${orderId}`,
      callbackUrl: `${process.env.NEXT_PUBLIC_BASE_URL}/api/vipps/callback`,
      callbackAuthorizationToken: process.env.VIPPS_CALLBACK_SECRET!,
      paymentDescription: `Order #${orderId}`,
      configuration: { elements: "Full" },
    }),
  });

  if (!res.ok) {
    const error = await res.json();
    return NextResponse.json({ error }, { status: res.status });
  }

  return NextResponse.json(await res.json());
}
```

```typescript
// app/checkout/page.tsx
"use client";

import { useState, useEffect } from "react";
import { VippsCheckoutEmbed } from "@/components/VippsCheckoutEmbed";

export default function CheckoutPage() {
  const [session, setSession] = useState<{
    checkoutFrontendUrl: string;
    token: string;
  } | null>(null);

  useEffect(() => {
    fetch("/api/vipps/create-checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orderId: "123",
        amount: 49900,
        items: [{ name: "Widget", quantity: 1 }],
      }),
    })
      .then((res) => res.json())
      .then(setSession);
  }, []);

  if (!session) return <p>Loading checkout...</p>;

  return <VippsCheckoutEmbed {...session} />;
}
```

### Callback handler

```typescript
// app/api/vipps/callback/route.ts
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  // Verify the Authorization header matches your callbackAuthorizationToken
  const authToken = req.headers.get("authorization");
  if (authToken !== process.env.VIPPS_CALLBACK_SECRET) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const event = await req.json();

  // The callback contains the full session state with payment details,
  // shipping selection, and customer information.
  // Update your order in the database accordingly.

  return NextResponse.json({ ok: true });
}
```

## Gotchas & tips

1. **Checkout iframe needs HTTPS.** The Vipps SDK won't load in a plain HTTP iframe. Use HTTPS even in development (e.g., via ngrok or a local SSL proxy).

2. **The `callbackAuthorizationToken` is NOT an HMAC.** Unlike the Webhooks API, Checkout callbacks use a simple token comparison. Set a strong random string and check it in your callback handler.

3. **Sessions expire after 1 hour.** Don't create sessions too early — create them when the user is ready to pay.

4. **Post-payment operations use the ePayment API,** not the Checkout API. The Checkout API only handles session creation and status polling.

5. **The `amount` in the session must include shipping** if you're using `fixedOptions`. Calculate the total (items + shipping) before creating the session, or use `dynamicOptionsCallback` to let Vipps handle it.

6. **`VippsCheckout()` vs `VippsCheckoutDirect()`** — the first embeds an iframe, the second does a full-page redirect. Use the iframe for a smoother UX on desktop.

7. **The polling URL is absolute.** Strip the base URL prefix before passing it to `vippsFetch()`, which prepends the base URL itself.
