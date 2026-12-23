import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Cloud,
  Inbox as InboxIcon,
  LogOut,
  Receipt,
  Settings as SettingsIcon,
  WifiOff,
} from "lucide-react";
import type { AppSettings, AppUser, ExpenseAccount, GoogleState, SlipRecord, SlipSource } from "./lib/types";
import { STANDARD_ACCOUNTS, findAccount } from "./lib/accounts";
import { sha256Hex, newId } from "./lib/hash";
import { ocrDocument, isSupportedFile } from "./lib/ocr";
import { parseSlip, supplierKey, todayIso } from "./lib/parse";
import { createStampedPdf, filedFileName } from "./lib/stamp";
import { deleteFile, getFile, putFile } from "./lib/idb";
import {
  isGoogleConfigured,
  isGoogleAuthError,
  refreshGoogleAccessToken,
  setGoogleAccessToken,
  setGoogleRefresher,
  signInWithGoogle,
  ensureDriveFolder,
  uploadPdfToDrive,
  ensureRegisterSheet,
  syncRegisterSheet,
  type GoogleToken,
  type SheetRow,
} from "./lib/google";
import { isNativeMobile } from "./lib/camera";
import { storageGet, storageRemove, storageSet } from "./lib/safeStorage";
import SignIn from "./components/SignIn";
import Inbox from "./components/Inbox";
import Register from "./components/Register";
import Settings from "./components/Settings";
import ReviewDialog from "./components/ReviewDialog";
import Toasts, { type Toast } from "./components/Toasts";

type Tab = "inbox" | "register" | "settings";

const LS = {
  slips: "erp.slips.v1",
  settings: "erp.settings.v1",
  user: "erp.user.v1",
  google: "erp.google.v1",
};

const DEFAULT_SETTINGS: AppSettings = {
  folderName: (import.meta.env.VITE_GOOGLE_FOLDER ?? "ExpenseERP").trim() || "ExpenseERP",
  currency: "ZAR",
  accounts: STANDARD_ACCOUNTS,
};

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = storageGet(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function base64ToFile(base64: string, fileName: string): File {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const type = /\.pdf$/i.test(fileName) ? "application/pdf" : /\.png$/i.test(fileName) ? "image/png" : "image/jpeg";
  return new File([bytes], fileName, { type });
}

function toSheetRow(s: SlipRecord, currency: string, accounts: ExpenseAccount[]): SheetRow {
  const account = accounts.find((a) => a.number === s.accountNumber);
  return {
    date: s.date,
    month: s.date.slice(0, 7),
    supplier: s.supplier,
    accountNumber: s.accountNumber,
    accountName: account?.name ?? s.accountName,
    amount: s.amountCents / 100,
    currency,
    source: s.source,
    pdfFile: s.filedFileName ?? "",
    driveFileId: s.driveFileId ?? "",
    fileHash: s.fileHash,
    processedOn: s.processedOn ?? "",
    postedAt: s.postedAt ?? "",
    postedBy: s.postedBy ?? "",
  };
}

export default function App() {
  const [user, setUser] = useState<AppUser | null>(() => loadJson<AppUser | null>(LS.user, null));
  const [settings, setSettings] = useState<AppSettings>(() => {
    const saved = loadJson<Partial<AppSettings> | null>(LS.settings, null);
    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      accounts: saved?.accounts?.length ? saved.accounts : STANDARD_ACCOUNTS,
    };
  });
  const [slips, setSlipsState] = useState<SlipRecord[]>(() =>
    loadJson<SlipRecord[]>(LS.slips, []).map((s) =>
      s.status === "processing" ? { ...s, status: "needs_review", error: s.error ?? "Processing was stopped. Review and confirm the details." } : s,
    ),
  );
  const [google, setGoogle] = useState<GoogleState>(() => loadJson<GoogleState>(LS.google, { connected: false }));
  const [tab, setTab] = useState<Tab>("inbox");
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [activeReviewId, setActiveReviewId] = useState<string | null>(null);
  const [correctingId, setCorrectingId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [busySignIn, setBusySignIn] = useState(false);

  const slipsRef = useRef(slips);
  const settingsRef = useRef(settings);
  const googleRef = useRef(google);
  const userRef = useRef(user);
  const dismissedRef = useRef<Set<string>>(new Set());
  const ocrChainRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    userRef.current = user;
    if (user) storageSet(LS.user, JSON.stringify(user));
  }, [user]);
  useEffect(() => {
    settingsRef.current = settings;
    storageSet(LS.settings, JSON.stringify(settings));
  }, [settings]);
  useEffect(() => {
    storageSet(LS.slips, JSON.stringify(slips));
  }, [slips]);

  const notify = useCallback((message: string, kind: Toast["kind"] = "info") => {
    const id = newId();
    setToasts((prev) => [...prev.slice(-3), { id, message, kind }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 5200);
  }, []);

  const setSlips = useCallback((updater: (prev: SlipRecord[]) => SlipRecord[]) => {
    // Keep the ref in step at once, so a sync started right after an update sees it.
    const next = updater(slipsRef.current);
    slipsRef.current = next;
    setSlipsState(next);
  }, []);

  const updateSlip = useCallback(
    (id: string, patch: Partial<SlipRecord>) => {
      setSlips((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
    },
    [setSlips],
  );

  const applyGoogle = useCallback((next: GoogleState) => {
    googleRef.current = next;
    setGoogle(next);
    storageSet(LS.google, JSON.stringify(next));
    setGoogleAccessToken(
      next.connected && next.accessToken ? { accessToken: next.accessToken, expiresAt: next.expiresAt ?? 0 } : null,
    );
  }, []);

  const refreshGoogleSession = useCallback(async (): Promise<GoogleToken | null> => {
    const g = googleRef.current;
    if (!g.connected) return null;
    const next = await refreshGoogleAccessToken(g.email);
    if (!next) return null;
    applyGoogle({ ...googleRef.current, accessToken: next.accessToken, expiresAt: next.expiresAt });
    return next;
  }, [applyGoogle]);

  useEffect(() => {
    setGoogleAccessToken(
      google.connected && google.accessToken ? { accessToken: google.accessToken, expiresAt: google.expiresAt ?? 0 } : null,
    );
    setGoogleRefresher(refreshGoogleSession);
    return () => setGoogleRefresher(null);
  }, [google, refreshGoogleSession]);

  const runSync = useCallback(
    async (pushAll: boolean): Promise<boolean> => {
      const g = googleRef.current;
      if (!g.connected) {
        notify("Connect Google first to sync with Drive and Sheets.", "error");
        return false;
      }
      if (!isGoogleConfigured()) {
        notify("Google sign-in is not configured. Set VITE_GOOGLE_CLIENT_ID and rebuild.", "error");
        return false;
      }
      try {
        const s = settingsRef.current;
        const folderId = await ensureDriveFolder(s.folderName, g.folderId ?? s.googleFolderId);
        const sheetId = await ensureRegisterSheet(g.sheetId ?? s.googleSheetId);
        const posted = slipsRef.current.filter((r) => r.status === "posted");
        let missingPdf = 0;
        for (const slip of posted) {
          if (!pushAll && slip.driveFileId) continue;
          const pdf = await getFile(`filed:${slip.id}`);
          if (!pdf) {
            missingPdf++;
            continue;
          }
          const fileName = slip.filedFileName ?? `${slip.date}_${slip.fileHash.slice(0, 8)}.pdf`;
          const driveId = await uploadPdfToDrive(folderId, fileName, pdf, pushAll ? slip.driveFileId : undefined);
          // Save each upload at once, so a later failure cannot cause a second copy on the next sync.
          updateSlip(slip.id, { driveFileId: driveId });
        }
        const rows = slipsRef.current
          .filter((r) => r.status === "posted")
          .map((slip) => toSheetRow(slip, s.currency, s.accounts));
        await syncRegisterSheet(sheetId, rows);
        setSlips((prev) => prev.map((r) => (r.status === "posted" ? { ...r, sheetSynced: true } : r)));
        applyGoogle({ ...googleRef.current, folderId, sheetId });
        setSettings((prev) => ({ ...prev, googleFolderId: folderId, googleSheetId: sheetId }));
        if (missingPdf) {
          notify(`${missingPdf} posted line${missingPdf === 1 ? " has" : "s have"} no local PDF copy to upload.`, "warning");
        }
        return true;
      } catch (err) {
        if (isGoogleAuthError(err)) {
          applyGoogle({ ...googleRef.current, connected: false, accessToken: undefined });
          notify("Google session expired. Connect Google again in Settings.", "error");
          return false;
        }
        notify(err instanceof Error ? err.message : "Google sync failed.", "error");
        return false;
      }
    },
    [applyGoogle, notify, setSlips, updateSlip],
  );

  // Sync chain: one sync at a time, triggered manually or when files appear in watch folder.
  const syncChainRef = useRef<Promise<boolean>>(Promise.resolve(true));
  const syncGoogle = useCallback(
    (pushAll = false): Promise<boolean> => {
      const next = syncChainRef.current.then(
        () => runSync(pushAll),
        () => runSync(pushAll),
      );
      syncChainRef.current = next.catch(() => false);
      return next;
    },
    [runSync],
  );

  // Sync queue: files waiting to be synced to Google Drive/Sheet.
  // On phone these are stored locally; on desktop they come from the watch folder.
  const syncQueueRef = useRef<Map<string, SlipRecord>>(new Map()  );

  // Run sync for queued slips: pushes them to Google Drive and updates the sheet.
  const runSyncFromQueue = useCallback(
    async (pushAll: boolean, ids: string[]): Promise<boolean> => {
      if (!googleRef.current.connected) {
        notify("Google not connected. Connect Google first.", "error");
        return false;
      }
      try {
        // Collect PDFs and slip data for syncing.
        const slipsToSync: SlipRecord[] = [];
        for (const id of ids) {
          const slip = slipsRef.current.find((s) => s.id === id);
          if (slip && slip.status === "posted") {
            slipsToSync.push(slip);
          }
        }
        if (!slipsToSync.length) return true;
        // Sync the register sheet with all posted slips (or just the queued ones if pushAll is false).
        const slipsForSheet = pushAll ? slips.filter((s) => s.status === "posted") : slipsToSync;
        await syncRegisterSheet(google.sheetId ?? "", slipsForSheet.map((s) => {
          return {
            date: s.date,
            month: s.date.slice(0, 7),
            supplier: s.supplier,
            accountNumber: s.accountNumber,
            accountName: s.accountName,
            amount: s.amountCents / 100,
            currency: settings.currency,
            source: s.source ?? "local",
            pdfFile: s.filedFileName ?? "",
            driveFileId: s.driveFileId ?? "",
            fileHash: s.fileHash,
            processedOn: s.processedOn ?? todayIso(),
            postedAt: s.postedAt ?? todayIso(),
            postedBy: s.postedBy ?? "local",
          };
        }));
        // Upload PDFs to Drive if they have a folder ID.
        if (google.folderId) {
          for (const slip of slipsToSync) {
            const original = await getFile(`filed:${slip.id}`);
            if (original && slip.driveFileId) {
              await uploadPdfToDrive(google.folderId, slip.filedFileName ?? `${slip.id}.pdf`, original, slip.driveFileId);
            }
          }
        }
        // Clear the sync queue after successful sync.
        for (const id of ids) {
          syncQueueRef.current.delete(id);
        }
        notify("Synced slips to Google Drive and Sheet.", "success");
        return true;
      } catch (err) {
        const detail = err instanceof Error ? err.message : "Sync failed";
        notify(`Sync error: ${detail}`, "error");
        return false;
      }
    },
    [google, syncRegisterSheet, uploadPdfToDrive, notify],
  );

  // Sync queue: moves slips from local storage to Google Drive/Sheet.
  // On phone: syncs queued slips. On desktop: syncs from watch folder.
  const syncGoogleFromQueue = useCallback(
    (pushAll = false): Promise<boolean> => {
      // Get slips from sync queue that are posted and have driveFileId or need creating.
      const queuedIds = Array.from(syncQueueRef.current.keys()).filter(
        (id) => {
          const slip = slipsRef.current.find((s) => s.id === id);
          return slip && slip.status === "posted" && slip.driveFileId;
        },
      );
      if (!queuedIds.length) return Promise.resolve(true);
      const next = syncChainRef.current.then(() => runSyncFromQueue(pushAll, queuedIds));
      syncChainRef.current = next.catch(() => false);
      return next;
    },
    [runSyncFromQueue],
  );

  const runOcr = useCallback(

    async (id: string, file: File) => {
      try {
        const text = await ocrDocument(file, file.name, (p) => setProgress((prev) => ({ ...prev, [id]: p })));
        const parsed = parseSlip(text);
        const existing = slipsRef.current.find(
          (s) => s.status === "posted" && s.supplierKey === parsed.supplierKey,
        );
        const supplier = existing && parsed.supplierKey !== supplierKey("Unknown supplier") ? existing.supplier : parsed.supplier;
        updateSlip(id, {
          status: "needs_review",
          supplier,
          supplierKey: supplierKey(supplier),
          date: parsed.date,
          amountCents: parsed.amountCents,
          ocrText: text.slice(0, 8000),
          error: parsed.amountCents === 0 ? "Total not found in the text. Check the amount." : undefined,
        });
      } catch (err) {
        updateSlip(id, {
          status: "needs_review",
          supplier: "Unknown supplier",
          supplierKey: "unknown supplier",
          date: todayIso(),
          amountCents: 0,
          error: err instanceof Error ? `OCR failed: ${err.message}` : "OCR failed. Check the image and enter the details.",
        });
      } finally {
        setProgress((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
      }
    },
    [updateSlip],
  );

  const processFiles = useCallback(
    async (files: File[], source: SlipSource, sourcePath: string | null = null) => {
      const accepted = files.filter((f) => isSupportedFile(f));
      if (!accepted.length) {
        notify("No supported files. Drop images or PDFs.", "error");
        return;
      }
      let queued = 0;
      let duplicates = 0;
      for (const file of accepted) {
        const hash = await sha256Hex(file);
        const dup = slipsRef.current.find((s) => s.fileHash === hash);
        if (dup) {
          duplicates++;
          notify(
            `Duplicate skipped: ${file.name} is the same file as a slip captured on ${dup.uploadedAt.slice(0, 10)}.`,
            "warning",
          );
          continue;
        }
        const id = newId();
        const now = new Date().toISOString();
        const email = userRef.current?.email ?? "local";
        const record: SlipRecord = {
          id,
          fileName: file.name,
          contentType: file.type || (isSupportedFile(file) ? "application/octet-stream" : "image/jpeg"),
          fileHash: hash,
          supplier: "",
          supplierKey: "",
          date: todayIso(),
          amountCents: 0,
          accountNumber: "",
          accountName: "",
          status: "processing",
          uploadedBy: email,
          uploadedAt: now,
          source,
          watchSourcePath: sourcePath,
        };
        try {
          await putFile(`original:${id}`, file);
        } catch {
          notify(`Could not store ${file.name} locally.`, "error");
          continue;
        }
        // Add to sync queue for later Google sync (phone) or immediate processing (desktop).
        syncQueueRef.current.set(id, record);
        setSlips((prev) => [record, ...prev]);
        setProgress((prev) => ({ ...prev, [id]: 0 }));
        queued++;
        ocrChainRef.current = ocrChainRef.current.then(() => runOcr(id, file)).catch(() => undefined);
      }
      if (queued) {
        notify(`${queued} file${queued === 1 ? "" : "s"} added to the OCR queue.`);
        setTab("inbox");
      }
      if (duplicates && !queued) {
        setTab("inbox");
      }
    },
    [notify, runOcr, setSlips],
  );

  // Auto-open the review popup for the next slip that needs attention.
  const firstPending = useMemo(
    () => slips.find((s) => s.status === "needs_review" && !dismissedRef.current.has(s.id)),
    [slips],
  );
  useEffect(() => {
    if (!activeReviewId && !correctingId && firstPending) setActiveReviewId(firstPending.id);
  }, [activeReviewId, correctingId, firstPending]);

  // Listen to the Windows desktop bridge: watched folder files and "open with".
  useEffect(() => {
    const bridge = window.erpDesktop;
    if (!bridge) return;
    const offWatch = bridge.onWatchedFile((payload) => {
      const file = base64ToFile(payload.base64, payload.fileName);
      void processFiles([file], "desktop", payload.sourcePath);
    });
    const offOpen = bridge.onOpenFile((payload) => {
      const file = base64ToFile(payload.base64, payload.fileName);
      void processFiles([file], "desktop", null);
    });
    void bridge
      .watchStart()
      .then((cfg) => {
        if (cfg.watchDir || cfg.archiveDir) {
          setSettings((prev) => ({ ...prev, watchDir: cfg.watchDir || prev.watchDir, archiveDir: cfg.archiveDir || prev.archiveDir }));
        }
      })
      .catch(() => undefined);
    return () => {
      offWatch();
      offOpen();
    };
  }, [processFiles]);

  const activeReview = activeReviewId ? slips.find((s) => s.id === activeReviewId) ?? null : null;
  const correcting = correctingId ? slips.find((s) => s.id === correctingId) ?? null : null;

  const handlePost = useCallback(
    async (id: string, values: { supplier: string; date: string; amountCents: number; accountNumber: string }) => {
      const slip = slipsRef.current.find((s) => s.id === id);
      if (!slip) return;
      const account = findAccount(settingsRef.current.accounts, values.accountNumber);
      if (!account) {
        notify("Select an expense account.", "error");
        return;
      }
      const supplier = values.supplier.trim() || "Unknown supplier";
      const processedOn = todayIso();
      const fileName = filedFileName({ date: values.date, supplier, reference: id });
      try {
        const original = (await getFile(`original:${id}`)) ?? (await getFile(`filed:${id}`));
        if (!original) throw new Error("Original scan is missing. Remove this slip and scan it again.");
        const stamped = await createStampedPdf(original, slip.contentType, {
          supplier,
          date: values.date,
          amountCents: values.amountCents,
          accountNumber: account.number,
          currency: settingsRef.current.currency,
          reference: id,
          processedOn,
        });
        await putFile(`filed:${id}`, stamped);
        updateSlip(id, {
          status: "posted",
          supplier,
          supplierKey: supplierKey(supplier),
          date: values.date,
          amountCents: values.amountCents,
          accountNumber: account.number,
          accountName: account.name,
          processedOn,
          postedAt: new Date().toISOString(),
          postedBy: userRef.current?.email ?? "local",
          filedFileName: fileName,
          error: undefined,
        });
        setActiveReviewId(null);
        notify("Slip stamped and posted to the register.", "success");

        // Desktop: write the stamped PDF to the archive folder and clear the watched original.
        const bridge = window.erpDesktop;
        if (bridge) {
          try {
            const bytes = await stamped.arrayBuffer();
            const res = await bridge.saveFiled(fileName, bytes);
            if (!res.ok) throw new Error(res.error ?? "Could not save the PDF to the archive folder.");
            await bridge.ackProcessed(slip.watchSourcePath ?? null);
          } catch (err) {
            notify(err instanceof Error ? err.message : "Could not file the PDF on this PC.", "error");
          }
        }
        // Add to sync queue instead of immediate Google sync.
        syncQueueRef.current.set(id, slip);
      } catch (err) {
        const detail = err instanceof Error ? err.message : typeof err === "object" && err && "message" in err ? String((err as { message: unknown }).message) : String(err);
        notify(`Could not post this slip. ${detail}`, "error");
      }
    },
    [notify, updateSlip],
  );

  const handleCorrect = useCallback(
    (id: string, values: { supplier: string; date: string; amountCents: number; accountNumber: string }) => {
      const account = findAccount(settingsRef.current.accounts, values.accountNumber);
      if (!account) {
        notify("Select an expense account.", "error");
        return;
      }
      const supplier = values.supplier.trim() || "Unknown supplier";
      updateSlip(id, {
        supplier,
        supplierKey: supplierKey(supplier),
        date: values.date,
        amountCents: values.amountCents,
        accountNumber: account.number,
        accountName: account.name,
      });
      setCorrectingId(null);
      notify("Line corrected.", "success");
      if (googleRef.current.connected) void syncGoogle(false);
    },
    [notify, syncGoogle, updateSlip],
  );

  const handleDiscard = useCallback(
    async (id: string) => {
      const slip = slipsRef.current.find((s) => s.id === id);
      await deleteFile(`original:${id}`).catch(() => undefined);
      await deleteFile(`filed:${id}`).catch(() => undefined);
      setSlips((prev) => prev.filter((s) => s.id !== id));
      if (activeReviewId === id) setActiveReviewId(null);
      if (correctingId === id) setCorrectingId(null);
      if (slip?.watchSourcePath && window.erpDesktop) {
        // Leave the original in the watch folder so the user can decide what to do with it.
      }
      notify("Slip removed.", "info");
    },
    [activeReviewId, correctingId, notify, setSlips],
  );

  const handleGoogleSignIn = useCallback(async () => {
    setBusySignIn(true);
    try {
      if (!isGoogleConfigured()) {
        notify("Google sign-in is not configured. Set VITE_GOOGLE_CLIENT_ID and rebuild.", "error");
        return;
      }
      const profile = await signInWithGoogle();
      const nextUser: AppUser = { email: profile.email, name: profile.name, picture: profile.picture, mode: "google" };
      userRef.current = nextUser;
      storageSet(LS.user, JSON.stringify(nextUser));
      setUser(nextUser);
      applyGoogle({
        connected: true,
        accessToken: profile.accessToken,
        expiresAt: profile.expiresAt,
        email: profile.email,
        name: profile.name,
        picture: profile.picture,
      });
      notify(`Connected as ${profile.email}.`, "success");
      const ok = await syncGoogle(false);
      if (ok) notify("Google Drive and Google Sheet are ready.", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Google sign-in failed.", "error");
    } finally {
      setBusySignIn(false);
    }
  }, [applyGoogle, notify, syncGoogle]);

  const handleSignOut = useCallback(() => {
    storageRemove(LS.user);
    setUser(null);
    applyGoogle({ connected: false });
    setActiveReviewId(null);
    setCorrectingId(null);
  }, [applyGoogle]);

  const handleResetData = useCallback(async () => {
    const all = slipsRef.current;
    for (const s of all) {
      await deleteFile(`original:${s.id}`).catch(() => undefined);
      await deleteFile(`filed:${s.id}`).catch(() => undefined);
    }
    setSlips(() => []);
    notify("Local slips removed.", "info");
  }, [notify, setSlips]);

  const activeTab = tab;

  if (!user) {
    return (
      <>
        <SignIn
          busy={busySignIn}
          googleConfigured={isGoogleConfigured()}
          onGoogle={handleGoogleSignIn}
          onLocal={(email, name) => {
            setUser({ email, name, mode: "local" });
            notify("Signed in in local mode. Data stays on this device.", "info");
          }}
          onError={(m) => notify(m, "error")}
        />
        <Toasts toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
      </>
    );
  }

  const navItems: { id: Tab; label: string; icon: typeof InboxIcon; badge?: number }[] = [
    { id: "inbox", label: "Capture Inbox", icon: InboxIcon, badge: slips.filter((s) => s.status === "needs_review" || s.status === "processing").length },
    { id: "register", label: "Expense Register", icon: BookOpen },
    { id: "settings", label: "Settings", icon: SettingsIcon },
  ];

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark"><Receipt size={22} /></span>
          <div>
            <strong>Expense Capture</strong>
            <small>ERP · slips to ledger</small>
          </div>
        </div>
        <nav className="nav">
          {navItems.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${activeTab === item.id ? "active" : ""}`}
              onClick={() => setTab(item.id)}
            >
              <item.icon size={18} />
              <span>{item.label}</span>
              {item.badge ? <em>{item.badge}</em> : null}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="cloud-pill">
            {google.connected && (google.expiresAt ?? 0) > Date.now() ? (
              <><Cloud size={14} /> Google synced</>
            ) : google.connected ? (
              <><WifiOff size={14} /> Google session expired</>
            ) : (
              <><WifiOff size={14} /> Local only</>
            )}
          </div>
          <div className="user-card">
            {user.picture ? <img src={user.picture} alt="" referrerPolicy="no-referrer" /> : <span className="avatar">{(user.name || user.email).slice(0, 1).toUpperCase()}</span>}
            <div>
              <strong>{user.name}</strong>
              <small>{user.email}</small>
            </div>
            <button className="icon-btn" title="Sign out" onClick={handleSignOut}><LogOut size={16} /></button>
          </div>
        </div>
      </aside>

      <main className="main">
        <div className="mobile-top">
          <div className="brand">
            <span className="brand-mark"><Receipt size={20} /></span>
            <strong>Expense Capture ERP</strong>
          </div>
          <button className="icon-btn" title="Sign out" onClick={handleSignOut}><LogOut size={18} /></button>
        </div>
        <nav className="mobile-nav" aria-label="Sections">
          {navItems.map((item) => (
            <button
              key={item.id}
              className={`mobile-nav-item ${activeTab === item.id ? "active" : ""}`}
              onClick={() => setTab(item.id)}
            >
              <item.icon size={16} />
              <span>{item.label}</span>
              {item.badge ? <em>{item.badge}</em> : null}
            </button>
          ))}
        </nav>

        {activeTab === "inbox" && (
          <Inbox
            slips={slips}
            progress={progress}
            settings={settings}
            user={user}
            desktop={Boolean(window.erpDesktop)}
            nativeMobile={isNativeMobile()}
            onFiles={(files) => processFiles(files, window.erpDesktop ? "desktop" : isNativeMobile() ? "android" : "web")}
            onCameraFiles={(files) => processFiles(files, isNativeMobile() ? "android" : "web")}
            onReview={(id) => setActiveReviewId(id)}
            onDiscard={handleDiscard}
            onNotify={notify}
          />
        )}

        {activeTab === "register" && (
          <Register
            slips={slips.filter((s) => s.status === "posted")}
            settings={settings}
            onCorrect={(id) => setCorrectingId(id)}
            onSync={() => void syncGoogleFromQueue(false)}
            googleConnected={google.connected}
            sheetId={google.sheetId ?? settings.googleSheetId}
            onNotify={notify}
          />
        )}

        {activeTab === "settings" && (
          <Settings
            user={user}
            google={google}
            settings={settings}
            slips={slips}
            googleConfigured={isGoogleConfigured()}
            busySignIn={busySignIn}
            onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
            onGoogleSignIn={handleGoogleSignIn}
            onGoogleDisconnect={() => {
              applyGoogle({ ...googleRef.current, connected: false, accessToken: undefined });
              notify("Google disconnected. Local data is unchanged.", "info");
            }}
            onSyncNow={() => void syncGoogleFromQueue(false)}
            onPushAll={() => void syncGoogleFromQueue(true)}
            onResetData={handleResetData}
            onNotify={notify}
          />
        )}
      </main>

      {activeReview && (
        <ReviewDialog
          key={`review-${activeReview.id}`}
          mode="review"
          record={activeReview}
          postedSlips={slips.filter((s) => s.status === "posted")}
          accounts={settings.accounts}
          currency={settings.currency}
          onSubmit={(values) => void handlePost(activeReview.id, values)}
          onLater={() => {
            dismissedRef.current.add(activeReview.id);
            setActiveReviewId(null);
          }}
          onDiscard={() => void handleDiscard(activeReview.id)}
        />
      )}

      {correcting && (
        <ReviewDialog
          key={`correct-${correcting.id}`}
          mode="correct"
          record={correcting}
          postedSlips={slips.filter((s) => s.status === "posted")}
          accounts={settings.accounts}
          currency={settings.currency}
          onSubmit={(values) => handleCorrect(correcting.id, values)}
          onLater={() => setCorrectingId(null)}
        />
      )}

      <Toasts toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
    </div>
  );
}
