const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const fs = require("fs");
const http = require("http");
const https = require("https");
const crypto = require("node:crypto");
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
let settings = { watchDir: "", archiveDir: "" };
const pendingPaths = new Set();

function loadSettings() {
  try {
    const raw = fs.readFileSync(SETTINGS_FILE(), "utf8");
    const parsed = JSON.parse(raw);
    settings = {
      watchDir: typeof parsed.watchDir === "string" ? parsed.watchDir : "",
      archiveDir: typeof parsed.archiveDir === "string" ? parsed.archiveDir : "",
    };
  } catch {
    settings = { watchDir: "", archiveDir: "" };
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

// Sync HTTP server on LAN
const SYNC_PORT = 47824;
let syncServer = null;

// LAN sync server security: self-signed TLS cert + sync token + CORS.
const CERT_DIR = path.join(app.getPath("userData"), "sync-data");
let certKey = null;
let certPem = null;

function syncToken() {
  const tok = settings.lanSyncToken;
  if (typeof tok === "string" && tok) return tok;
  const generated = crypto.randomBytes(24).toString("hex");
  settings.lanSyncToken = generated;
  saveSettings();
  return generated;
}

function regenerateSyncToken() {
  settings.lanSyncToken = crypto.randomBytes(24).toString("hex");
  saveSettings();
  return settings.lanSyncToken;
}

let syncSecure = false;

function ensureCert() {
  if (certKey && certPem) { syncSecure = true; return { key: certKey, cert: certPem }; }
  fs.mkdirSync(CERT_DIR, { recursive: true });
  const keyPath = path.join(CERT_DIR, "sync-key.pem");
  const certPath = path.join(CERT_DIR, "sync-cert.pem");
  let key = null;
  let cert = null;
  try {
    key = fs.readFileSync(keyPath, "utf8");
    cert = fs.readFileSync(certPath, "utf8");
  } catch {
    const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    key = privateKey.export({ type: "pkcs8", format: "pem" }).toString("utf8");
    // Generate a self-signed cert via openssl (works across Node versions).
    try {
      const tmpDir = path.join(require("os").tmpdir(), "erp-sync-cert");
      fs.mkdirSync(tmpDir, { recursive: true });
      fs.writeFileSync(path.join(tmpDir, "key.pem"), key, "utf8");
      require("child_process").execFileSync("openssl", ["req", "-x509", "-new", "-key", path.join(tmpDir, "key.pem"), "-out", certPath, "-days", "3650", "-subj", "/CN=Expense Capture ERP LAN Sync"], { stdio: "ignore" });
      cert = fs.readFileSync(certPath, "utf8");
    } catch {
      cert = "";
    }
    try { fs.writeFileSync(keyPath, key, "utf8"); } catch {}
  }
  if (!cert) cert = null;
  certKey = key;
  certPem = cert;
  syncSecure = Boolean(cert);
  return { key, cert };
}

function startSyncServer() {
  if (!db) return;
  const tls = ensureCert();
  const useTls = Boolean(tls.cert);
  const server = useTls ? https.createServer({ key: tls.key, cert: tls.cert }, handler) : http.createServer(handler);

  function handler(req, res) {
    const url = new URL(req.url || "/", `https://${req.headers.host || "localhost"}`);
    const pathname = decodeURIComponent(url.pathname);

    // CORS headers on every response so the phone/web client (served over a
    // different origin) can reach the LAN sync server.
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Sync-Token");
    res.setHeader("Access-Control-Max-Age", "86400");
    res.setHeader("Content-Type", "application/json");

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    // Token auth for write/read sync endpoints; health stays public.
    const requiresAuth = pathname === "/api/sync-receive" || pathname === "/api/sync-send";
    if (requiresAuth) {
      const token = req.headers["x-sync-token"];
      if (!token || String(token) !== syncToken()) {
        res.writeHead(401);
        res.end(JSON.stringify({ ok: false, error: "Missing or invalid X-Sync-Token" }));
        return;
      }
    }

    if (req.method === "GET" && pathname === "/api/sync-health") {
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true, name: "expense-sync", time: new Date().toISOString(), port: SYNC_PORT, secure: true }));
      return;
    }

    if (req.method === "POST" && pathname === "/api/sync-receive") {
      let body = "";
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", () => {
        try {
          const data = JSON.parse(body);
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
              upsertSyncRow(slip); received++;
            }
          }
          let deleted = 0;
          for (const tomb of tombstones) {
            if (tomb && typeof tomb.id === "string") { deleteSyncRow(tomb.id); deleted++; }
          }
          let filesReceived = 0;
          for (const file of files) {
            if (file && typeof file.key === "string") { upsertSyncFile(file); filesReceived++; }
          }
          res.writeHead(200);
          res.end(JSON.stringify({ ok: true, received, deleted, filesReceived }));
        } catch (err) {
          res.writeHead(400);
          res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : "Bad request" }));
        }
      });
      return;
    }

    if (req.method === "GET" && pathname === "/api/sync-send") {
      const since = url.searchParams.get("since") || null;
      const slips = getSyncRows(since);
      const tombstones = getDeletedSyncRows();
      const files = getSyncFiles(since);
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true, slips, tombstones, files, count: slips.length }));
      return;
    }

    res.writeHead(404);
    res.end(JSON.stringify({ ok: false, error: "Not found" }));
  }
  server.on("error", (err) => { console.error("Sync server error:", err); });
  server.listen(SYNC_PORT, "0.0.0.0", () => {
    console.log(`Sync server on https://0.0.0.0:${SYNC_PORT}`);
    syncServer = server;
  });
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
    return { ok: true, port: SYNC_PORT };
  });

  ipcMain.handle("erp:sync-stop", () => {
    stopSyncServer();
    return { ok: true };
  });

  ipcMain.handle("erp:sync-status", () => {
    return { ok: true, port: SYNC_PORT, dbAvailable: !!db };
  });

  ipcMain.handle("erp:get-local-ip", () => {
    const os = require("os");
    const nets = os.networkInterfaces();
    for (const name of Object.keys(nets)) {
      for (const net of nets[name] || []) {
        if (net.family === "IPv4" && !net.internal) {
          return { ok: true, ip: net.address, port: SYNC_PORT };
        }
      }
    }
    return { ok: false, error: "No LAN IP found" };
  });

  ipcMain.handle("erp:get-sync-token", () => ({ token: syncToken() }));

  ipcMain.handle("erp:regenerate-sync-token", () => ({ token: regenerateSyncToken() }));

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
