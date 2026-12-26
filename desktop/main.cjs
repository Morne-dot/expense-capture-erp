const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const fs = require("fs");
const http = require("http");
const path = require("path");
const chokidar = require("chokidar");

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
});
