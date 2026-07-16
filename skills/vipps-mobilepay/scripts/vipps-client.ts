/**
 * Vipps MobilePay API Client
 *
 * Shared helper module for all Vipps API integrations.
 * Handles access token caching, standard headers, HMAC webhook verification,
 * and provides a convenience fetch wrapper. Webhook verification follows the
 * official signed-header protocol, not a body-only signature.
 *
 * Usage:
 *   Copy this file to your project's lib/ directory (e.g., lib/vipps.ts)
 *   and import from there.
 *
 * Required environment variables:
 *   VIPPS_CLIENT_ID
 *   VIPPS_CLIENT_SECRET
 *   VIPPS_SUBSCRIPTION_KEY
 *   VIPPS_MSN
 *   VIPPS_WEBHOOK_SECRET (for webhook verification)
 */

import crypto from "crypto";

// ---------------------------------------------------------------------------
// Environment & base URL
// ---------------------------------------------------------------------------

export const VIPPS_BASE_URL =
  process.env.NODE_ENV === "production"
    ? "https://api.vipps.no"
    : "https://apitest.vipps.no";

// ---------------------------------------------------------------------------
// Access token management
// ---------------------------------------------------------------------------

let cachedToken: { token: string; expiresAt: number } | null = null;

/**
 * Fetches and caches an access token from the Vipps API.
 * Tokens last ~1 hour in test, ~24 hours in production.
 * The cache refreshes 60 seconds before expiry to avoid edge-case failures.
 */
export async function getAccessToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt) {
    return cachedToken.token;
  }

  const res = await fetch(`${VIPPS_BASE_URL}/accesstoken/get`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      client_id: process.env.VIPPS_CLIENT_ID!,
      client_secret: process.env.VIPPS_CLIENT_SECRET!,
      "Ocp-Apim-Subscription-Key": process.env.VIPPS_SUBSCRIPTION_KEY!,
      "Merchant-Serial-Number": process.env.VIPPS_MSN!,
    },
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Vipps auth failed (${res.status}): ${body}`);
  }

  const data = await res.json();

  cachedToken = {
    token: data.access_token,
    expiresAt: Date.now() + (parseInt(data.expires_in, 10) - 60) * 1000,
  };

  return cachedToken.token;
}

// ---------------------------------------------------------------------------
// Standard headers
// ---------------------------------------------------------------------------

/**
 * Builds the standard header set that every Vipps API request needs.
 * Pass an idempotency key for POST/PUT/PATCH requests.
 */
export function vippsHeaders(idempotencyKey?: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "Ocp-Apim-Subscription-Key": process.env.VIPPS_SUBSCRIPTION_KEY!,
    "Merchant-Serial-Number": process.env.VIPPS_MSN!,
    ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    "Vipps-System-Name": "your-app", // Replace with your app name
    "Vipps-System-Version": "1.0.0",
  };
}

// ---------------------------------------------------------------------------
// Convenience fetch wrapper
// ---------------------------------------------------------------------------

/**
 * Fetch wrapper that handles auth and standard headers automatically.
 * Generates an Idempotency-Key for POST requests.
 *
 * @example
 *   const res = await vippsFetch("/epayment/v1/payments", {
 *     method: "POST",
 *     body: JSON.stringify({ ... }),
 *   });
 */
export async function vippsFetch(
  path: string,
  options: RequestInit = {},
  idempotencyKey?: string,
): Promise<Response> {
  const token = await getAccessToken();
  const method = (options.method ?? "GET").toUpperCase();
  const needsIdempotency = ["POST", "PUT", "PATCH"].includes(method);

  return fetch(`${VIPPS_BASE_URL}${path}`, {
    ...options,
    headers: {
      ...vippsHeaders(
        needsIdempotency ? (idempotencyKey ?? crypto.randomUUID()) : undefined,
      ),
      Authorization: `Bearer ${token}`,
      ...(options.headers as Record<string, string>),
    },
  });
}

// ---------------------------------------------------------------------------
// Webhook HMAC verification
// ---------------------------------------------------------------------------

/**
 * Verifies the signed headers on an incoming Vipps MobilePay webhook.
 *
 * Vipps MobilePay hashes the raw body and signs
 * METHOD + path/query + date + host + content hash. This function uses a
 * timing-safe comparison. Reject stale requests in the route handler too.
 *
 * @param rawBody - The raw request body as a string (use req.text(), NOT req.json())
 * @param method - HTTP method, normally POST
 * @param pathAndQuery - Request path plus query string, beginning with /
 * @param date - x-ms-date header
 * @param host - Host header, without a port
 * @param contentHash - x-ms-content-sha256 header
 * @param authorization - Authorization header
 * @param secret    - Your VIPPS_WEBHOOK_SECRET
 * @returns true if the signature is valid
 *
 * @example
 *   const body = await req.text();
 *   const date = req.headers.get("x-ms-date") ?? "";
 *   const contentHash = req.headers.get("x-ms-content-sha256") ?? "";
 *   const authorization = req.headers.get("authorization") ?? "";
 *   const host = (req.headers.get("host") ?? "").split(":")[0];
 *   const pathAndQuery = `${req.nextUrl.pathname}${req.nextUrl.search}`;
 *   if (!verifyWebhookSignature(body, "POST", pathAndQuery, date, host, contentHash, authorization, process.env.VIPPS_WEBHOOK_SECRET!)) {
 *     return new Response("Invalid signature", { status: 401 });
 *   }
 */
export function verifyWebhookSignature(
  rawBody: string,
  method: string,
  pathAndQuery: string,
  date: string,
  host: string,
  contentHash: string,
  authorization: string,
  secret: string,
): boolean {
  const actualHash = crypto
    .createHash("sha256")
    .update(rawBody)
    .digest("base64");
  if (!timingSafeEqual(actualHash, contentHash)) return false;

  const signed = `${method}\n${pathAndQuery}\n${date};${host};${contentHash}`;
  const signature = crypto
    .createHmac("sha256", secret)
    .update(signed)
    .digest("base64");
  const expected = `HMAC-SHA256 SignedHeaders=x-ms-date;host;x-ms-content-sha256&Signature=${signature}`;

  // Timing-safe comparison to prevent timing attacks
  return timingSafeEqual(authorization, expected);
}

function timingSafeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return (
    leftBuffer.length === rightBuffer.length &&
    crypto.timingSafeEqual(leftBuffer, rightBuffer)
  );
}

// ---------------------------------------------------------------------------
// Amount helpers
// ---------------------------------------------------------------------------

/**
 * Converts a human-readable amount (e.g., 499.00) to Vipps minor units (49900).
 * Vipps always expects amounts in the smallest currency unit (oere for NOK).
 */
export function toMinorUnits(amount: number): number {
  return Math.round(amount * 100);
}

/**
 * Converts Vipps minor units (49900) to a human-readable amount (499.00).
 */
export function fromMinorUnits(minorUnits: number): number {
  return minorUnits / 100;
}

// ---------------------------------------------------------------------------
// Environment variable template
// ---------------------------------------------------------------------------

/**
 * .env.local.example contents:
 *
 * # Vipps MobilePay API credentials (from https://portal.vipps.no)
 * VIPPS_CLIENT_ID=your_client_id
 * VIPPS_CLIENT_SECRET=your_client_secret
 * VIPPS_SUBSCRIPTION_KEY=your_ocp_apim_subscription_key
 * VIPPS_MSN=your_merchant_serial_number
 *
 * # Webhook secret (received when registering a webhook via the API)
 * VIPPS_WEBHOOK_SECRET=your_webhook_hmac_secret
 *
 * # Your app's public URL (use ngrok for local dev)
 * NEXT_PUBLIC_BASE_URL=https://your-app.example.com
 *
 * # Login credentials (separate from payment credentials)
 * VIPPS_LOGIN_CLIENT_ID=your_login_client_id
 * VIPPS_LOGIN_CLIENT_SECRET=your_login_client_secret
 */
