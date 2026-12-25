# Expense Capture Cloud Sync Server

Small cloud server that links the Android app and the Windows app. Both
devices sign in with the same email and password. Slips and their stamped
PDFs sync live every 3 seconds.

Zero npm dependencies. Needs Node 22.5 or newer (uses the built-in SQLite).

## Run on this PC (test, same Wi-Fi)

```bash
node server/index.mjs
```

Listens on `http://0.0.0.0:8787`. In the app Settings, enter
`http://<your-PC-IP>:8787` and create an account. Allow Node through the
Windows firewall for port 8787.

## Deploy to Render (recommended, public link)

1. Push this repo to GitHub.
2. Render dashboard → **New** → **Web Service** → pick this repo.
3. **Root Directory:** `server`
4. **Build Command:** `npm install`
5. **Start Command:** `node index.mjs`
6. **Environment:** add `DATA_DIR=/data` and `NODE_VERSION=22.6.0`
   (or any 22.5+ version).
7. Add a **Disk** mounted at `/data` (needed so the SQLite file survives
   restarts and deploys). Render disks need a paid instance.
8. Deploy. Copy the URL, e.g. `https://expense-cloud.onrender.com`.

In the Windows app: Settings → **Cloud link** → enter that URL, email and
password → **Create account**.
In the Android app: Settings → **Cloud link** → same URL, email and
password → **Connect**.

## Deploy to Railway

1. New Project → Deploy from GitHub → set **Root Directory** to `server`.
2. Add a Volume mounted at `/data`, and set `DATA_DIR=/data`.
3. Railway sets `PORT`; the server reads it.
4. Copy the public URL into the app.

## API

| Method | Path | Use |
| --- | --- | --- |
| GET | `/api/health` | Check the server is up |
| POST | `/api/register` | `{ email, name, password }` → `{ token, user }` |
| POST | `/api/login` | `{ email, password }` → `{ token, user }` |
| GET | `/api/me` | Current user and counts (Bearer token) |
| POST | `/api/sync` | Push local slips/tombstones, get merged slips, tombstones and file list |
| POST | `/api/files` | Upload one file `{ key, mime, base64 }` |
| GET | `/api/files/:key` | Download one file |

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
