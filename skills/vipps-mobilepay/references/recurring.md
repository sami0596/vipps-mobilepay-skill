# Recurring API Reference

The Recurring API handles subscriptions and recurring billing. Customers approve an "agreement" once, then you create charges against it on a schedule.

**API base path:** `/recurring/v3`
**Full docs:** https://developer.vippsmobilepay.com/docs/APIs/recurring-api/

## Table of contents

- [Key concepts](#key-concepts)
- [Endpoints](#endpoints)
- [Create an agreement](#create-an-agreement)
- [Agreement states](#agreement-states)
- [Create a charge](#create-a-charge)
- [Charge states](#charge-states)
- [Capture, refund, cancel a charge](#capture-a-charge-for-reserve_capture)
- [Update an agreement](#update-an-agreement)
- [Next.js example: subscription flow](#nextjs-example-subscription-flow)
- [Gotchas & tips](#gotchas--tips)

## Key concepts

- **Agreement** — A contract between merchant and customer. Customer approves it in the Vipps app. Once active, you can charge against it.
- **Charge** — An individual payment within an agreement. You create these manually — they don't auto-generate. Each charge has a due date when Vipps will attempt to collect.

This distinction is important: Vipps does **not** auto-charge subscribers. You must create each charge yourself (typically via a cron job or scheduled task).

## Endpoints

### Agreements

| Operation | Method | Path |
|-----------|--------|------|
| List agreements | GET | `/recurring/v3/agreements` |
| Create agreement | POST | `/recurring/v3/agreements` |
| Get agreement | GET | `/recurring/v3/agreements/{agreementId}` |
| Update agreement | PATCH | `/recurring/v3/agreements/{agreementId}` |

### Charges

| Operation | Method | Path |
|-----------|--------|------|
| List charges | GET | `/recurring/v3/agreements/{agreementId}/charges` |
| Create charge | POST | `/recurring/v3/agreements/{agreementId}/charges` |
| Get charge | GET | `/recurring/v3/agreements/{agreementId}/charges/{chargeId}` |
| Capture charge | POST | `/recurring/v3/agreements/{agreementId}/charges/{chargeId}/capture` |
| Refund charge | POST | `/recurring/v3/agreements/{agreementId}/charges/{chargeId}/refund` |
| Cancel charge | DELETE | `/recurring/v3/agreements/{agreementId}/charges/{chargeId}` |

## Create an agreement

```typescript
const res = await vippsFetch("/recurring/v3/agreements", {
  method: "POST",
  body: JSON.stringify({
    phoneNumber: "4712345678",
    interval: {
      unit: "MONTH", // "MONTH", "WEEK", "DAY"
      count: 1,       // Every 1 month
    },
    merchantRedirectUrl: `${process.env.BASE_URL}/subscription/confirm`,
    merchantAgreementUrl: `${process.env.BASE_URL}/subscription/manage`,
    pricing: {
      amount: 29900, // 299.00 NOK per interval
      currency: "NOK",
    },
    productName: "Premium Plan",
    productDescription: "Full access to all features",
  }),
});

const agreement = await res.json();
// agreement.agreementId — save this
// agreement.vippsConfirmationUrl — redirect user here to approve
```

### Agreement fields

| Field | Required | Description |
|-------|----------|-------------|
| `phoneNumber` | Yes | Customer's phone number with country code |
| `interval` | Yes | `{ unit: "MONTH"/"WEEK"/"DAY", count: number }` |
| `merchantRedirectUrl` | Yes | Where to redirect after approval |
| `merchantAgreementUrl` | Yes | Where customer can manage the subscription on your site |
| `pricing` | Yes | `{ amount: number, currency: string }` |
| `productName` | Yes | Shown to customer in the app |
| `productDescription` | No | Additional details |
| `initialCharge` | No | Charge immediately on approval |

### Initial charge (charge on signup)

To charge immediately when the customer approves the agreement (no waiting for the first billing cycle):

```typescript
{
  // ... agreement fields
  initialCharge: {
    amount: 29900,
    description: "First month",
    transactionType: "DIRECT_CAPTURE", // or "RESERVE_CAPTURE"
  },
}
```

## Agreement states

| State | Meaning |
|-------|---------|
| `PENDING` | Created, waiting for customer approval (expires in 10 minutes) |
| `ACTIVE` | Customer approved — you can create charges |
| `STOPPED` | Cancelled by merchant or customer — cannot be reactivated |
| `EXPIRED` | Customer didn't approve in time, or initial charge failed |

## Create a charge

Charges are only created for `ACTIVE` agreements. You schedule them — Vipps processes them on the due date.

```typescript
const res = await vippsFetch(
  `/recurring/v3/agreements/${agreementId}/charges`,
  {
    method: "POST",
    body: JSON.stringify({
      amount: 29900, // Can differ from agreement price
      transactionType: "DIRECT_CAPTURE", // or "RESERVE_CAPTURE"
      description: "March 2026 subscription",
      due: "2026-03-15", // Must be at least 1 day in the future, max 2 years
      retryDays: 5, // Days to retry if payment fails (0-14)
    }),
  }
);

const charge = await res.json();
// charge.chargeId — save this
```

### Important constraints

- Cumulative charges within one interval period cannot exceed **5x the agreement price**
- Charge amount can differ from the agreement price (for usage-based billing, prorations, etc.)
- Due date must be at least 1 day in the future
- `retryDays` = 0 means no retry on failure

## Charge states

| State | Meaning |
|-------|---------|
| `PENDING` | Created, not yet visible to user |
| `DUE` | Visible in app, will process on due date |
| `RESERVED` | Payment reserved (for RESERVE_CAPTURE) |
| `CHARGED` | Successfully processed |
| `FAILED` | Payment failed after all retries |
| `REFUNDED` | Money returned to customer |
| `CANCELLED` | Cancelled before processing |

### Normal flow
`PENDING` → `DUE` → `CHARGED`

### With reserve/capture
`PENDING` → `DUE` → `RESERVED` → `CHARGED` (after capture)

## Capture a charge (for RESERVE_CAPTURE)

```typescript
await vippsFetch(
  `/recurring/v3/agreements/${agreementId}/charges/${chargeId}/capture`,
  {
    method: "POST",
    body: JSON.stringify({
      amount: 29900, // Can be partial
    }),
  }
);
```

## Refund a charge

```typescript
await vippsFetch(
  `/recurring/v3/agreements/${agreementId}/charges/${chargeId}/refund`,
  {
    method: "POST",
    body: JSON.stringify({
      amount: 29900,
      description: "Refund for March 2026",
    }),
  }
);
```

## Update an agreement

Change price, product name, or status:

```typescript
await vippsFetch(`/recurring/v3/agreements/${agreementId}`, {
  method: "PATCH",
  body: JSON.stringify({
    pricing: { amount: 39900, currency: "NOK" },
    productName: "Premium Plan (updated)",
    // To cancel: status: "STOPPED"
  }),
});
```

## Next.js example: subscription flow

### Create subscription endpoint

```typescript
// app/api/vipps/create-subscription/route.ts
import { NextRequest, NextResponse } from "next/server";
import { vippsFetch } from "@/lib/vipps";

export async function POST(req: NextRequest) {
  const { planId, phoneNumber } = await req.json();

  // Look up plan details from your database
  const plan = await getPlan(planId);

  const res = await vippsFetch("/recurring/v3/agreements", {
    method: "POST",
    body: JSON.stringify({
      phoneNumber,
      interval: { unit: plan.intervalUnit, count: plan.intervalCount },
      merchantRedirectUrl: `${process.env.NEXT_PUBLIC_BASE_URL}/subscription/confirm`,
      merchantAgreementUrl: `${process.env.NEXT_PUBLIC_BASE_URL}/account/subscription`,
      pricing: { amount: plan.priceMinorUnits, currency: "NOK" },
      productName: plan.name,
      productDescription: plan.description,
      initialCharge: {
        amount: plan.priceMinorUnits,
        description: `First ${plan.intervalUnit.toLowerCase()}`,
        transactionType: "DIRECT_CAPTURE",
      },
    }),
  });

  if (!res.ok) {
    const error = await res.json();
    return NextResponse.json({ error }, { status: res.status });
  }

  const agreement = await res.json();
  // Save agreement.agreementId linked to the user and plan in your database

  return NextResponse.json({
    confirmationUrl: agreement.vippsConfirmationUrl,
    agreementId: agreement.agreementId,
  });
}
```

### Cron job to create monthly charges

```typescript
// app/api/cron/billing/route.ts (or scripts/create-monthly-charges.ts)
import { vippsFetch } from "@/lib/vipps";

export async function GET(req: NextRequest) {
  // Protect cron endpoint
  const authHeader = req.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const activeSubscriptions = await getActiveSubscriptions(); // from your DB

  for (const sub of activeSubscriptions) {
    const dueDate = getNextDueDate(sub); // e.g., "2026-04-01"

    const res = await vippsFetch(
      `/recurring/v3/agreements/${sub.agreementId}/charges`,
      {
        method: "POST",
        body: JSON.stringify({
          amount: sub.priceMinorUnits,
          transactionType: "DIRECT_CAPTURE",
          description: `${sub.planName} - ${dueDate}`,
          due: dueDate,
          retryDays: 5,
        }),
      }
    );

    if (res.ok) {
      const charge = await res.json();
      await saveCharge(sub.id, charge.chargeId, dueDate);
    }
  }

  return NextResponse.json({ ok: true });
}
```

## Gotchas & tips

1. **Vipps does NOT auto-charge.** You must create each charge yourself. Set up a daily cron job to create charges for subscriptions due for billing. If you forget this step, nobody gets billed.

2. **Agreements expire in 10 minutes** if the customer doesn't approve. Create the agreement when the user clicks "Subscribe", not in advance.

3. **The 5x limit is real.** Cumulative charges in one interval cannot exceed 5× the agreement price. If your plan is 299 NOK/month, you can charge up to 1495 NOK/month total. Plan accordingly for usage-based billing.

4. **`initialCharge` with `DIRECT_CAPTURE`** is the standard pattern for SaaS. The first payment happens immediately when the customer approves, so there's no free gap before the first billing cycle.

5. **`retryDays: 5`** is a good default. Vipps will retry once per day for 5 days if the charge fails (e.g., insufficient funds). Use `retryDays: 0` only for time-sensitive charges.

6. **Stopped agreements cannot be reactivated.** If a customer wants to resubscribe, create a new agreement. Don't try to PATCH a stopped one.

7. **Track agreement state via webhooks** (`recurring.agreement-activated.v1`, `recurring.agreement-stopped.v1`). The redirect URL only means the user came back from Vipps, not that they approved.

8. **Charge amounts can differ from the agreement price.** This enables usage-based billing, prorations, or price changes without creating new agreements.

9. **Use `externalId` for the stable local subscription mapping.** Store the returned `agreementId` and maintain a unique local mapping before redirecting the customer.

10. **`merchantAgreementUrl` must be real subscription management.** It must use HTTPS where required and let the customer manage/stop the subscription; a contact-us page is not sufficient.

11. **Run the provider's production checklist.** Verify agreement/charge retrieval, cancellation, refunds, reserve captures where used, webhooks plus polling fallback, duplicate-safe scheduling, and the required go-live approval steps for partner integrations.

12. **Select transaction type by delivery, and confirm product setup.** Use `DIRECT_CAPTURE` only when the service is released immediately and the sales unit is configured for it. Use `RESERVE_CAPTURE` for physical goods or deferred access, then capture only after delivery.

13. **Charge creation has asynchronous validation.** A successful create response is not the final guarantee. Handle `recurring.charge-creation-failed.v1`, retrieve the charge when necessary, and do not grant service based only on charge creation.

14. **Capture success is HTTP 204.** A recurring reserve-capture response has no JSON body; treat HTTP 204 as the success signal and then reconcile the charge/webhook. Verify the capture amount does not exceed the reserved amount.

15. **Pause by withholding future charges.** There is no pause/freeze agreement status. Do not set `STOPPED` for a temporary pause because stopped agreements cannot be reactivated.

16. **Stopping affects existing charges.** Stopping cancels PENDING, DUE, and normally RESERVED charges and prevents new ones. A user-initiated stop does not cancel a RESERVED charge, so reconcile it explicitly. Do not combine `status: STOPPED` with other agreement changes in the same PATCH.
