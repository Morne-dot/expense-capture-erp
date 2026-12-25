// Expense Capture ERP — cloud sync server.
// Zero dependencies. Needs Node 22.5+ (uses the built-in node:sqlite module).
//
// Run:  node server/index.mjs
// Env:  PORT (default 8787), HOST (default 0.0.0.0), DATA_DIR (default ./server/data)

import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "0.0.0.0";
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const MAX_BODY = 80 * 1024 * 1024; // 80 MB (base64 of a large PDF)

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, "erp.db"));

db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS users (
    id         TEXT PRIMARY KEY,
    email      TEXT NOT NULL UNIQUE,
    name       TEXT NOT NULL,
    salt       TEXT NOT NULL,
    hash       TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tokens (
    token      TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS slips (
    user_id    TEXT NOT NULL,
    id         TEXT NOT NULL,
    json       TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted    INTEGER NOT NULL DEFAULT 0,
    changed_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (user_id, id)
  );
  CREATE TABLE IF NOT EXISTS files (
    user_id    TEXT NOT NULL,
    key        TEXT NOT NULL,
    mime       TEXT NOT NULL,
    data       BLOB NOT NULL,
    updated_at TEXT NOT NULL,
    changed_at TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (user_id, key)
  );
`);

// Upgrade older databases that do not have the delta-sync cursor column yet.
function ensureColumn(table, column, ddl) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
}
ensureColumn("slips", "changed_at", "changed_at TEXT NOT NULL DEFAULT ''");
ensureColumn("files", "changed_at", "changed_at TEXT NOT NULL DEFAULT ''");

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Max-Age": "86400",
};

function nowIso() {
  return new Date().toISOString();
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
    ...CORS,
  });
  res.end(payload);
}

function sendText(res, status, text) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", ...CORS });
  res.end(text);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY) {
        reject(new Error("Request body is too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readJson(req) {
  const raw = await readBody(req);
  if (!raw.length) return {};
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    throw new Error("Body must be valid JSON.");
  }
}

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString("hex");
}

function cleanEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function publicUser(row) {
  return { id: row.id, email: row.email, name: row.name };
}

function issueToken(userId) {
  const token = crypto.randomBytes(32).toString("hex");
  db.prepare("INSERT INTO tokens (token, user_id, created_at) VALUES (?, ?, ?)").run(token, userId, nowIso());
  return token;
}

function authUser(req) {
  const header = String(req.headers.authorization || "");
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return null;
  const row = db
    .prepare("SELECT u.id, u.email, u.name FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.token = ?")
    .get(match[1]);
  return row || null;
}

function validateCredentials(email, password) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "Enter a valid email address.";
  if (typeof password !== "string" || password.length < 6) return "Password must be at least 6 characters.";
  return null;
}

async function handleRegister(req, res) {
  const body = await readJson(req);
  const email = cleanEmail(body.email);
  const name = String(body.name || "").trim() || email.split("@")[0];
  const password = body.password;
  const problem = validateCredentials(email, password);
  if (problem) return sendJson(res, 400, { ok: false, error: problem });
  const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
  if (existing) return sendJson(res, 409, { ok: false, error: "An account with this email already exists. Sign in instead." });
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = hashPassword(password, salt);
  const id = crypto.randomUUID();
  db.prepare("INSERT INTO users (id, email, name, salt, hash, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    id,
    email,
    name,
    salt,
    hash,
    nowIso(),
  );
  const token = issueToken(id);
  return sendJson(res, 200, { ok: true, token, user: { id, email, name } });
}

async function handleLogin(req, res) {
  const body = await readJson(req);
  const email = cleanEmail(body.email);
  const password = body.password;
  const row = db.prepare("SELECT id, email, name, salt, hash FROM users WHERE email = ?").get(email);
  if (!row || typeof password !== "string") {
    return sendJson(res, 401, { ok: false, error: "Email or password is not correct." });
  }
  const expected = Buffer.from(row.hash, "hex");
  const actual = Buffer.from(hashPassword(password, row.salt), "hex");
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return sendJson(res, 401, { ok: false, error: "Email or password is not correct." });
  }
  const token = issueToken(row.id);
  return sendJson(res, 200, { ok: true, token, user: publicUser(row) });
}

function handleMe(req, res, user) {
  const slipCount = db.prepare("SELECT COUNT(*) AS n FROM slips WHERE user_id = ? AND deleted = 0").get(user.id).n;
  const fileCount = db.prepare("SELECT COUNT(*) AS n FROM files WHERE user_id = ?").get(user.id).n;
  return sendJson(res, 200, { ok: true, user: publicUser(user), slipCount, fileCount });
}

function isoTs(value) {
  const text = String(value || "");
  return /^\d{4}-\d{2}-\d{2}T/.test(text) ? text : nowIso();
}

async function handleSync(req, res, user) {
  const data = await readJson(req);
  const stamp = nowIso();
  const since = typeof data.since === "string" && data.since ? data.since : null;
  const slips = Array.isArray(data.slips) ? data.slips : [];
  const tombstones = Array.isArray(data.tombstones) ? data.tombstones : [];
  const deletedFileKeys = Array.isArray(data.deletedFileKeys) ? data.deletedFileKeys : [];

  const getSlip = db.prepare("SELECT updated_at, deleted FROM slips WHERE user_id = ? AND id = ?");
  const upsertSlip = db.prepare(`
    INSERT INTO slips (user_id, id, json, updated_at, deleted, changed_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at, deleted = excluded.deleted, changed_at = excluded.changed_at
  `);

  for (const slip of slips) {
    if (!slip || typeof slip.id !== "string") continue;
    const ts = isoTs(slip.updatedAt);
    const existing = getSlip.get(user.id, slip.id);
    if (!existing || ts > existing.updated_at) {
      upsertSlip.run(user.id, slip.id, JSON.stringify({ ...slip, updatedAt: ts }), ts, 0, stamp);
    }
  }
  for (const tomb of tombstones) {
    if (!tomb || typeof tomb.id !== "string") continue;
    const ts = isoTs(tomb.updatedAt);
    const existing = getSlip.get(user.id, tomb.id);
    if (!existing || ts > existing.updated_at) {
      upsertSlip.run(user.id, tomb.id, "{}", ts, 1, stamp);
    }
  }

  const delFile = db.prepare("DELETE FROM files WHERE user_id = ? AND key = ?");
  for (const key of deletedFileKeys) {
    if (typeof key === "string") delFile.run(user.id, key);
  }

  // Only send records changed after the client's cursor (differential sync).
  const activeRows = since
    ? db.prepare("SELECT json FROM slips WHERE user_id = ? AND deleted = 0 AND changed_at > ? ORDER BY changed_at DESC").all(user.id, since)
    : db.prepare("SELECT json FROM slips WHERE user_id = ? AND deleted = 0 ORDER BY changed_at DESC").all(user.id);
  const activeSlips = [];
  for (const row of activeRows) {
    try {
      activeSlips.push(JSON.parse(row.json));
    } catch {
      // skip corrupt row
    }
  }
  const tombRows = since
    ? db.prepare("SELECT id, updated_at FROM slips WHERE user_id = ? AND deleted = 1 AND changed_at > ?").all(user.id, since)
    : db.prepare("SELECT id, updated_at FROM slips WHERE user_id = ? AND deleted = 1").all(user.id);
  const tombstonesOut = tombRows.map((r) => ({ id: r.id, updatedAt: r.updated_at }));
  const fileRows = since
    ? db.prepare("SELECT key, mime FROM files WHERE user_id = ? AND changed_at > ?").all(user.id, since)
    : db.prepare("SELECT key, mime FROM files WHERE user_id = ?").all(user.id);

  // Files the client has locally that the server does not have yet.
  const owned = new Set(db.prepare("SELECT key FROM files WHERE user_id = ?").all(user.id).map((r) => r.key));
  const incomingKeys = Array.isArray(data.fileKeys) ? data.fileKeys.filter((k) => typeof k === "string") : [];
  const missingFiles = incomingKeys.filter((k) => !owned.has(k));

  return sendJson(res, 200, {
    ok: true,
    serverTime: stamp,
    slips: activeSlips,
    tombstones: tombstonesOut,
    files: fileRows,
    missingFiles,
  });
}

async function handleFileUpload(req, res, user) {
  const body = await readJson(req);
  const key = typeof body.key === "string" ? body.key : "";
  if (!key) return sendJson(res, 400, { ok: false, error: "File key is required." });
  let data;
  try {
    data = Buffer.from(String(body.base64 || ""), "base64");
  } catch {
    return sendJson(res, 400, { ok: false, error: "File data is not valid base64." });
  }
  const mime = typeof body.mime === "string" && body.mime ? body.mime : "application/octet-stream";
  const stamp = nowIso();
  db.prepare(`
    INSERT INTO files (user_id, key, mime, data, updated_at, changed_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, key) DO UPDATE SET mime = excluded.mime, data = excluded.data, updated_at = excluded.updated_at, changed_at = excluded.changed_at
  `).run(user.id, key, mime, data, stamp, stamp);
  return sendJson(res, 200, { ok: true, key, size: data.length });
}

function handleFileDownload(req, res, user, key) {
  const row = db.prepare("SELECT mime, data FROM files WHERE user_id = ? AND key = ?").get(user.id, key);
  if (!row) return sendJson(res, 404, { ok: false, error: "File not found." });
  const buffer = Buffer.from(row.data);
  res.writeHead(200, {
    "Content-Type": row.mime || "application/octet-stream",
    "Content-Length": buffer.length,
    "Cache-Control": "no-store",
    ...CORS,
  });
  res.end(buffer);
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "OPTIONS") {
      res.writeHead(204, CORS);
      res.end();
      return;
    }
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = decodeURIComponent(url.pathname);

    if (req.method === "GET" && pathname === "/api/health") {
      return sendJson(res, 200, { ok: true, name: "expense-capture-cloud", version: "1.0.0", time: nowIso() });
    }
    if (req.method === "POST" && pathname === "/api/register") return await handleRegister(req, res);
    if (req.method === "POST" && pathname === "/api/login") return await handleLogin(req, res);

    const user = authUser(req);
    if (pathname.startsWith("/api/") && !user) {
      return sendJson(res, 401, { ok: false, error: "Sign in first." });
    }

    if (req.method === "GET" && pathname === "/api/me") return handleMe(req, res, user);
    if (req.method === "POST" && pathname === "/api/sync") return await handleSync(req, res, user);
    if (req.method === "POST" && pathname === "/api/files") return await handleFileUpload(req, res, user);
    if (req.method === "GET" && pathname.startsWith("/api/files/")) {
      const key = pathname.slice("/api/files/".length);
      return handleFileDownload(req, res, user, key);
    }

    return sendText(res, 404, "Not found");
  } catch (err) {
    const message = err instanceof Error ? err.message : "Server error.";
    return sendJson(res, 500, { ok: false, error: message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Expense Capture cloud sync server on http://${HOST}:${PORT}`);
  console.log(`Data folder: ${DATA_DIR}`);
});
