# Expense Capture Cloud Sync Server

Small cloud server that links the Android app and the Windows app. Both
devices sign in with the same email and password. Slips and their stamped
PDFs sync live every 3 seconds.

Zero npm dependencies. Needs Node 22.5 or newer (uses the built-in SQLite).

## Security model

No unprotected port is ever opened.

- **Local only by default.** `HOST` defaults to `127.0.0.1`. The port is
  reachable only from the same machine.
- **Network bind needs encryption.** If `HOST` is not loopback, the server
  starts only when one of these is true, otherwise it exits with an error:
  - `TLS_CERT` and `TLS_KEY` are set (direct HTTPS), or
  - `TRUST_PROXY=1` (or a known platform such as Render/Railway/Fly), where
    a trusted proxy ends TLS. In this mode plain HTTP requests are rejected
    with `426 HTTPS required` unless `X-Forwarded-Proto: https`.
- **Handshake before any API call.** `POST /api/handshake` swaps ECDH
  P-256 public keys. Both sides derive a session key with HKDF-SHA256
  (`expense-capture-sync-v1`). The session lasts 30 minutes.
- **Encrypted requests and responses.** Every API call except
  `/api/health` and `/api/handshake` needs a valid `X-Session-Id` and
  `X-Encrypted: 1` header. Bodies are encrypted with AES-256-GCM using the
  session key. Requests without a session get `401 HANDSHAKE_REQUIRED`.
- **Login still applies.** After the handshake, `register`, `login`, `sync`
  and files still need the account bearer token.
- **The apps open no network ports.** The Windows app serves its own UI
  only on `127.0.0.1:47823` (loopback). The Android app opens no listening
  port. They only make outbound connections to the server.

So: if you run only the Windows app or only the phone app, nothing is
exposed. When both are linked to the same cloud account, each connects
with an encrypted handshake.

## Run on this PC (local only)

```bash
node server/index.mjs
```

Listens on `http://127.0.0.1:8787` (this machine only).

To test from another device on the LAN you must add TLS, for example:

```bash
TLS_CERT=/path/cert.pem TLS_KEY=/path/key.pem HOST=0.0.0.0 node server/index.mjs
```

The phone must trust that certificate. For normal use, use the HTTPS
deploy below.

## Deploy to Render (recommended, public HTTPS link)

1. Push this repo to GitHub.
2. Render dashboard → **New** → **Web Service** → pick this repo.
3. **Root Directory:** `server`
4. **Build Command:** `npm install`
5. **Start Command:** `node index.mjs`
6. **Environment:** add `DATA_DIR=/data` and `NODE_VERSION=22.6.0`
   (or any 22.5+ version). Render sets `RENDER=true`; the server then
   binds `0.0.0.0` and requires `X-Forwarded-Proto: https`.
7. Add a **Disk** mounted at `/data` (needed so the SQLite file survives
   restarts and deploys). Render disks need a paid instance.
8. Deploy. Copy the URL, e.g. `https://expense-cloud.onrender.com`.

## Deploy to Railway

1. New Project → Deploy from GitHub → set **Root Directory** to `server`.
2. Add a Volume mounted at `/data`, and set `DATA_DIR=/data`.
3. Railway sets `PORT`; the server reads it. It detects Railway and
   enables trusted-proxy mode.
4. Copy the public URL into the app.

## App setup

In the Windows app: Settings → **Cloud link** → enter the server URL,
email and password → **Create account**.
In the Android app: Settings → **Cloud link** → same URL, email and
password → **Connect**.

The app does the handshake automatically. If the session expires or the
server restarts, the app handshakes again and retries.

## API

| Method | Path | Use |
| --- | --- | --- |
| GET | `/api/health` | Check the server is up (plaintext, no session) |
| POST | `/api/handshake` | Exchange ECDH public keys → session id + salt + server key |
| POST | `/api/register` | `{ email, name, password }` → `{ token, user }` (encrypted) |
| POST | `/api/login` | `{ email, password }` → `{ token, user }` (encrypted) |
| GET | `/api/me` | Current user and counts (encrypted, bearer token) |
| POST | `/api/sync` | Push changed slips/tombstones, pull changes since cursor (encrypted) |
| POST | `/api/files` | Upload one file `{ key, mime, base64 }` (encrypted) |
| GET | `/api/files/:key` | Download one file as `{ mime, base64 }` (encrypted) |

Data is stored in `DATA_DIR/erp.db`. Back that file up to keep a copy of
all customers' slips. Passwords are stored with scrypt + salt. Tokens are
random 256-bit strings.

## What syncs

- All slip records (including corrections and deletes).
- Original and stamped PDF blobs (keyed `original:<slipId>` and
  `filed:<slipId>`).
- Deletes are kept as tombstones so a delete on one device removes the
  slip on the other device.

## Differential sync

Each device stores a sync cursor (server time) and a last-push time.

- Push: only slips and tombstones changed since the last push are sent.
- Pull: the server returns only records and files changed after the
  device's cursor (`since`).
- File upload: the device sends only the keys the server reports as
  missing (`missingFiles`).
- File download: the device downloads only changed files it does not
  already hold locally.

The server keeps a `changed_at` column (server clock) on slips and files
for this. Older databases get the column added on start.

## Limits of this version

- Last write wins on a slip (newest `updatedAt`).
- "Clear local slips" clears only the device. It creates no tombstones, so
  other devices keep their slips. The device reloads its slips from the
  cloud on the next sync.
- The server is not a payment/licensing server. That is described in
  `docs/SAAS_AND_LICENSING_PLAN.md`.
