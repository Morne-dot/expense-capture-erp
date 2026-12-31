/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Cloud,
  FolderOpen,
  HardDrive,
  LoaderCircle,
  Plus,
  ShieldCheck,
  Smartphone,
  Trash2,
} from "lucide-react";
import type { AppSettings, CloudConfig, ExpenseAccount, SlipRecord, AnalysisFieldNames } from "../lib/types";
import { cloudLogin, cloudRegister } from "../lib/cloud";
import { APP_VERSION } from "../lib/version";
import * as QRCode from "qrcode";

interface Props {
  settings: AppSettings;
  slips: SlipRecord[];
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onResetData: () => void | Promise<void>;
  onNotify: (message: string, kind?: "info" | "success" | "error" | "warning") => void;
  onCloudChange: (cloud: CloudConfig | undefined) => void;
  onCloudSyncNow: () => void;
  cloudStatus: { lastSyncAt: string | null; error: string | null };
  onLanSyncNow: (config?: { host: string; port: number; secure?: boolean; token?: string }, announce?: boolean) => void;
  lanStatus: { lastSyncAt: string | null; error: string | null };
}

const CURRENCIES = ["ZAR", "USD", "EUR", "GBP", "KES", "NGN", "GHS", "AUD", "CAD", "INR"];

export default function Settings({
  settings,
  slips,
  onUpdateSettings,
  onResetData,
  onNotify,
  onCloudChange,
  onCloudSyncNow,
  cloudStatus,
  onLanSyncNow,
  lanStatus,
}: Props) {
  const [newNumber, setNewNumber] = useState("");
  const [newName, setNewName] = useState("");
  const [analysisNames, setAnalysisNames] = useState<AnalysisFieldNames>(
    settings.analysisFieldNames ?? { field1: "Analysis 1", field2: "Analysis 2", field3: "Analysis 3", field4: "Analysis 4" },
  );
  const [contraPetty, setContraPetty] = useState(settings.contraAccounts?.pettyCash ?? "Petty Cash");
  const [contraCard, setContraCard] = useState(settings.contraAccounts?.creditCard ?? "Credit Card");
  const [contraEft, setContraEft] = useState(settings.contraAccounts?.eft ?? "EFT / Cheque Account");
  const [folderBusy, setFolderBusy] = useState<string | null>(null);
  const [localIp, setLocalIp] = useState<{ ip: string; port: number; url: string; token: string; fingerprint: string; secure: boolean; certError?: string } | null>(null);
  const [lanHost, setLanHost] = useState(settings.lanSync?.host ?? "");
  const [lanPort, setLanPort] = useState(String(settings.lanSync?.port ?? 47824));
  const [lanSecure, setLanSecure] = useState(settings.lanSync?.secure !== false);
  const [lanToken, setLanToken] = useState(settings.lanSync?.token ?? "");
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [cloudUrl, setCloudUrl] = useState(settings.cloud?.url || "");
  const [cloudEmail, setCloudEmail] = useState(settings.cloud?.email || "");
  const [cloudName, setCloudName] = useState(settings.cloud?.name || "");
  const [cloudPassword, setCloudPassword] = useState("");
  const [cloudBusy, setCloudBusy] = useState<string | null>(null);
  const cloudConnected = Boolean(settings.cloud?.url && settings.cloud?.token);
  const bridge = window.erpDesktop;

  useEffect(() => {
    if (!bridge?.getLocalIp) return;
    void bridge.getLocalIp().then((res) => {
      if (res?.ok && res.ip) {
        setLocalIp({
          ip: res.ip,
          port: res.port ?? 47824,
          url: res.url ?? `${res.secure === false ? "http" : "https"}://${res.ip}:${res.port ?? 47824}`,
          token: res.token ?? "",
          fingerprint: res.fingerprint ?? "",
          secure: res.secure !== false,
          certError: res.certError,
        });
      }
    }).catch(() => undefined);
  }, [bridge]);

  useEffect(() => {
    if (!localIp) return;
    let cancelled = false;
    void (async () => {
      try {
        const qrPayload = JSON.stringify({ url: localIp.url, token: localIp.token });
        const url = await QRCode.toDataURL(qrPayload, { width: 180, margin: 2 });
        if (!cancelled) setQrDataUrl(url);
      } catch (err) {
        console.error("QR code error:", err);
        if (!cancelled) setQrDataUrl(null);
      }
    })();
    return () => { cancelled = true; };
  }, [localIp]);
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

  async function connectCloud(mode: "login" | "register") {
    const url = cloudUrl.trim().replace(/\/+$/, "");
    if (!/^https?:\/\//i.test(url)) {
      onNotify("Server address must start with http:// or https://", "error");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cloudEmail.trim())) {
      onNotify("Enter a valid email address.", "error");
      return;
    }
    if (cloudPassword.length < 6) {
      onNotify("Password must be at least 6 characters.", "error");
      return;
    }
    setCloudBusy(mode);
    try {
      const res =
        mode === "login"
          ? await cloudLogin(url, cloudEmail.trim(), cloudPassword)
          : await cloudRegister(url, cloudEmail.trim(), cloudName.trim(), cloudPassword);
      onCloudChange({ url, email: res.user.email, name: res.user.name, token: res.token });
      setCloudPassword("");
      onNotify(mode === "login" ? "Cloud link connected." : "Cloud account created and connected.", "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not reach the cloud server.", "error");
    } finally {
      setCloudBusy(null);
    }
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
          <p className="muted">Choose savings folders, set currency, and manage the expense account list used in the review popup.</p>
        </div>
      </header>

      <section className="card settings-card">
        <div className="card-head">
          <div className="card-title-with-icon">
            <span className="stat-icon amber"><HardDrive size={18} /></span>
            <div>
              <h2>Storage on this device</h2>
              <p className="muted">Data is saved on this device. Add a cloud link below to sync your phone and PC.</p>
            </div>
          </div>
          <span className={`status-pill ${bridge ? "ok" : "off"}`}>{bridge ? "Windows app" : "Web / phone"}</span>
        </div>

        <div className="field-grid two">
          <label className="field">
            <span>Currency</span>
            <select value={settings.currency} onChange={(e) => onUpdateSettings({ currency: e.target.value })}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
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
            Folder watching and local PDF filing are available in the Windows desktop app. In the browser and the Android app, stamped PDFs are stored in the app.
          </p>
        )}

        <div className="banner banner-info">
          <Smartphone size={17} />
          <span>
            {bridge
              ? "Phone camera capture is in the Android app. Connect the cloud link below to share slips and PDFs between the phone and this PC."
              : "On Android, the app opens the phone camera to scan slips. Connect the cloud link below to share data with your PC."}
          </span>
        </div>
      </section>

      <section className="card settings-card">
        <div className="card-head">
          <div className="card-title-with-icon">
            <span className="stat-icon teal"><Cloud size={18} /></span>
            <div>
              <h2>Cloud link (phone and PC)</h2>
              <p className="muted">Sign both devices in to the same cloud account. Slips, PDFs and the register sync live every 3 seconds.</p>
            </div>
          </div>
          <span className={`status-pill ${cloudConnected ? "ok" : "off"}`}>{cloudConnected ? "Connected" : "Not linked"}</span>
        </div>

        {cloudConnected ? (
          <>
            <div className="folder-row">
              <div>
                <span>Connected account</span>
                <strong>{settings.cloud?.email}</strong>
              </div>
              <button className="btn btn-ghost btn-sm" onClick={onCloudSyncNow}>Sync now</button>
            </div>
            <div className="folder-row">
              <div>
                <span>Server</span>
                <strong>{settings.cloud?.url}</strong>
              </div>
              <button
                className="btn btn-danger-ghost btn-sm"
                onClick={() => {
                  onCloudChange(undefined);
                  onNotify("Cloud link disconnected. Data stays on this device.", "info");
                }}
              >
                Disconnect
              </button>
            </div>
            <div className="folder-row">
              <div>
                <span>Last sync</span>
                <strong>{cloudStatus.lastSyncAt ? new Date(cloudStatus.lastSyncAt).toLocaleString() : "Not synced yet"}</strong>
              </div>
            </div>
            {cloudStatus.error ? (
              <div className="banner banner-warn">
                <AlertTriangle size={16} />
                <span>Sync error: {cloudStatus.error}</span>
              </div>
            ) : null}
            <p className="hint">Use the same server, email and password in the Android app to link the phone and this PC.</p>
          </>
        ) : (
          <>
            <div className="field-grid two">
              <label className="field">
                <span>Cloud server address</span>
                <input value={cloudUrl} onChange={(e) => setCloudUrl(e.target.value)} placeholder="https://your-server.onrender.com" autoComplete="url" />
              </label>
              <label className="field">
                <span>Email</span>
                <input value={cloudEmail} onChange={(e) => setCloudEmail(e.target.value)} placeholder="you@company.com" type="email" autoComplete="username" />
              </label>
              <label className="field">
                <span>Name (new account)</span>
                <input value={cloudName} onChange={(e) => setCloudName(e.target.value)} placeholder="Your name" />
              </label>
              <label className="field">
                <span>Password</span>
                <input value={cloudPassword} onChange={(e) => setCloudPassword(e.target.value)} placeholder="At least 6 characters" type="password" autoComplete="current-password" />
              </label>
            </div>
            <div className="button-row">
              <button className="btn btn-primary" onClick={() => void connectCloud("login")} disabled={cloudBusy !== null}>
                {cloudBusy === "login" ? <LoaderCircle size={15} className="spin" /> : <Cloud size={15} />} Connect
              </button>
              <button className="btn btn-ghost" onClick={() => void connectCloud("register")} disabled={cloudBusy !== null}>
                {cloudBusy === "register" ? <LoaderCircle size={15} className="spin" /> : <Cloud size={15} />} Create account
              </button>
            </div>
            <p className="hint">Create the account on one device. On the other device, enter the same server, email and password and press Connect.</p>
          </>
        )}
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
          <span className="hint">{slips.length} slip{slips.length === 1 ? "" : "s"} stored on this device · {filedCount} filed PDF{filedCount === 1 ? "" : "s"}</span>
          <button
            className="btn btn-danger-ghost btn-sm"
            onClick={() => {
              if (window.confirm("Remove all slips and PDF copies stored on this device only? Other devices and the cloud are not changed.")) {
                void onResetData();
              }
            }}
          >
            <Trash2 size={15} /> Clear local slips
          </button>
        </div>
        <p className="hint">
          {cloudConnected
            ? "Cloud link is on. Clear local slips removes only this device. Cloud slips stay and load again on the next sync."
            : "Clear local slips removes the slips and PDF copies stored on this device."}
        </p>
      </section>

      <section className="card settings-card">
        <div className="card-head">
          <div>
            <h2>Analysis fields &amp; contra accounts</h2>
            <p className="muted">Rename the 4 extra transaction analysis fields and set the contra account labels used in the journal batch.</p>
          </div>
        </div>
        <div className="field-grid two">
          <label className="field">
            <span>Analysis field 1 name</span>
            <input value={analysisNames.field1} onChange={(e) => setAnalysisNames({ ...analysisNames, field1: e.target.value })} />
          </label>
          <label className="field">
            <span>Analysis field 2 name</span>
            <input value={analysisNames.field2} onChange={(e) => setAnalysisNames({ ...analysisNames, field2: e.target.value })} />
          </label>
          <label className="field">
            <span>Analysis field 3 name</span>
            <input value={analysisNames.field3} onChange={(e) => setAnalysisNames({ ...analysisNames, field3: e.target.value })} />
          </label>
          <label className="field">
            <span>Analysis field 4 name</span>
            <input value={analysisNames.field4} onChange={(e) => setAnalysisNames({ ...analysisNames, field4: e.target.value })} />
          </label>
        </div>
        <div className="field-grid two">
          <label className="field">
            <span>Petty Cash account label</span>
            <input value={contraPetty} onChange={(e) => setContraPetty(e.target.value)} />
          </label>
          <label className="field">
            <span>Credit Card account label</span>
            <input value={contraCard} onChange={(e) => setContraCard(e.target.value)} />
          </label>
          <label className="field">
            <span>EFT / Cheque account label</span>
            <input value={contraEft} onChange={(e) => setContraEft(e.target.value)} />
          </label>
        </div>
        <div className="button-row">
          <button
            className="btn btn-primary"
            onClick={() => {
              onUpdateSettings({
                analysisFieldNames: analysisNames,
                contraAccounts: { pettyCash: contraPetty, creditCard: contraCard, eft: contraEft },
              });
              onNotify("Analysis fields and contra accounts saved.", "success");
            }}
          >
            Save
          </button>
        </div>
      </section>


      {bridge && (
        <section className="card settings-card">
          <div className="card-head">
            <div>
              <h2>LAN sync (PC to phone)</h2>
              <p className="muted">Scan this QR code with your phone to auto-configure the local sync link.</p>
            </div>
          </div>
          {localIp ? (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
{qrDataUrl ? (
                <img src={qrDataUrl} alt="QR code for LAN sync URL" width={180} height={180} />
              ) : (
                <p className="hint">Generating QR code…</p>
              )}
              <p className="hint">{localIp.url}</p>
              <p className="hint">Sync key: <code>{localIp.token}</code></p>
              <button className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard.writeText(localIp.token)}>
                Copy sync key
              </button>
              <button className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard.writeText(localIp.url)}>
                Copy link
              </button>
              <button className="btn btn-primary btn-sm" onClick={() => onLanSyncNow(undefined, true)}>Sync now (LAN)</button>
              {localIp.secure ? (
                <p className="hint">Enter this link and sync key in the phone app under Settings. The link uses HTTPS with a self-signed certificate; the app accepts it only for local network addresses.</p>
              ) : (
                <div className="banner banner-warn">
                  <AlertTriangle size={16} />
                  <span>HTTPS could not be set up ({localIp.certError || "certificate creation failed"}). The PC is serving HTTP. In the phone app, switch Connection to HTTP, or fix the certificate and restart.</span>
                </div>
              )}
              <p className="hint">Last LAN sync: {lanStatus.lastSyncAt ? new Date(lanStatus.lastSyncAt).toLocaleString() : "Not synced yet"}</p>
              {lanStatus.error ? (
                <div className="banner banner-warn">
                  <AlertTriangle size={16} />
                  <span>LAN sync error: {lanStatus.error}</span>
                </div>
              ) : null}
            </div>
          ) : (
            <p className="hint">Could not detect the PC IP address. Enter the IP manually on the phone.</p>
          )}
        </section>
      )}

      {!bridge && (
        <section className="card settings-card">
          <div className="card-head">
            <div>
              <h2>LAN sync (phone to PC)</h2>
              <p className="muted">Enter your Windows PC IP address to sync slips over the local network.</p>
            </div>
          </div>
          <div className="field-grid two">
            <label className="field">
              <span>PC IP address</span>
              <input value={lanHost} onChange={(e) => setLanHost(e.target.value)} placeholder="192.168.1.10" />
            </label>
            <label className="field">
              <span>Port</span>
              <input value={lanPort} onChange={(e) => setLanPort(e.target.value)} type="number" placeholder="47824" />
            </label>
            <label className="field span-2">
              <span>Sync key (from PC Settings)</span>
              <input value={lanToken} onChange={(e) => setLanToken(e.target.value.trim())} placeholder="Paste the sync key shown on the PC" autoComplete="off" />
            </label>
            <label className="field">
              <span>Connection</span>
              <select value={lanSecure ? "https" : "http"} onChange={(e) => setLanSecure(e.target.value === "https")}>
                <option value="https">HTTPS (recommended)</option>
                <option value="http">HTTP (old PC app only)</option>
              </select>
            </label>
          </div>
          <div className="button-row">
            <button
              className="btn btn-primary"
              onClick={() => {
                const host = lanHost.trim();
                const port = Number(lanPort) || 47824;
                const token = lanToken.trim();
                if (!host) {
                  onNotify("Enter the Windows PC IP address.", "error");
                  return;
                }
                if (!token) {
                  onNotify("Enter the sync key shown in the PC app Settings.", "error");
                  return;
                }
                onUpdateSettings({ lanSync: { host, port, secure: lanSecure, token } });
                onLanSyncNow({ host, port, secure: lanSecure, token }, true);
              }}
            >
              Sync now (LAN)
            </button>
          </div>
          <p className="hint">Last LAN sync: {lanStatus.lastSyncAt ? new Date(lanStatus.lastSyncAt).toLocaleString() : "Not synced yet"}</p>
          {lanStatus.error ? (
            <div className="banner banner-warn">
              <AlertTriangle size={16} />
              <span>LAN sync error: {lanStatus.error}</span>
            </div>
          ) : null}
          <p className="hint">If the PC shows an HTTP link because certificate creation failed, switch Connection to HTTP.</p>
          <p className="hint">Make sure the Windows desktop app is running and listening on port 47824.</p>
        </section>
      )}

              <section className="card settings-card">
          <div className="card-head">
            <div>
              <h2>Settings backup</h2>
              <p className="muted">Export your accounts and preferences to a file, or import them on another device.</p>
            </div>
          </div>
          <div className="button-row">
            <button className="btn btn-ghost btn-sm" onClick={() => {
              const blob = new Blob([JSON.stringify(settings, null, 2)], { type: "application/json" });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = "expense-settings.json";
              a.click();
              URL.revokeObjectURL(url);
            }}>Export settings</button>
            <label className="btn btn-ghost btn-sm" style={{ cursor: "pointer" }}>
              Import settings
              <input type="file" accept="application/json" style={{ display: "none" }} onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = () => {
                  try {
                    const parsed = JSON.parse(String(reader.result || "{}"));
                    onUpdateSettings(parsed);
                    onNotify("Settings imported.", "success");
                  } catch {
                    onNotify("Could not read the settings file.", "error");
                  }
                };
                reader.readAsText(file);
                if (e.target) e.target.value = "";
              }} />
            </label>
          </div>
        </section>

        <p className="foot-note">Expense Capture ERP v{APP_VERSION} · Copyright Morné Rossouw @ Omni-Tech 2026</p>
    </div>
  );
}