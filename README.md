# Vipps MobilePay Integration Skill

Build dependable Vipps MobilePay payment integrations with an AI coding assistant.

This repository packages the implementation guidance, API references, and TypeScript utilities needed for one-time payments, subscriptions, login, and webhook processing. It is portable across AI coding agents that support filesystem-based skills and works across Node.js, TypeScript, Python/FastAPI, and other server-side stacks.

> **Built for production workflows:** durable merchant references, retry-safe idempotency, verified webhooks, server-side reconciliation, and test-to-production discipline.

## What this skill helps with

| Need | Product area | Included guidance |
| --- | --- | --- |
| Take a one-time payment | ePayment / ePayment Express | Create, inspect, capture, cancel, refund, QR, redirects |
| Charge subscribers | Recurring | Agreements, scheduled charges, retries, pause and stop states |
| Provide a hosted checkout | Checkout | Checkout session, return flow, shipping and customer data |
| Authenticate customers | Login | OAuth2/OpenID Connect login flow |
| Process provider events | Webhooks | Registration, signature verification, deduplication, recovery |

The bundled helper at `skills/vipps-mobilepay/scripts/vipps-client.ts` provides access-token caching, standard request headers, idempotency support, minor-unit conversion, and timing-safe webhook signature verification.

## Install

Copy `skills/vipps-mobilepay/` to the skill location configured for your AI coding agent. Keep the directory intact: `SKILL.md`, `references/`, and `scripts/` are all part of the skill.

Your agent may use a repository-level skill directory, a user-level directory, or a project configuration screen. Consult that agent's documentation for its discovery location, then start a new session if the skill does not appear immediately.

### Codex example

For a project-specific installation, copy the skill directory to:

```text
<project>/.agents/skills/vipps-mobilepay/
```

Codex discovers skills in `.agents/skills` from the current working directory up to the repository root. For a personal installation available in all projects, use:

```text
$HOME/.agents/skills/vipps-mobilepay/
```

On Windows, the personal location is typically `%USERPROFILE%\.agents\skills\vipps-mobilepay\`.

Start a new Codex chat if the skill is not listed after copying it. Invoke it explicitly with `$vipps-mobilepay`, or simply ask about Vipps or MobilePay integration.

## Use it

Ask for the integration outcome you need. For example:

```text
Add a Vipps MobilePay payment button to this FastAPI application.
Create a recurring subscription flow and the charge scheduler.
Review our Vipps webhook handler for signature verification and duplicate events.
Add capture and refund support to our existing ePayment order flow.
```

The assistant selects the relevant reference material and should adapt the implementation to the application already in your repository.

## Repository map

```text
skills/vipps-mobilepay/
├── SKILL.md                     # Workflow, safety rules, and integration decision guide
├── scripts/vipps-client.ts      # Optional TypeScript helper
└── references/
    ├── epayment.md              # Payments, operations, redirects, polling, QR
    ├── recurring.md             # Agreements, charges, scheduling, lifecycle
    ├── checkout.md              # Hosted checkout guidance
    ├── login.md                 # Login/OIDC guidance
    └── webhooks.md              # Event types, authentication, delivery handling
```

## Integration principles

The skill emphasizes the practices that prevent the most costly payment failures:

- Treat the merchant-created ePayment `reference` as the durable payment identity. `pspReference` identifies a provider operation and is useful for reconciliation, not for ePayment operation URLs.
- Store the reference and an idempotency key before redirecting a customer. Reuse the same key and request body when retrying the same mutation.
- Treat return URLs as customer experience only. Confirm payment state with a verified webhook and/or server-side provider lookup before fulfillment, access changes, capture, or other local state transitions.
- Verify the signed webhook request using the raw body and the official signing inputs. A body-only HMAC check is not sufficient.
- Keep webhook handlers fast and idempotent; record events and perform slow work asynchronously.
- Use minor currency units for amounts, and make the capture decision match fulfillment: verified authorization alone is not shipment.
- Run recurring charges from durable, merchant-controlled scheduling with locking or uniqueness protection.

## Before production

1. Create a test sales unit and test users in the Vipps MobilePay portal for the same market and currency you will use.
2. Configure public HTTPS return and webhook URLs. Webhook URLs must not redirect.
3. Test successful, aborted, expired, cancelled, captured, and refunded payment paths.
4. Test webhook replay and duplicate delivery handling, plus reconciliation when a browser redirect never arrives.
5. Move credentials and webhook configuration to the production sales unit only after the complete flow passes in test.

## Source of truth

Vipps MobilePay's current specifications and product documentation take precedence over examples in this repository. Consult the [developer documentation](https://developer.vippsmobilepay.com/) for current API contracts, enabled products, market-specific requirements, and portal configuration.

## License

Apache-2.0
