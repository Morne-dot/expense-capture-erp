const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const https = require("https");
const path = require("path");
const chokidar = require("chokidar");

// SQLite sync (Node 22.5+ built-in module)
let DatabaseSync;
try { DatabaseSync = require("node:sqlite").DatabaseSync; } catch { DatabaseSync = null; }

const SUPPORTED = /\.(pdf|png|jpe?g|webp|bmp|tiff?)$/i;

// Fixed local origin so Google OAuth can authorise it once:
// http://localhost:47823 in Authorised JavaScript origins.
const LOCAL_PORT = 47823;
const LOCAL_ORIGIN = `http://localhost:${LOCAL_PORT}`;
const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

let localServer = null;
const SETTINGS_FILE = () => path.join(app.getPath("userData"), "settings.json");

let mainWindow = null;
let watcher = null;
let settings = { watchDir: "", archiveDir: "", syncToken: "" };
const pendingPaths = new Set();

function loadSettings() {
  try {
    const raw = fs.readFileSync(SETTINGS_FILE(), "utf8");
    const parsed = JSON.parse(raw);
    settings = {
      watchDir: typeof parsed.watchDir === "string" ? parsed.watchDir : "",
      archiveDir: typeof parsed.archiveDir === "string" ? parsed.archiveDir : "",
      syncToken: typeof parsed.syncToken === "string" ? parsed.syncToken : "",
    };
  } catch {
    settings = { watchDir: "", archiveDir: "", syncToken: "" };
  }
  return settings;
}

function saveSettings() {
  fs.mkdirSync(path.dirname(SETTINGS_FILE()), { recursive: true });
  fs.writeFileSync(SETTINGS_FILE(), JSON.stringify(settings, null, 2), "utf8");
}

function safeArchiveName(name) {
  return path.basename(String(name || "receipt.pdf")).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
}

// SQLite sync database (Node 22.5+ built-in)
let db = null;
if (DatabaseSync) {
  const DATA_DIR = path.join(app.getPath("userData"), "sync-data");
  fs.mkdirSync(DATA_DIR, { recursive: true });
  db = new DatabaseSync(path.join(DATA_DIR, "erp.db"));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS slips (
      user_id    TEXT NOT NULL,
      id         TEXT NOT NULL,
      json       TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted    INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, id)
    );
    CREATE TABLE IF NOT EXISTS files (
      user_id    TEXT NOT NULL,
      key        TEXT NOT NULL,
      mime       TEXT NOT NULL,
      data       TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted    INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, key)
    );
  `);
}

function getSyncRows(since) {
  if (!db) return [];
  const sixMonthsAgo = new Date();
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
  const cutoff = since && since > sixMonthsAgo.toISOString() ? since : sixMonthsAgo.toISOString();
  const stmt = db.prepare("SELECT json FROM slips WHERE user_id = ? AND deleted = 0 AND updated_at >= ? ORDER BY updated_at DESC");
  const rows = stmt.all("local", cutoff);
  return rows.map((r) => JSON.parse(r.json));
}

function upsertSyncRow(slip) {
  if (!db) return;
  const updatedAt = slip.updatedAt || new Date().toISOString();
  const json = JSON.stringify(slip);
  const stmt = db.prepare(
    "INSERT INTO slips (user_id, id, json, updated_at, deleted) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at, deleted = excluded.deleted"
  );
  stmt.run("local", slip.id, json, updatedAt, 0);
}

function deleteSyncRow(id) {
  if (!db) return;
  db.prepare("UPDATE slips SET deleted = 1 WHERE user_id = ? AND id = ?").run("local", id);
}

function getDeletedSyncRows() {
  if (!db) return [];
  const rows = db.prepare("SELECT id, updated_at FROM slips WHERE user_id = ? AND deleted = 1").all("local");
  return rows.map((r) => ({ id: r.id, updatedAt: r.updated_at }));
}

function upsertSyncFile(file) {
  if (!db || !file || typeof file.key !== "string") return;
  const updatedAt = new Date().toISOString();
  const stmt = db.prepare(
    "INSERT INTO files (user_id, key, mime, data, updated_at, deleted) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET mime = excluded.mime, data = excluded.data, updated_at = excluded.updated_at, deleted = excluded.deleted"
  );
  stmt.run("local", file.key, file.mime || "application/octet-stream", file.data || "", updatedAt, 0);
}

function getSyncFiles(since) {
  if (!db) return [];
  const sixMonthsAgo = new Date();
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
  const cutoff = since && since > sixMonthsAgo.toISOString() ? since : sixMonthsAgo.toISOString();
  const rows = db.prepare("SELECT key, mime, data, updated_at FROM files WHERE user_id = ? AND deleted = 0 AND updated_at >= ?").all("local", cutoff);
  return rows.map((r) => ({ key: r.key, mime: r.mime, data: r.data, updatedAt: r.updated_at }));
}

function deleteSyncFile(key) {
  if (!db) return;
  db.prepare("UPDATE files SET deleted = 1 WHERE user_id = ? AND key = ?").run("local", key);
}

// Sync HTTPS server on LAN (TLS with a self-signed certificate + pairing key).
const SYNC_PORT = 47824;
const SYNC_MAX_BODY = 160 * 1024 * 1024;
let syncServer = null;
let syncSecure = false;
let syncCert = null;
let syncCertError = "";
let syncStarting = false;

function lanCertPaths() {
  const dir = app.getPath("userData");
  return { cert: path.join(dir, "lan-cert.pem"), key: path.join(dir, "lan-key.pem") };
}

function createLanCert() {
  const os = require("os");
  const ips = new Set(["127.0.0.1"]);
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === "IPv4") ips.add(net.address);
    }
  }
  const selfsigned = require("selfsigned");
  const pems = selfsigned.generate([{ name: "commonName", value: "Expense Capture ERP LAN" }], {
    days: 3650,
    keySize: 2048,
    algorithm: "sha256",
    extensions: [
      { name: "basicConstraints", cA: false },
      { name: "keyUsage", digitalSignature: true, keyEncipherment: true },
      { name: "extKeyUsage", serverAuth: true },
      {
        name: "subjectAltName",
        altNames: [{ type: 2, value: "localhost" }, ...Array.from(ips).map((ip) => ({ type: 7, ip }))],
      },
    ],
  });
  return { cert: pems.cert, key: pems.private };
}

function ensureLanCert() {
  if (syncCert) return syncCert;
  syncCertError = "";
  const paths = lanCertPaths();
  try {
    syncCert = { cert: fs.readFileSync(paths.cert, "utf8"), key: fs.readFileSync(paths.key, "utf8") };
    return syncCert;
  } catch {
    // No saved certificate yet. Generate one below.
  }
  try {
    syncCert = createLanCert();
    fs.mkdirSync(path.dirname(paths.cert), { recursive: true });
    fs.writeFileSync(paths.cert, syncCert.cert, "utf8");
    fs.writeFileSync(paths.key, syncCert.key, { encoding: "utf8", mode: 0o600 });
    return syncCert;
  } catch (err) {
    syncCertError = err instanceof Error ? err.message : String(err);
    console.error("Could not create the LAN TLS certificate:", err);
    syncCert = null;
    return null;
  }
}

function certFingerprint(certPem) {
  return crypto.createHash("sha256").update(certPem).digest("hex");
}

function syncCorsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Sync-Token",
    "Cache-Control": "no-store",
  };
}

function sendSyncJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    ...syncCorsHeaders(),
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function isSyncAuthorized(req) {
  const expected = settings.syncToken;
  const got = req.headers["x-sync-token"];
  if (!expected || typeof got !== "string") return false;
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function readSyncBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > SYNC_MAX_BODY) {
        reject(new Error("Request body is too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function startSyncServer() {
  if (syncServer || syncStarting) return;
  if (!db) {
    console.error("Sync server not started: SQLite sync database is not available.");
    return;
  }
  syncStarting = true;
  let certs = null;
  try {
    certs = ensureLanCert();
  } catch (err) {
    syncCertError = err instanceof Error ? err.message : String(err);
    certs = null;
  }
  syncSecure = Boolean(certs);
  let handler;
  try {
    handler = (req, res) => {
    let url;
    try {
      url = new URL(req.url || "/", `${syncSecure ? "https" : "http"}://${req.headers.host || "localhost"}`);
    } catch {
      sendSyncJson(res, 400, { ok: false, error: "Bad request" });
      return;
    }
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      sendSyncJson(res, 400, { ok: false, error: "Bad request" });
      return;
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204, syncCorsHeaders());
      res.end();
      return;
    }
    if (!pathname.startsWith("/api/")) {
      sendSyncJson(res, 404, { ok: false, error: "Not found" });
      return;
    }
    if (!isSyncAuthorized(req)) {
      sendSyncJson(res, 401, { ok: false, error: "The sync key is missing or not correct." });
      return;
    }
    if (!db) {
      sendSyncJson(res, 503, { ok: false, error: "The sync database is not available on this PC." });
      return;
    }

    if (req.method === "GET" && pathname === "/api/sync-health") {
      sendSyncJson(res, 200, { ok: true, name: "expense-sync", time: new Date().toISOString() });
      return;
    }

    if (req.method === "POST" && pathname === "/api/sync-receive") {
      readSyncBody(req)
        .then((body) => {
          let data;
          try {
            data = JSON.parse(body);
          } catch {
            sendSyncJson(res, 400, { ok: false, error: "Body must be valid JSON." });
            return;
          }
          const slips = Array.isArray(data.slips) ? data.slips : [];
          const tombstones = Array.isArray(data.tombstones) ? data.tombstones : [];
          const files = Array.isArray(data.files) ? data.files : [];
          let received = 0;
          for (const slip of slips) {
            if (slip && typeof slip.id === "string") {
              // Cross-device duplicate check by file hash.
              if (slip.fileHash) {
                const existing = db.prepare("SELECT id FROM slips WHERE user_id = ? AND json LIKE ?").all("local", `%\"fileHash\":\"${slip.fileHash}\"%`);
                if (existing.some((r) => r.id !== slip.id)) continue;
              }
              upsertSyncRow(slip);
              received++;
            }
          }
          let deleted = 0;
          for (const tomb of tombstones) {
            if (tomb && typeof tomb.id === "string") {
              deleteSyncRow(tomb.id);
              deleted++;
            }
          }
          let filesReceived = 0;
          for (const file of files) {
            if (file && typeof file.key === "string") {
              upsertSyncFile(file);
              filesReceived++;
            }
          }
          sendSyncJson(res, 200, { ok: true, received, deleted, filesReceived });
        })
        .catch((err) => {
          sendSyncJson(res, 413, { ok: false, error: err instanceof Error ? err.message : "Bad request" });
        });
      return;
    }

    if (req.method === "GET" && pathname === "/api/sync-send") {
      const since = url.searchParams.get("since") || null;
      const slips = getSyncRows(since);
      const tombstones = getDeletedSyncRows();
      const files = getSyncFiles(since);
      sendSyncJson(res, 200, {
        ok: true,
        slips,
        tombstones,
        files,
        count: slips.length,
        serverTime: new Date().toISOString(),
      });
      return;
    }

    sendSyncJson(res, 404, { ok: false, error: "Not found" });
  };
  } catch (err) {
    syncCertError = err instanceof Error ? err.message : String(err);
    console.error("Sync handler setup failed:", err);
    syncStarting = false;
    return;
  }

  let server;
  try {
    server = certs
      ? https.createServer({ key: certs.key, cert: certs.cert }, handler)
      : http.createServer(handler);
  } catch (err) {
    syncCertError = err instanceof Error ? err.message : String(err);
    console.error("Could not create the sync server, falling back to HTTP:", err);
    certs = null;
    syncSecure = false;
    syncCert = null;
    try { fs.unlinkSync(lanCertPaths().cert); } catch { /* ignore */ }
    try { fs.unlinkSync(lanCertPaths().key); } catch { /* ignore */ }
    server = http.createServer(handler);
  }
  server.on("error", (err) => {
    console.error("Sync server error:", err);
    syncStarting = false;
  });
  try {
    server.listen(SYNC_PORT, "0.0.0.0", () => {
      console.log(`Sync server on ${syncSecure ? "https" : "http"}://0.0.0.0:${SYNC_PORT}`);
      syncServer = server;
      syncStarting = false;
    });
  } catch (err) {
    syncCertError = err instanceof Error ? err.message : String(err);
    console.error("Could not start the sync server:", err);
    syncStarting = false;
  }
}

function stopSyncServer() {
  if (syncServer) { syncServer.close(); syncServer = null; }
}

function sendWatchedFile(filePath) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!SUPPORTED.test(filePath)) return;
  if (pendingPaths.has(filePath)) return;
  pendingPaths.add(filePath);
  fs.readFile(filePath, (err, data) => {
    if (err) {
      pendingPaths.delete(filePath);
      return;
    }
    mainWindow.webContents.send("erp:watched-file", {
      fileName: path.basename(filePath),
      base64: data.toString("base64"),
      sourcePath: filePath,
    });
  });
}

function startWatcher() {
  if (watcher) {
    watcher.close().catch(() => undefined);
    watcher = null;
  }
  pendingPaths.clear();
  if (!settings.watchDir) return;
  try {
    fs.mkdirSync(settings.watchDir, { recursive: true });
  } catch {
    return;
  }
  watcher = chokidar.watch(settings.watchDir, {
    ignoreInitial: true,
    depth: 0,
    persistent: true,
    usePolling: true,
    interval: 1000,
    awaitWriteFinish: { stabilityThreshold: 1400, pollInterval: 200 },
  });
  watcher.on("add", (filePath) => sendWatchedFile(filePath));
}

function isSupportedPath(filePath) {
  return typeof filePath === "string" && SUPPORTED.test(filePath) && fs.existsSync(filePath) && fs.statSync(filePath).isFile();
}

function sendOpenPath(filePath) {
  fs.readFile(filePath, (err, data) => {
    if (err || !mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send("erp:open-file", {
      fileName: path.basename(filePath),
      base64: data.toString("base64"),
    });
  });
}

function distDirPath() {
  return app.isPackaged ? path.join(process.resourcesPath, "dist") : path.join(__dirname, "..", "dist");
}

// Serve the built app over http://localhost so Google sign-in, camera and
// service workers get a normal web origin instead of file://.
function startLocalServer(distDir) {
  const root = path.resolve(distDir);
  const indexFile = path.join(root, "index.html");
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        if (req.method !== "GET" && req.method !== "HEAD") {
          res.writeHead(405, { Allow: "GET, HEAD" });
          res.end();
          return;
        }
        let pathname;
        try {
          pathname = decodeURIComponent(new URL(req.url || "/", LOCAL_ORIGIN).pathname);
        } catch {
          res.writeHead(400);
          res.end("Bad request");
          return;
        }
        const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
        let filePath = path.resolve(root, relative);
        if (filePath !== root && !filePath.startsWith(root + path.sep)) {
          res.writeHead(403);
          res.end("Forbidden");
          return;
        }
        let stat = null;
        try {
          stat = fs.statSync(filePath);
        } catch {
          stat = null;
        }
        if (!stat || stat.isDirectory()) {
          // Single-page app: unknown paths without a file extension get index.html.
          if (path.extname(relative)) {
            res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("Not found");
            return;
          }
          filePath = indexFile;
          stat = fs.statSync(filePath);
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
          "Content-Length": stat.size,
          "Cache-Control": "no-cache",
        });
        if (req.method === "HEAD") {
          res.end();
          return;
        }
        const stream = fs.createReadStream(filePath);
        stream.on("error", () => res.destroy());
        stream.pipe(res);
      } catch {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Server error");
      }
    });
    server.on("error", reject);
    server.listen(LOCAL_PORT, "127.0.0.1", () => {
      localServer = server;
      resolve(server);
    });
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 980,
    minHeight: 640,
    backgroundColor: "#f5f3ed",
    title: "Expense Capture ERP",
    icon: path.join(__dirname, "build", "icon.ico"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const devUrl = process.env.ERP_DEV_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadURL(`${LOCAL_ORIGIN}/`);
  }

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    for (const arg of argv.slice(1)) {
      if (isSupportedPath(arg)) sendOpenPath(arg);
    }
  });
}

app.whenReady().then(async () => {
  if (!gotLock) return;
  app.setAppUserModelId("com.expensecapture.erp");
  loadSettings();
  if (!settings.watchDir) {
    settings.watchDir = path.join(app.getPath("pictures"), "ExpenseCapture", "Inbox");
  }
  if (!settings.archiveDir) {
    settings.archiveDir = path.join(app.getPath("pictures"), "ExpenseCapture", "Filed PDFs");
  }
  if (!settings.syncToken) {
    settings.syncToken = crypto.randomBytes(24).toString("hex");
  }
  try {
    fs.mkdirSync(settings.watchDir, { recursive: true });
    fs.mkdirSync(settings.archiveDir, { recursive: true });
  } catch {
    // The user can pick a new folder in Settings.
  }
  saveSettings();

  ipcMain.handle("erp:get-settings", () => ({ ...settings }));

  ipcMain.handle("erp:choose-folder", async (_event, kind) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: kind === "watch" ? "Choose the folder to watch for new scans" : "Choose the folder for stamped PDFs",
      defaultPath: kind === "watch" ? settings.watchDir : settings.archiveDir,
      properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled || !result.filePaths.length) return null;
    return result.filePaths[0];
  });

  ipcMain.handle("erp:set-watch-dir", (_event, dir) => {
    if (typeof dir === "string" && dir) settings.watchDir = dir;
    saveSettings();
    startWatcher();
    return { ...settings };
  });

  ipcMain.handle("erp:set-archive-dir", (_event, dir) => {
    if (typeof dir === "string" && dir) settings.archiveDir = dir;
    saveSettings();
    return { ...settings };
  });

  ipcMain.handle("erp:watch-start", () => {
    startWatcher();
    return { ...settings };
  });

  ipcMain.handle("erp:sync-start", () => {
    startSyncServer();
    return { ok: true, port: SYNC_PORT, secure: syncSecure };
  });

  ipcMain.handle("erp:sync-stop", () => {
    stopSyncServer();
    return { ok: true };
  });

  ipcMain.handle("erp:sync-status", () => {
    return { ok: true, port: SYNC_PORT, dbAvailable: !!db, secure: syncSecure };
  });

  ipcMain.handle("erp:get-local-ip", () => {
    const os = require("os");
    const nets = os.networkInterfaces();
    let cert = null;
    try {
      cert = ensureLanCert();
    } catch (err) {
      syncCertError = err instanceof Error ? err.message : String(err);
      cert = null;
    }
    for (const name of Object.keys(nets)) {
      for (const net of nets[name] || []) {
        if (net.family === "IPv4" && !net.internal) {
          const scheme = cert ? "https" : "http";
          return {
            ok: true,
            ip: net.address,
            port: SYNC_PORT,
            secure: Boolean(cert),
            url: `${scheme}://${net.address}:${SYNC_PORT}`,
            token: settings.syncToken,
            fingerprint: cert ? certFingerprint(cert.cert) : "",
            certError: cert ? "" : (syncCertError || "Could not create the TLS certificate. The PC is serving HTTP."),
          };
        }
      }
    }
    return { ok: false, error: "No LAN IP found" };
  });

  ipcMain.handle("erp:save-filed", async (_event, fileName, bytes) => {
    try {
      if (!settings.archiveDir) return { ok: false, error: "Choose a PDF archive folder in Settings." };
      fs.mkdirSync(settings.archiveDir, { recursive: true });
      let target = path.join(settings.archiveDir, safeArchiveName(fileName));
      if (fs.existsSync(target)) {
        const ext = path.extname(target);
        const base = target.slice(0, -ext.length);
        target = `${base}-${Date.now()}${ext}`;
      }
      await fs.promises.writeFile(target, Buffer.from(bytes));
      return { ok: true, path: target };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Could not write the PDF file." };
    }
  });

  ipcMain.handle("erp:save-export", async (_event, fileName, bytes) => {
    try {
      const dir = app.getPath("downloads");
      fs.mkdirSync(dir, { recursive: true });
      let target = path.join(dir, safeArchiveName(fileName || "expense-register.xlsx"));
      if (fs.existsSync(target)) {
        const ext = path.extname(target);
        const base = target.slice(0, -ext.length);
        target = `${base}-${Date.now()}${ext}`;
      }
      await fs.promises.writeFile(target, Buffer.from(bytes));
      return { ok: true, path: target };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Could not save the Excel file." };
    }
  });

  ipcMain.handle("erp:open-export", async (_event, target) => {
    try {
      if (typeof target !== "string" || !fs.existsSync(target)) {
        return { ok: false, error: "The Excel file was not found." };
      }
      const err = await shell.openPath(target);
      return err ? { ok: false, error: err } : { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Could not open the Excel file." };
    }
  });

  ipcMain.handle("erp:show-export", (_event, target) => {
    if (typeof target === "string" && fs.existsSync(target)) {
      shell.showItemInFolder(target);
    }
  });

  ipcMain.handle("erp:ack-processed", async (_event, sourcePath) => {
    if (!sourcePath) return;
    pendingPaths.delete(sourcePath);
    try {
      const resolved = path.resolve(String(sourcePath));
      const stat = await fs.promises.stat(resolved).catch(() => null);
      if (stat && stat.isFile()) {
        await fs.promises.rm(resolved, { force: true });
      }
    } catch {
      // The renderer already has the PDF stored, so a failed delete is not fatal.
    }
  });

  // Start the LAN sync server so Android can connect.
  startSyncServer();

  const devUrl = process.env.ERP_DEV_URL;
  if (devUrl) {
    if (gotLock) createWindow();
  } else {
    try {
      await startLocalServer(distDirPath());
    } catch (err) {
      const busy = err && err.code === "EADDRINUSE";
      dialog.showErrorBox(
        "Expense Capture ERP could not start",
        busy
          ? `Port ${LOCAL_PORT} is already in use by another program. Close that program and start Expense Capture ERP again.`
          : `Could not start the local app server on ${LOCAL_ORIGIN}: ${err instanceof Error ? err.message : String(err)}`
      );
      app.quit();
      return;
    }
    if (gotLock) createWindow();
  }

  // Files passed on the command line ("Open with" in Windows).
  for (const arg of process.argv.slice(1)) {
    if (isSupportedPath(arg)) {
      mainWindow.webContents.once("did-finish-load", () => sendOpenPath(arg));
    }
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (watcher) watcher.close().catch(() => undefined);
  if (process.platform !== "darwin") app.quit();
});

app.on("will-quit", () => {
  if (localServer) {
    localServer.close();
    localServer = null;
  }
  stopSyncServer();
});
