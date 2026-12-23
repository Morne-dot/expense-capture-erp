import { useState } from "react";
import {
  Cloud,
  CloudOff,
  FolderOpen,
  HardDrive,
  KeyRound,
  LoaderCircle,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
} from "lucide-react";
import type { AppSettings, AppUser, ExpenseAccount, GoogleState, SlipRecord } from "../lib/types";
import { driveFileLink } from "../lib/google";

interface Props {
  user: AppUser;
  google: GoogleState;
  settings: AppSettings;
  slips: SlipRecord[];
  googleConfigured: boolean;
  busySignIn: boolean;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onGoogleSignIn: () => void;
  onGoogleDisconnect: () => void;
  onSyncNow: () => void;
  onPushAll: () => void;
  onResetData: () => void | Promise<void>;
  onNotify: (message: string, kind?: "info" | "success" | "error" | "warning") => void;
}

const CURRENCIES = ["ZAR", "USD", "EUR", "GBP", "KES", "NGN", "GHS", "AUD", "CAD", "INR"];

export default function Settings({
  user,
  google,
  settings,
  slips,
  googleConfigured,
  busySignIn,
  onUpdateSettings,
  onGoogleSignIn,
  onGoogleDisconnect,
  onSyncNow,
  onPushAll,
  onResetData,
  onNotify,
}: Props) {
  const [newNumber, setNewNumber] = useState("");
  const [newName, setNewName] = useState("");
  const [folderBusy, setFolderBusy] = useState<string | null>(null);
  const hasSession = google.connected;
  const connected = hasSession && (google.expiresAt ?? 0) > Date.now();
  const bridge = window.erpDesktop;
  const posted = slips.filter((s) => s.status === "posted");
  const filedCount = posted.filter((s) => s.filedFileName).length;

  function addAccount(e: React.FormEvent) {
    e.preventDefault();
    const number = newNumber.trim();
    const name = newName.trim();
    if (!/^[0-9A-Za-z.-]{2,12}$/.test(number)) {
      onNotify("Enter an account number (2 to 12 characters, digits or letters).", "error");
      return;
    }
    if (!name) {
      onNotify("Enter an account name.", "error");
      return;
    }
    if (settings.accounts.some((a) => a.number === number)) {
      onNotify(`Account ${number} already exists.`, "error");
      return;
    }
    const account: ExpenseAccount = { id: `acc-${number}`, number, name, active: true };
    onUpdateSettings({ accounts: [...settings.accounts, account] });
    setNewNumber("");
    setNewName("");
    onNotify(`Account ${number} added.`, "success");
  }

  function toggleAccount(number: string) {
    onUpdateSettings({
      accounts: settings.accounts.map((a) => (a.number === number ? { ...a, active: !a.active } : a)),
    });
  }

  function removeAccount(number: string) {
    if (slips.some((s) => s.accountNumber === number)) {
      onNotify("This account is used by a posted line. Deactivate it instead of removing it.", "warning");
      return;
    }
    onUpdateSettings({ accounts: settings.accounts.filter((a) => a.number !== number) });
  }

  async function chooseFolder(kind: "watch" | "archive") {
    if (!bridge) return;
    setFolderBusy(kind);
    try {
      const dir = await bridge.chooseFolder(kind);
      if (!dir) return;
      const cfg = kind === "watch" ? await bridge.setWatchDir(dir) : await bridge.setArchiveDir(dir);
      onUpdateSettings({ watchDir: cfg.watchDir, archiveDir: cfg.archiveDir });
      await bridge.watchStart();
      onNotify(kind === "watch" ? "Watch folder updated." : "PDF archive folder updated.", "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not change the folder.", "error");
    } finally {
      setFolderBusy(null);
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Setup</p>
          <h1>Settings</h1>
          <p className="muted">Connect Google, choose savings folders, and manage the expense account list used in the review popup.</p>
        </div>
      </header>

      <section className="card settings-card">
        <div className="card-head">
          <div className="card-title-with-icon">
            <span className="stat-icon teal"><Cloud size={18} /></span>
            <div>
              <h2>Google account, Drive and Sheets</h2>
              <p className="muted">Gmail sign-in connects Google Sheets and Google Drive. The shared folder holds stamped PDFs and the register sheet.</p>
            </div>
          </div>
          {connected ? (
            <span className="status-pill ok"><Cloud size={14} /> Connected</span>
          ) : hasSession ? (
            <span className="status-pill off"><CloudOff size={14} /> Session expired</span>
          ) : (
            <span className="status-pill off"><CloudOff size={14} /> Not connected</span>
          )}
        </div>

        {hasSession ? (
          <>
            <div className="kv-grid">
              <div><span>Account</span><strong>{google.email ?? user.email}</strong></div>
              <div><span>Drive folder</span><strong>{settings.folderName}</strong></div>
              <div>
                <span>Google Sheet</span>
                <strong>
                  {(google.sheetId ?? settings.googleSheetId) ? (
                    <a href={`https://docs.google.com/spreadsheets/d/${google.sheetId ?? settings.googleSheetId}`} target="_blank" rel="noopener noreferrer">
                      Open Expense Capture Register
                    </a>
                  ) : "Created on first sync"}
                </strong>
              </div>
              <div><span>Token valid until</span><strong>{new Date(google.expiresAt ?? 0).toLocaleTimeString()}</strong></div>
            </div>
            {!connected && (
              <div className="banner banner-info">
                <KeyRound size={17} />
                <span>Your Google session expired. Sync tries a silent reconnect first. If Google asks for a sign-in, reconnect below.</span>
              </div>
            )}
            <div className="button-row">
              <button className="btn btn-primary" onClick={onSyncNow}><RefreshCw size={16} /> Sync unposted files</button>
              <button className="btn btn-ghost" onClick={onPushAll}><RefreshCw size={16} /> Re-upload all PDFs and sheet</button>
              {!connected && (
                <button className="btn btn-google" onClick={onGoogleSignIn} disabled={busySignIn || !googleConfigured}>
                  {busySignIn ? <LoaderCircle size={17} className="spin" /> : <Cloud size={17} />}
                  Reconnect Google
                </button>
              )}
              <button className="btn btn-danger-ghost" onClick={onGoogleDisconnect}>Disconnect</button>
            </div>
          </>
        ) : (
          <>
            <div className="banner banner-info">
              <KeyRound size={17} />
              <span>
                {googleConfigured
                  ? "Sign in with your Gmail account to give the app access to its own folder in Drive and a register spreadsheet."
                  : "Google sign-in is not configured in this build. Set VITE_GOOGLE_CLIENT_ID to your Google OAuth web client ID, then rebuild. Local mode works without it."}
              </span>
            </div>
            <div className="button-row">
              <button className="btn btn-google" onClick={onGoogleSignIn} disabled={busySignIn || !googleConfigured}>
                {busySignIn ? <LoaderCircle size={17} className="spin" /> : <Cloud size={17} />}
                Connect with Google
              </button>
              {google.expiresAt && (google.expiresAt ?? 0) <= Date.now() && (
                <span className="hint">Your Google session expired. Connect again.</span>
              )}
            </div>
          </>
        )}

        <div className="field-grid two">
          <label className="field">
            <span>Drive folder name</span>
            <input
              value={settings.folderName}
              onChange={(e) => onUpdateSettings({ folderName: e.target.value })}
              onBlur={(e) => {
                if (!e.target.value.trim()) onUpdateSettings({ folderName: "ExpenseERP" });
              }}
            />
          </label>
          <label className="field">
            <span>Currency</span>
            <select value={settings.currency} onChange={(e) => onUpdateSettings({ currency: e.target.value })}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        </div>
        <p className="hint">
          In Google Drive the app uses the folder <code>{settings.folderName || "ExpenseERP"}</code> for stamped PDFs and one spreadsheet called "Expense Capture Register". Both Windows and Android use the same Google account and folder.
        </p>
      </section>

      <section className="card settings-card">
        <div className="card-head">
          <div className="card-title-with-icon">
            <span className="stat-icon amber"><HardDrive size={18} /></span>
            <div>
              <h2>Storage on this PC</h2>
              <p className="muted">Choose where the Windows app watches for new scans and where it files the stamped PDFs.</p>
            </div>
          </div>
          <span className={`status-pill ${bridge ? "ok" : "off"}`}>{bridge ? "Windows app" : "Web / phone"}</span>
        </div>

        {bridge ? (
          <>
            <div className="folder-row">
              <div>
                <span>Watch folder (new scans)</span>
                <strong>{settings.watchDir || "No folder selected"}</strong>
              </div>
              <button className="btn btn-ghost btn-sm" onClick={() => void chooseFolder("watch")} disabled={folderBusy !== null}>
                {folderBusy === "watch" ? <LoaderCircle size={15} className="spin" /> : <FolderOpen size={15} />} Choose folder
              </button>
            </div>
            <div className="folder-row">
              <div>
                <span>PDF archive folder</span>
                <strong>{settings.archiveDir || "No folder selected"}</strong>
              </div>
              <button className="btn btn-ghost btn-sm" onClick={() => void chooseFolder("archive")} disabled={folderBusy !== null}>
                {folderBusy === "archive" ? <LoaderCircle size={15} className="spin" /> : <FolderOpen size={15} />} Choose folder
              </button>
            </div>
            <p className="hint">
              When you scan a receipt into the watch folder, the app reads it, shows the review popup, then writes the stamped PDF to the archive folder and removes the original from the watch folder.
            </p>
          </>
        ) : (
          <p className="hint">
            Folder watching and local PDF filing are available in the Windows desktop app. In the browser and the Android app, stamped PDFs are stored in the app and synced to Google Drive when connected.
          </p>
        )}

        <div className="banner banner-info">
          <Smartphone size={17} />
          <span>
            {bridge
              ? "Phone camera capture is in the Android app. Both apps use the same Google Sheet and Drive folder."
              : "On Android, the app opens the phone camera to scan slips. Files are kept in the same Google Sheet and Drive folder."}
          </span>
        </div>
      </section>

      <section className="card settings-card">
        <div className="card-head">
          <div>
            <h2>Expense accounts</h2>
            <p className="muted">These accounts appear in the review popup drop-down. Each line is assigned to one account number.</p>
          </div>
          <span className="count-pill">{settings.accounts.filter((a) => a.active).length} active</span>
        </div>

        <form className="add-account" onSubmit={addAccount}>
          <label className="field">
            <span>Account number</span>
            <input value={newNumber} onChange={(e) => setNewNumber(e.target.value)} placeholder="e.g. 6250" inputMode="numeric" />
          </label>
          <label className="field grow">
            <span>Account name</span>
            <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Travel - Parking" />
          </label>
          <button className="btn btn-primary" type="submit"><Plus size={16} /> Add account</button>
        </form>

        <div className="account-list">
          {settings.accounts.map((a) => (
            <div key={a.id} className={`account-row ${a.active ? "" : "inactive"}`}>
              <span className="acct-num">{a.number}</span>
              <span className="acct-name">{a.name}</span>
              <span className={`status-pill ${a.active ? "ok" : "off"}`}>{a.active ? "Active" : "Hidden"}</span>
              <button className="btn btn-ghost btn-sm" onClick={() => toggleAccount(a.number)}>{a.active ? "Hide" : "Enable"}</button>
              <button className="icon-btn danger" title="Remove account" onClick={() => removeAccount(a.number)}><Trash2 size={15} /></button>
            </div>
          ))}
        </div>
      </section>

      <section className="card settings-card">
        <div className="card-head">
          <div className="card-title-with-icon">
            <span className="stat-icon green"><ShieldCheck size={18} /></span>
            <div>
              <h2>Duplicate protection</h2>
              <p className="muted">Two checks run on every slip, so the same receipt is not captured twice.</p>
            </div>
          </div>
        </div>
        <ul className="rule-list">
          <li><strong>File fingerprint.</strong> Every file gets a SHA-256 hash. A file with the same hash is rejected at upload, even if the name changed.</li>
          <li><strong>Line match.</strong> If a posted line already has the same supplier, date and amount, the review popup shows a warning and asks you to confirm before posting.</li>
          <li><strong>Stamped copy.</strong> Each posted line keeps a PDF copy with a PROCESSED stamp, date, amount and account number.</li>
        </ul>
        <div className="button-row between">
          <span className="hint">{slips.length} slip{slips.length === 1 ? "" : "s"} stored on this device · {filedCount} filed PDF{filedCount === 1 ? "" : "s"}{google.sheetId && filedCount > 0 ? " · " : ""}{filedCount > 0 && google.folderId ? <a href={driveFileLink(google.folderId)} target="_blank" rel="noopener noreferrer">open Drive folder</a> : null}</span>
          <button
            className="btn btn-danger-ghost btn-sm"
            onClick={() => {
              if (window.confirm("Remove all slips and PDF copies stored on this device? Google Drive and Google Sheets are not changed.")) {
                void onResetData();
              }
            }}
          >
            <Trash2 size={15} /> Clear local slips
          </button>
        </div>
      </section>
    </div>
  );
}
