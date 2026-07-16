# Login API Reference

The Login API provides OAuth2/OIDC-based authentication — "Log in with Vipps". Users authenticate via the Vipps app instead of passwords.

**Full docs:** https://developer.vippsmobilepay.com/docs/APIs/login-api/

## Table of contents

- [Key concepts](#key-concepts)
- [Discovery endpoints](#discovery-endpoints)
- [Available scopes](#available-scopes)
- [Authorization Code Flow](#authorization-code-flow)
- [Validate the ID token](#important-validate-the-id-token)
- [Next.js example: Login with Vipps](#nextjs-example-login-with-vipps)
- [Environment variables](#environment-variables-for-login)
- [Gotchas & tips](#gotchas--tips)

## Key concepts

- Built on **OAuth 2.0** and **OpenID Connect (OIDC)**
- Uses the **Authorization Code Flow** (suitable for server-side apps)
- Token endpoint authentication: `client_secret_basic` (default) or `client_secret_post`
- No refresh tokens — issue new access tokens via the authorization flow
- Users must be at least 15 years old

## Discovery endpoints

Each environment has a well-known configuration:

| Environment | Well-known URL |
|-------------|---------------|
| Test | `https://apitest.vipps.no/access-management-1.0/access/.well-known/openid-configuration` |
| Production | `https://api.vipps.no/access-management-1.0/access/.well-known/openid-configuration` |

Fetch this to discover the `authorization_endpoint`, `token_endpoint`, `userinfo_endpoint`, and `jwks_uri`.

## Available scopes

| Scope | Data returned |
|-------|--------------|
| `openid` | Required. Returns the `sub` (subject identifier) |
| `name` | First name, last name, full name |
| `email` | Email address (verified) |
| `phoneNumber` | Phone number |
| `address` | Street address, city, postal code, country |
| `birthDate` | Date of birth |
| `nin` | National identity number (requires special approval from Vipps) |

Request scopes as a space-separated string: `"openid name email phoneNumber"`

## Authorization Code Flow

### Step 1: Redirect user to Vipps

```typescript
const authUrl = new URL(
  `${VIPPS_BASE_URL}/access-management-1.0/access/oauth2/auth`
);
authUrl.searchParams.set("client_id", process.env.VIPPS_LOGIN_CLIENT_ID!);
authUrl.searchParams.set("response_type", "code");
authUrl.searchParams.set("scope", "openid name email phoneNumber");
authUrl.searchParams.set(
  "redirect_uri",
  `${process.env.BASE_URL}/api/auth/vipps/callback`
);
authUrl.searchParams.set("state", generateRandomState()); // CSRF protection

// Redirect user to authUrl.toString()
```

### Step 2: Exchange code for tokens

After the user approves, Vipps redirects to your `redirect_uri` with `?code=...&state=...`.

```typescript
// Verify state matches what you sent
const tokenRes = await fetch(
  `${VIPPS_BASE_URL}/access-management-1.0/access/oauth2/token`,
  {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "Authorization": `Basic ${Buffer.from(
        `${process.env.VIPPS_LOGIN_CLIENT_ID}:${process.env.VIPPS_LOGIN_CLIENT_SECRET}`
      ).toString("base64")}`,
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: authorizationCode,
      redirect_uri: `${process.env.BASE_URL}/api/auth/vipps/callback`,
    }),
  }
);

const tokens = await tokenRes.json();
// tokens.access_token — use for userinfo
// tokens.id_token — JWT with user identity claims
```

### Step 3: Get user info

```typescript
const userRes = await fetch(
  `${VIPPS_BASE_URL}/vipps-userinfo-api/userinfo`,
  {
    headers: {
      "Authorization": `Bearer ${tokens.access_token}`,
    },
  }
);

const user = await userRes.json();
// user.sub — unique user identifier (stable across sessions)
// user.name — full name
// user.email — verified email
// user.phone_number — phone number
```

## Important: Validate the ID token

Always validate the `id_token` JWT before trusting its claims:
1. Verify the signature using the JWKS from the well-known endpoint
2. Check `iss` matches the Vipps issuer
3. Check `aud` matches your `client_id`
4. Check `exp` hasn't passed

Use a library like `jose` for JWT validation rather than rolling your own.

## Next.js example: Login with Vipps

### Initiate login

```typescript
// app/api/auth/vipps/route.ts
import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";

export async function GET(req: NextRequest) {
  const state = crypto.randomBytes(32).toString("hex");

  const authUrl = new URL(
    `${process.env.VIPPS_BASE_URL}/access-management-1.0/access/oauth2/auth`
  );
  authUrl.searchParams.set("client_id", process.env.VIPPS_LOGIN_CLIENT_ID!);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid name email phoneNumber");
  authUrl.searchParams.set(
    "redirect_uri",
    `${process.env.NEXT_PUBLIC_BASE_URL}/api/auth/vipps/callback`
  );
  authUrl.searchParams.set("state", state);

  const response = NextResponse.redirect(authUrl.toString());
  response.cookies.set("vipps_state", state, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    maxAge: 600, // 10 minutes
  });

  return response;
}
```

### Handle callback

```typescript
// app/api/auth/vipps/callback/route.ts
import { NextRequest, NextResponse } from "next/server";

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const savedState = req.cookies.get("vipps_state")?.value;

  if (!code || state !== savedState) {
    return NextResponse.redirect(
      `${process.env.NEXT_PUBLIC_BASE_URL}/login?error=invalid_state`
    );
  }

  // Exchange code for tokens
  const tokenRes = await fetch(
    `${process.env.VIPPS_BASE_URL}/access-management-1.0/access/oauth2/token`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "Authorization": `Basic ${Buffer.from(
          `${process.env.VIPPS_LOGIN_CLIENT_ID}:${process.env.VIPPS_LOGIN_CLIENT_SECRET}`
        ).toString("base64")}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: `${process.env.NEXT_PUBLIC_BASE_URL}/api/auth/vipps/callback`,
      }),
    }
  );

  const tokens = await tokenRes.json();

  // Get user info
  const userRes = await fetch(
    `${process.env.VIPPS_BASE_URL}/vipps-userinfo-api/userinfo`,
    {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    }
  );

  const vippsUser = await userRes.json();

  // Find or create user in your database using vippsUser.sub as the stable ID
  // Set session cookie / JWT
  // Redirect to dashboard

  const response = NextResponse.redirect(
    `${process.env.NEXT_PUBLIC_BASE_URL}/dashboard`
  );
  response.cookies.delete("vipps_state");

  return response;
}
```

### Login button component

```typescript
// components/VippsLoginButton.tsx
"use client";

export function VippsLoginButton() {
  return (
    <a
      href="/api/auth/vipps"
      className="inline-flex items-center gap-2 rounded-lg bg-[#FF5B24] px-6 py-3 text-white font-medium hover:bg-[#E54F1E] transition-colors"
    >
      Log in with Vipps
    </a>
  );
}
```

## Environment variables for Login

Login uses a **separate set of credentials** from the payment APIs:

```env
VIPPS_LOGIN_CLIENT_ID=your-login-client-id
VIPPS_LOGIN_CLIENT_SECRET=your-login-client-secret
```

These are configured in the Vipps portal under your Login product/sales unit.

## Gotchas & tips

1. **Login credentials are separate from payment credentials.** The `VIPPS_LOGIN_CLIENT_ID` and `VIPPS_LOGIN_CLIENT_SECRET` are different from the payment API keys. Don't mix them up.

2. **No refresh tokens.** When the access token expires, you need to send the user through the authorization flow again. Plan your session management accordingly — store user data in your own database/session, don't rely on the Vipps token.

3. **The `sub` claim is your stable user identifier.** It's the same across sessions for the same user. Use it as the foreign key in your users table, not the phone number or email (which can change).

4. **Always validate the `state` parameter.** This prevents CSRF attacks. Store it in an httpOnly cookie (not localStorage) and compare on callback.

5. **The `redirect_uri` must match exactly** what you registered in the Vipps portal. Even a trailing slash difference will cause an error.

6. **Use `client_secret_basic`** (Base64-encoded `client_id:client_secret` in the Authorization header) for the token exchange. This is the default and most compatible method.

7. **Users must be 15+** to use Vipps Login. If your service is for younger users, provide an alternative login method.

8. **Phone number format** in userinfo includes the country code: `"4712345678"` (no plus sign). Normalize this when storing.
