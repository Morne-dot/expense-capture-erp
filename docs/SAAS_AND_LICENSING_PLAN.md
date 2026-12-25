# SaaS Registration Server and Serial Number Issuing System — Plan

**Project:** Expense Capture ERP (Windows .exe, Android .apk, web)
**Author:** Morne Rossouw
**Date:** 2026-12-25
**Status:** Plan (not yet built)

---

## 1. Goal

Sell Expense Capture ERP as a licensed product. A customer buys a license,
receives a serial number, activates it on their device(s), and the app keeps
working as long as the license is valid. The plan covers two parts:

1. **SaaS registration server** — customer accounts, licenses, activations,
   payments, and admin tools.
2. **Serial number issuing system** — generate, store, and validate serial
   numbers bound to a customer and a device.

## 2. Recommended business model (start here)

Start with **Option A: one-time purchase, perpetual license**. Add Option B later.

- **Option A (recommended first):** Customer pays once, gets a serial key,
  activates on up to N devices. No recurring billing. Simplest to build and
  to support. Fits a desktop + mobile expense tool.
- **Option B (later):** Subscription (monthly/yearly). Recurring billing,
  auto-renewal, feature gating. More revenue but more moving parts.

Open questions to decide before building: how many devices per serial (suggest
2: one Windows + one Android), whether to offer a time-limited trial, and
whether to include free updates for life or paid upgrades.

## 3. Architecture

The licensing server is a **separate service** from the app. The app talks to
it over HTTPS.

```
┌──────────────┐     HTTPS/JSON     ┌──────────────────────┐
│  App (Win/   │ ─────────────────► │  License API server  │
│  Android/web) │ ◄───────────────── │  (Node.js/TS)        │
└──────────────┘                    └──────────┬───────────┘
                                              │
                              ┌───────────────┼───────────────┐
                              ▼               ▼               ▼
                       ┌──────────┐   ┌────────────┐   ┌──────────┐
                       │ Postgres │   │ Stripe     │   │ Email    │
                       │ (data)   │   │ (payments) │   │ provider │
                       └──────────┘   └────────────┘   └──────────┘

┌────────────────────┐
│  Admin web UI      │  (same server or separate) — manage customers,
│  (React)           │  serials, activations, revenue
└────────────────────┘
```

- **Server:** Node.js + TypeScript. Framework: Fastify or Express. Use
  Fastify for speed and schema validation.
- **Database:** PostgreSQL. Managed: Render Postgres, Neon, or Supabase.
  For MVP, SQLite is acceptable if you host on one machine.
- **Payments:** Stripe Checkout + webhooks.
- **Email:** Resend or SendGrid (send serial after purchase).
- **Hosting:** Render (app $7/mo + Postgres $6/mo) or Railway ($5/mo
  hobby). See section 12.

## 4. Data model (PostgreSQL)

```sql
-- Customers who bought or registered
CREATE TABLE customers (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  company       TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A license = one serial number sold to a customer
CREATE TABLE licenses (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id   UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  serial_hash   TEXT NOT NULL UNIQUE,   -- bcrypt/argon2 hash of the serial; never store plain
  serial_prefix TEXT NOT NULL,          -- e.g. "ECE-PRO" for display/search
  edition       TEXT NOT NULL DEFAULT 'standard',  -- standard | pro
  max_devices   INT  NOT NULL DEFAULT 2,
  status        TEXT NOT NULL DEFAULT 'active',    -- active | revoked | expired
  issued_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ,            -- null = perpetual
  notes         TEXT
);

-- One row per device that activated a license
CREATE TABLE activations (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  license_id        UUID NOT NULL REFERENCES licenses(id) ON DELETE CASCADE,
  device_fingerprint TEXT NOT NULL,
  device_name       TEXT,
  platform          TEXT,              -- windows | android | web
  activated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_verified_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at        TIMESTAMPTZ,
  UNIQUE (license_id, device_fingerprint)
);

-- Payments (from Stripe)
CREATE TABLE payments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id     UUID REFERENCES customers(id),
  license_id      UUID REFERENCES licenses(id),
  stripe_session  TEXT UNIQUE,
  amount_cents    INT NOT NULL,
  currency        TEXT NOT NULL DEFAULT 'ZAR',
  status          TEXT NOT NULL,       -- paid | refunded | failed
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Admin users (for the dashboard)
CREATE TABLE admin_users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'admin',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

## 5. Serial number format and issuing

**Format:** `ECE-XXXX-XXXX-XXXX-XXXX`

- 4 groups of 4 characters, uppercase letters + digits (avoid ambiguous
  chars: O, 0, I, 1, L).
- Alphabet: `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (32 chars, 5 bits each).
- Total entropy: 16 chars × 5 bits = 80 bits. Enough for a paid product.
- Last group includes a **checksum** (mod-37 or Luhn-style) so typos are
  caught before any server call.
- Prefix by edition: `ECE-PRO-...` for Pro, `ECE-STD-...` for Standard.

**Issuing rules:**

1. Serials are generated on the server only (never in the app).
2. Store only a **hash** of the serial in the database (bcrypt or argon2).
   The plain serial is shown once to the customer and emailed.
3. Issuing triggers: manual (admin clicks "issue"), or automatic on a
   successful Stripe payment webhook.
4. Each serial is tied to one customer and one license row.
5. Activation limit: `max_devices` activations per serial (default 2).
6. Revocation: admin can revoke; revoked serials fail verification.

**Generation (server):**

```
function generateSerial(edition) {
  const prefix = edition === 'pro' ? 'ECE-PRO' : 'ECE-STD';
  const body = randomChars(12);        // 3 groups of 4
  const check = checksum(body);        // last group
  return `${prefix}-${body.slice(0,4)}-${body.slice(4,8)}-${body.slice(8,12)}-${check}`;
}
```

## 6. API endpoints

Base URL: `https://license.yourdomain.com/api/v1`

### Public (app calls these)

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/register` | `{ email, name, company? }` | `{ customerId }` (creates a customer; optional trial serial) |
| POST | `/activate` | `{ serial, deviceFingerprint, deviceName, platform }` | `{ licenseToken (JWT), expiresAt }` |
| POST | `/verify` | `{ licenseToken }` | `{ valid, status, expiresAt, daysLeft }` |
| POST | `/deactivate` | `{ licenseToken, deviceFingerprint }` | `{ ok }` |

### Admin (requires admin JWT)

| Method | Path | Purpose |
|---|---|---|
| GET | `/admin/customers` | List/search customers |
| GET | `/admin/licenses` | List licenses with activation counts |
| POST | `/admin/serials/issue` | `{ customerId, edition, maxDevices, expiresAt? }` → serial (shown once) |
| POST | `/admin/serials/revoke` | `{ licenseId, reason }` |
| GET | `/admin/activations/:licenseId` | List devices for a license |
| POST | `/admin/activations/:id/revoke` | Deactivate one device |
| GET | `/admin/payments` | List payments |
| GET | `/admin/stats` | Totals: customers, licenses, active, revenue |

### Webhooks

| Method | Path | Purpose |
|---|---|---|
| POST | `/webhooks/stripe` | On `checkout.session.completed`: create customer + license + issue serial + email it |

## 7. License token (JWT)

Issued on activation. Stored locally by the app.

- Signed with server secret (`JWT_SECRET`, RS256 or HS256).
- Payload: `{ sub: licenseId, dev: deviceFingerprint, iat, exp, edition }`.
- Expiry: 30 days (short-lived; app refreshes via `/verify`).
- The app stores it in `localStorage` (key `erp.license.v1`) and IndexedDB.

## 8. Activation flow in the app

1. **First launch:** app shows an **Activation screen** instead of the main
   UI. Options: "Enter serial number" or "Buy a license" (opens browser to
   the store/checkout).
2. **Enter serial:** app collects device fingerprint (see 9), calls
   `/activate`. On success stores the JWT and proceeds.
3. **Subsequent launches:** read JWT; if missing/expired, call `/verify`.
   - Online + valid → continue, refresh token.
   - Online + invalid/revoked → show Activation screen.
   - Offline → allow a **grace period of 14 days** since last successful
     verify; after that, require online verification.
4. **Device management screen** (Settings): show license status, edition,
   devices used, "Deactivate this device", "Buy more seats".

## 9. Device fingerprint

Keep it simple and stable. Combine:

- Platform (`windows` / `android` / `web`)
- A random **install ID** generated on first run and stored locally
  (`erp.installId.v1`)
- User agent / OS version (best effort)

Do **not** use hardware IDs that require native code; the app is a web
app wrapped by Electron/Capacitor. The install ID is enough for a small
product and can be reset by reinstalling (acceptable for v1).

## 10. Security checklist

- HTTPS only; reject plain HTTP in production.
- Rate limit `/activate` and `/verify` (e.g., 10/min per IP).
- Serials stored hashed; plaintext never logged.
- JWT signed with a strong secret kept in server env only.
- Webhook signature verification (Stripe).
- Admin endpoints behind admin JWT + optional IP allowlist.
- Activation count enforced server-side (reject if `max_devices` reached).
- Serial entropy high enough to prevent guessing (80 bits).
- Log activation attempts for abuse detection.
- Optional: block serial sharing by detecting many distinct fingerprints.

## 11. Integration points in this repo

New files to add to `src/`:

- `src/lib/license.ts` — store/read JWT, device fingerprint, install ID,
  verify/activate helpers, grace-period logic.
- `src/components/Activation.tsx` — serial entry + buy link + status.
- `src/components/LicenseStatus.tsx` — settings panel.

Edits:

- `src/App.tsx` — gate the main UI behind a valid license; show
  Activation when needed.
- `src/components/Settings.tsx` — add license status section.
- `src/lib/types.ts` — add `LicenseInfo` type.
- `vite.config.ts` / `.env` — add `VITE_LICENSE_API_URL`.

Build env:

- `VITE_LICENSE_API_URL=https://license.yourdomain.com`

Desktop/Android build unchanged; the API URL is baked into the web bundle.

## 12. Hosting recommendations

Based on 2026 pricing for a small Node.js app + Postgres:

| Option | Cost | Notes |
|---|---|---|
| Render (web + Postgres) | ~$13/mo | Easiest; fixed bill; free tier for testing (DB expires in 30 days) |
| Railway (hobby) | ~$5/mo + usage | Pay for what you use; good DX |
| Fly.io | ~$2.19/mo (smallest) | Cheapest; Docker-based |
| Hetzner VPS | ~€5.49/mo | Cheapest fixed price; you manage the server |
| Neon (DB only) + Vercel/Cloudflare (API) | usage-based | Good if API is serverless |

**Recommendation for v1:** Render (web service $7 + Postgres $6 = $13/mo).
Simple, managed, always-on, no server management. Move to Hetzner later if
cost matters.

## 13. Phased roadmap

- **Phase 1 — MVP licensing (no payments):** Build server with register,
  issue, activate, verify, revoke. Admin CLI or simple admin page. Manual
  serial delivery by email. Test with 1-2 real customers.
- **Phase 2 — Payments:** Stripe Checkout + webhook → auto-issue serial +
  email delivery. Admin dashboard (React).
- **Phase 3 — Subscriptions:** Add recurring billing, plan tiers, feature
  gating, upgrade/downgrade.
- **Phase 4 — Hardening:** Offline grace tuning, device management UI,
  abuse detection, audit logs, backups, monitoring.

## 14. Environment variables

Server (`.env` on the server, never committed):

```
DATABASE_URL=postgres://user:pass@host:5432/license
JWT_SECRET=<long random string>
STRIPE_SECRET_KEY=sk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...
EMAIL_API_KEY=...
ADMIN_JWT_SECRET=<long random string>
PORT=3000
NODE_ENV=production
```

App (build-time, in `.env` / Vite):

```
VITE_LICENSE_API_URL=https://license.yourdomain.com
```

## 15. Open questions

1. One-time purchase vs subscription as the primary offer?
2. How many devices per serial (suggest 2)?
3. Trial period (suggest 14 days, no serial needed)?
4. Free updates for life or paid major upgrades?
5. Currency: ZAR only, or multi-currency via Stripe?
6. Do you want me to scaffold the server (Phase 1) now?

## 16. Next step

Decide the open questions above, then I can scaffold the `server/` project
(Phase 1) with register, issue, activate, verify, revoke, plus an admin
CLI, and wire the Activation screen into the app.