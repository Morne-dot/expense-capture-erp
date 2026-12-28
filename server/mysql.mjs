// Expense Capture ERP — MySQL cloud sync server.
// Uses mysql2 for MySQL/MariaDB connections.
// Run: node server/mysql.mjs
// Env:
//   PORT (default 8787)
//   HOST (default 0.0.0.0)
//   DB_HOST (default localhost)
//   DB_PORT (default 3306)
//   DB_NAME (from DB_url secret)
//   DB_USER (from DB_User secret)
//   DB_PASSWORD (from DB_User_Password secret)
//   TLS_CERT, TLS_KEY (PEM file paths for direct HTTPS)
//   TRUST_PROXY=1 (TLS ended by a trusted proxy)

import http from "node:http";
import https from "node:https";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "0.0.0.0";
const DB_HOST = process.env.DB_HOST;
const DB_PORT = Number(process.env.DB_PORT || 3306);
const DB_NAME = process.env.DB_NAME || process.env.DB_url;
const DB_USER = process.env.DB_USER || process.env.DB_User;
const DB_PASSWORD = process.env.DB_PASSWORD || process.env.DB_User_Password;

const missing = [];
if (!DB_HOST) missing.push("DB_HOST");
if (!DB_NAME) missing.push("DB_NAME (or DB_url)");
if (!DB_USER) missing.push("DB_USER (or DB_User)");
if (!DB_PASSWORD) missing.push("DB_PASSWORD (or DB_User_Password)");

if (missing.length > 0) {
  console.error("");
  console.error("Expense Capture ERP — MySQL cloud sync server");
  console.error("Cannot start: required database environment variables are missing.");
  console.error("");
  console.error("Missing:");
  for (const name of missing) console.error(`  - ${name}`);
  console.error("");
  console.error("Setup guide:");
  console.error("  1. Create a MySQL database on your hosting provider.");
  console.error("  2. Create a database user with read/write access to that database.");
  console.error("  3. Set these environment variables before running the server:");
  console.error("       DB_HOST     = hostname of the MySQL server (e.g. 169.239.217.62)");
  console.error("       DB_PORT     = MySQL port (default 3306)");
  console.error("       DB_NAME     = database name (alias: DB_url)");
  console.error("       DB_USER     = database user (alias: DB_User)");
  console.error("       DB_PASSWORD = database password (alias: DB_User_Password)");
  console.error("  4. Run the server again: node server/mysql.mjs");
  console.error("");
  console.error("Examples:");
  console.error("  Windows PowerShell:");
  console.error("    $env:DB_HOST='169.239.217.62'; $env:DB_PORT='3306'; $env:DB_NAME='w0wco_Expense_Capture_Erp'; $env:DB_USER='w0w_app'; $env:DB_PASSWORD='your-password'; node server/mysql.mjs");
  console.error("  Linux / macOS:");
  console.error("    DB_HOST=169.239.217.62 DB_PORT=3306 DB_NAME=w0wco_Expense_Capture_Erp DB_USER=w0w_app DB_PASSWORD=your-password node server/mysql.mjs");
  console.error("");
  console.error("Or create a .env file in the server folder and load it before starting.");
  console.error("");
  process.exit(1);
}
const MAX_BODY = 160 * 1024 * 1024;
const SESSION_TTL_MS = 30 * 60 * 1000;
const HKDF_INFO = "expense-capture-sync-v1";

const pool = mysql.createPool({
  host: DB_HOST,
  port: DB_PORT,
  user: DB_USER,
  password: DB_PASSWORD,
  database: DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
});

// Initialize tables
async function initTables() {
  const conn = await pool.getConnection();
  try {
    await conn.execute(`
      CREATE TABLE IF NOT EXISTS users (
        id VARCHAR(36) PRIMARY KEY,
        email VARCHAR(255) NOT NULL UNIQUE,
        name VARCHAR(255) NOT NULL,
        salt VARCHAR(64) NOT NULL,
        hash VARCHAR(256) NOT NULL,
        created_at VARCHAR(32) NOT NULL
      )
    `);
    await conn.execute(`
      CREATE TABLE IF NOT EXISTS tokens (
        token VARCHAR(64) PRIMARY KEY,
        user_id VARCHAR(36) NOT NULL,
        created_at VARCHAR(32) NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id)
      )
    `);
    await conn.execute(`
      CREATE TABLE IF NOT EXISTS slips (
        user_id VARCHAR(36) NOT NULL,
        id VARCHAR(64) NOT NULL,
        json LONGTEXT NOT NULL,
        updated_at VARCHAR(32) NOT NULL,
        deleted TINYINT NOT NULL DEFAULT 0,
        changed_at VARCHAR(32) NOT NULL DEFAULT '',
        PRIMARY KEY (user_id, id)
      )
    `);
    await conn.execute(`
      CREATE TABLE IF NOT EXISTS files (
        user_id VARCHAR(36) NOT NULL,
        \`key\` VARCHAR(255) NOT NULL,
        mime VARCHAR(128) NOT NULL,
        data LONGBLOB NOT NULL,
        updated_at VARCHAR(32) NOT NULL,
        changed_at VARCHAR(32) NOT NULL DEFAULT '',
        PRIMARY KEY (user_id, \`key\`)
      )
    `);
    console.log("MySQL tables initialized.");
  } finally {
    conn.release();
  }
}

const sessions = new Map();

function nowIso() {
  return new Date().toISOString();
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

async function issueToken(userId) {
  const token = crypto.randomBytes(32).toString("hex");
  await pool.execute("INSERT INTO tokens (token, user_id, created_at) VALUES (?, ?, ?)", [token, userId, nowIso()]);
  return token;
}

async function authUser(req) {
  const header = String(req.headers.authorization || "");
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return null;
  const [rows] = await pool.execute(
    "SELECT u.id, u.email, u.name FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.token = ?",
    [match[1]]
  );
  return rows.length ? rows[0] : null;
}

function encryptJson(key, value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plain = Buffer.from(JSON.stringify(value), "utf8");
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    iv: iv.toString("base64"),
    data: Buffer.concat([enc, tag]).toString("base64"),
  });
}

function decryptJson(key, envelope) {
  try {
    const iv = Buffer.from(String(envelope?.iv || ""), "base64");
    const raw = Buffer.from(String(envelope?.data || ""), "base64");
    if (iv.length !== 12 || raw.length < 16) throw new Error("bad envelope");
    const tag = raw.subarray(raw.length - 16);
    const enc = raw.subarray(0, raw.length - 16);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(enc), decipher.final()]);
    return JSON.parse(plain.toString("utf8"));
  } catch {
    throw new Error("Could not decrypt the request.");
  }
}

function getSession(req) {
  const id = req.headers["x-session-id"];
  if (typeof id !== "string" || !id) return null;
  const session = sessions.get(id);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(id);
    return null;
  }
  return session;
}

function sendJson(res, status, body, encKey) {
  const encrypted = Boolean(encKey);
  const payload = encrypted ? encryptJson(encKey, body) : JSON.stringify(body);
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Session-Id, X-Encrypted",
    "Access-Control-Expose-Headers": "X-Encrypted",
  };
  if (encrypted) headers["X-Encrypted"] = "1";
  res.writeHead(status, headers);
  res.end(payload);
}

function sendText(res, status, text) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Access-Control-Allow-Origin": "*" });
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

async function readJson(req, encKey) {
  const raw = await readBody(req);
  if (!raw.length) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new Error("Body must be valid JSON.");
  }
  if (encKey) {
    return decryptJson(encKey, parsed);
  }
  return parsed;
}

async function handleHandshake(req, res) {
  const body = await readJson(req);
  const clientJwk = body.clientPublicKey;
  if (!clientJwk || typeof clientJwk !== "object") {
    return sendJson(res, 400, { ok: false, error: "Client public key is required." });
  }
  let clientPublicKey;
  try {
    clientPublicKey = crypto.createPublicKey({ key: clientJwk, format: "jwk" });
  } catch {
    return sendJson(res, 400, { ok: false, error: "Client public key is not valid." });
  }
  const { publicKey: serverPublicKey, privateKey: serverPrivateKey } = crypto.generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const shared = crypto.diffieHellman({ privateKey: serverPrivateKey, publicKey: clientPublicKey });
  const salt = crypto.randomBytes(16);
  const key = Buffer.from(crypto.hkdfSync("sha256", shared, salt, HKDF_INFO, 32));
  const sessionId = crypto.randomBytes(24).toString("hex");
  const expiresAt = Date.now() + SESSION_TTL_MS;
  sessions.set(sessionId, { key, expiresAt });
  return sendJson(res, 200, {
    ok: true,
    sessionId,
    salt: salt.toString("base64"),
    serverPublicKey: serverPublicKey.export({ format: "jwk" }),
    expiresAt,
  });
}

async function handleRegister(req, res) {
  const body = await readJson(req);
  const email = cleanEmail(body.email);
  const name = String(body.name || "").trim() || email.split("@")[0];
  const password = body.password;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return sendJson(res, 400, { ok: false, error: "Enter a valid email address." });
  if (typeof password !== "string" || password.length < 6) return sendJson(res, 400, { ok: false, error: "Password must be at least 6 characters." });

  const [existing] = await pool.execute("SELECT id FROM users WHERE email = ?", [email]);
  if (existing.length) return sendJson(res, 409, { ok: false, error: "An account with this email already exists. Sign in instead." });

  const salt = crypto.randomBytes(16).toString("hex");
  const hash = hashPassword(password, salt);
  const id = crypto.randomUUID();
  await pool.execute(
    "INSERT INTO users (id, email, name, salt, hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [id, email, name, salt, hash, nowIso()]
  );
  const token = await issueToken(id);
  return sendJson(res, 200, { ok: true, token, user: { id, email, name } });
}

async function handleLogin(req, res) {
  const body = await readJson(req);
  const email = cleanEmail(body.email);
  const password = body.password;
  const [rows] = await pool.execute("SELECT id, email, name, salt, hash FROM users WHERE email = ?", [email]);
  if (!rows.length || typeof password !== "string") {
    return sendJson(res, 401, { ok: false, error: "Email or password is not correct." });
  }
  const row = rows[0];
  const expected = Buffer.from(row.hash, "hex");
  const actual = Buffer.from(hashPassword(password, row.salt), "hex");
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return sendJson(res, 401, { ok: false, error: "Email or password is not correct." });
  }
  const token = await issueToken(row.id);
  return sendJson(res, 200, { ok: true, token, user: { id: row.id, email: row.email, name: row.name } });
}

async function handleMe(req, res, user) {
  const [slipRows] = await pool.execute("SELECT COUNT(*) AS n FROM slips WHERE user_id = ? AND deleted = 0", [user.id]);
  const [fileRows] = await pool.execute("SELECT COUNT(*) AS n FROM files WHERE user_id = ?", [user.id]);
  return sendJson(res, 200, { ok: true, user: { id: user.id, email: user.email, name: user.name }, slipCount: slipRows[0].n, fileCount: fileRows[0].n });
}

function isoTs(value) {
  const text = String(value || "");
  return /^\d{4}-\d{2}-\d{2}T/.test(text) ? text : nowIso();
}

async function handleSync(req, res, user, encKey) {
  const data = await readJson(req, encKey);
  const stamp = nowIso();
  const since = typeof data.since === "string" && data.since ? data.since : null;
  const slips = Array.isArray(data.slips) ? data.slips : [];
  const tombstones = Array.isArray(data.tombstones) ? data.tombstones : [];
  const deletedFileKeys = Array.isArray(data.deletedFileKeys) ? data.deletedFileKeys : [];

  for (const slip of slips) {
    if (!slip || typeof slip.id !== "string") continue;
    const ts = isoTs(slip.updatedAt);
    const [existing] = await pool.execute("SELECT updated_at FROM slips WHERE user_id = ? AND id = ?", [user.id, slip.id]);
    if (!existing.length || ts > existing[0].updated_at) {
      await pool.execute(
        `INSERT INTO slips (user_id, id, json, updated_at, deleted, changed_at) VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE json = VALUES(json), updated_at = VALUES(updated_at), deleted = VALUES(deleted), changed_at = VALUES(changed_at)`,
        [user.id, slip.id, JSON.stringify({ ...slip, updatedAt: ts }), ts, 0, stamp]
      );
    }
  }
  for (const tomb of tombstones) {
    if (!tomb || typeof tomb.id !== "string") continue;
    const ts = isoTs(tomb.updatedAt);
    const [existing] = await pool.execute("SELECT updated_at FROM slips WHERE user_id = ? AND id = ?", [user.id, tomb.id]);
    if (!existing.length || ts > existing[0].updated_at) {
      await pool.execute(
        `INSERT INTO slips (user_id, id, json, updated_at, deleted, changed_at) VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE json = VALUES(json), updated_at = VALUES(updated_at), deleted = VALUES(deleted), changed_at = VALUES(changed_at)`,
        [user.id, tomb.id, "{}", ts, 1, stamp]
      );
    }
  }

  for (const key of deletedFileKeys) {
    if (typeof key === "string") {
      await pool.execute("DELETE FROM files WHERE user_id = ? AND `key` = ?", [user.id, key]);
    }
  }

  // Differential sync
  let activeSlips = [];
  if (since) {
    const [rows] = await pool.execute("SELECT json FROM slips WHERE user_id = ? AND deleted = 0 AND changed_at > ? ORDER BY changed_at DESC", [user.id, since]);
    activeSlips = rows.map((r) => { try { return JSON.parse(r.json); } catch { return null; } }).filter(Boolean);
  } else {
    const [rows] = await pool.execute("SELECT json FROM slips WHERE user_id = ? AND deleted = 0 ORDER BY changed_at DESC", [user.id]);
    activeSlips = rows.map((r) => { try { return JSON.parse(r.json); } catch { return null; } }).filter(Boolean);
  }

  let tombstonesOut = [];
  if (since) {
    const [rows] = await pool.execute("SELECT id, updated_at FROM slips WHERE user_id = ? AND deleted = 1 AND changed_at > ?", [user.id, since]);
    tombstonesOut = rows.map((r) => ({ id: r.id, updatedAt: r.updated_at }));
  } else {
    const [rows] = await pool.execute("SELECT id, updated_at FROM slips WHERE user_id = ? AND deleted = 1", [user.id]);
    tombstonesOut = rows.map((r) => ({ id: r.id, updatedAt: r.updated_at }));
  }

  let fileRows = [];
  if (since) {
    const [rows] = await pool.execute("SELECT `key`, mime FROM files WHERE user_id = ? AND changed_at > ?", [user.id, since]);
    fileRows = rows;
  } else {
    const [rows] = await pool.execute("SELECT `key`, mime FROM files WHERE user_id = ?", [user.id]);
    fileRows = rows;
  }

  const [ownedRows] = await pool.execute("SELECT `key` FROM files WHERE user_id = ?", [user.id]);
  const owned = new Set(ownedRows.map((r) => r.key));
  const incomingKeys = Array.isArray(data.fileKeys) ? data.fileKeys.filter((k) => typeof k === "string") : [];
  const missingFiles = incomingKeys.filter((k) => !owned.has(k));

  return sendJson(res, 200, {
    ok: true,
    serverTime: stamp,
    slips: activeSlips,
    tombstones: tombstonesOut,
    files: fileRows.map((r) => ({ key: r.key, mime: r.mime })),
    missingFiles,
  }, encKey);
}

async function handleFileUpload(req, res, user, encKey) {
  const body = await readJson(req, encKey);
  const key = typeof body.key === "string" ? body.key : "";
  if (!key) return sendJson(res, 400, { ok: false, error: "File key is required." }, encKey);
  let data;
  try {
    data = Buffer.from(String(body.base64 || ""), "base64");
  } catch {
    return sendJson(res, 400, { ok: false, error: "File data is not valid base64." }, encKey);
  }
  const mime = typeof body.mime === "string" && body.mime ? body.mime : "application/octet-stream";
  const stamp = nowIso();
  await pool.execute(
    `INSERT INTO files (user_id, \`key\`, mime, data, updated_at, changed_at) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE mime = VALUES(mime), data = VALUES(data), updated_at = VALUES(updated_at), changed_at = VALUES(changed_at)`,
    [user.id, key, mime, data, stamp, stamp]
  );
  return sendJson(res, 200, { ok: true, key, size: data.length }, encKey);
}

async function handleFileDownload(req, res, user, key, encKey) {
  const [rows] = await pool.execute("SELECT mime, data FROM files WHERE user_id = ? AND `key` = ?", [user.id, key]);
  if (!rows.length) return sendJson(res, 404, { ok: false, error: "File not found." }, encKey);
  const row = rows[0];
  const buffer = Buffer.from(row.data);
  return sendJson(res, 200, {
    ok: true,
    mime: row.mime || "application/octet-stream",
    base64: buffer.toString("base64"),
  }, encKey);
}

async function handleRequest(req, res) {
  try {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Session-Id, X-Encrypted",
        "Access-Control-Expose-Headers": "X-Encrypted",
      });
      res.end();
      return;
    }
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = decodeURIComponent(url.pathname);

    if (req.method === "GET" && pathname === "/api/health") {
      return sendJson(res, 200, { ok: true, name: "expense-capture-cloud-mysql", version: "1.1.0", time: nowIso() });
    }
    if (req.method === "POST" && pathname === "/api/handshake") return await handleHandshake(req, res);

    if (pathname.startsWith("/api/")) {
      const session = getSession(req);
      if (!session) {
        return sendJson(res, 401, { ok: false, code: "HANDSHAKE_REQUIRED", error: "Handshake required." });
      }
      res.encKey = session.key;
      req._encKey = session.key;
      if (req.method !== "GET" && req.method !== "HEAD") {
        req._raw = await readBody(req);
      }
    }

    if (req.method === "POST" && pathname === "/api/register") return await handleRegister(req, res);
    if (req.method === "POST" && pathname === "/api/login") return await handleLogin(req, res);

    const user = await authUser(req);
    if (pathname.startsWith("/api/") && !user && pathname !== "/api/health" && pathname !== "/api/handshake") {
      return sendJson(res, 401, { ok: false, error: "Sign in first." });
    }

    if (req.method === "GET" && pathname === "/api/me") return await handleMe(req, res, user);
    if (req.method === "POST" && pathname === "/api/sync") return await handleSync(req, res, user, res.encKey);
    if (req.method === "POST" && pathname === "/api/files") return await handleFileUpload(req, res, user, res.encKey);
    if (req.method === "GET" && pathname.startsWith("/api/files/")) {
      const key = pathname.slice("/api/files/".length);
      return await handleFileDownload(req, res, user, key, res.encKey);
    }

    return sendText(res, 404, "Not found");
  } catch (err) {
    const message = err instanceof Error ? err.message : "Server error.";
    return sendJson(res, 500, { ok: false, error: message });
  }
}

let server;
if (process.env.TLS_CERT && process.env.TLS_KEY) {
  try {
    const cert = fs.readFileSync(process.env.TLS_CERT);
    const key = fs.readFileSync(process.env.TLS_KEY);
    server = https.createServer({ cert, key }, handleRequest);
  } catch (err) {
    console.error(`Could not read TLS_CERT / TLS_KEY: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
} else {
  server = http.createServer(handleRequest);
}

initTables().then(() => {
  server.listen(PORT, HOST, () => {
    console.log(`Expense Capture MySQL cloud sync server on http://${HOST}:${PORT}`);
    console.log(`Database: ${DB_NAME} on ${DB_HOST}:${DB_PORT}`);
  });
}).catch((err) => {
  console.error("Failed to initialize database:", err.message);
  process.exit(1);
});
