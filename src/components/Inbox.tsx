/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

import { useCallback, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  FilePlus2,
  FolderOpen,
  FolderSearch,
  LoaderCircle,
  Mic,
  ScanLine,
  Trash2,
  UploadCloud,
} from "lucide-react";
import type { AppSettings, AppUser, SlipRecord } from "../lib/types";
import { formatMoney, formatDateDDMMYYYY } from "../lib/parse";
import { APP_VERSION } from "../lib/version";
import { findAccount } from "../lib/accounts";
import { captureWithPhoneCamera, isWebCameraSupported } from "../lib/camera";
import CameraDialog from "./CameraDialog";

interface Props {
  slips: SlipRecord[];
  progress: Record<string, number>;
  settings: AppSettings;
  user: AppUser;
  desktop: boolean;
  nativeMobile: boolean;
  onFiles: (files: File[]) => void;
  onCameraFiles: (files: File[]) => void;
  onManual: () => void;
  onVoice: () => void;
  onReview: (id: string) => void;
  onDiscard: (id: string) => void;
  onNotify: (message: string, kind?: "info" | "success" | "error" | "warning") => void;
}

async function readEntry(entry: FileSystemEntry, out: File[]): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File | null>((resolve) => {
      (entry as FileSystemFileEntry).file((f) => resolve(f), () => resolve(null));
    });
    if (file) out.push(file);
    return;
  }
  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve) => reader.readEntries((e) => resolve(e), () => resolve([])));
      if (!batch.length) break;
      for (const child of batch) await readEntry(child, out);
    }
  }
}

export default function Inbox({
  slips,
  progress,
  settings,
  user,
  desktop,
  nativeMobile,
  onFiles,
  onCameraFiles,
  onManual,
  onVoice,
  onReview,
  onDiscard,
  onNotify,
}: Props) {
  const [dragging, setDragging] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const canUseCamera = nativeMobile || isWebCameraSupported();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const queue = slips.filter((s) => s.status === "processing" || s.status === "needs_review");
  const processing = slips.filter((s) => s.status === "processing");
  const review = slips.filter((s) => s.status === "needs_review");
  const postedToday = slips.filter((s) => s.status === "posted" && s.postedAt?.slice(0, 10) === new Date().toISOString().slice(0, 10));

  const handleDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault();
      setDragging(false);
      const dt = e.dataTransfer;
      const files: File[] = [];
      const items = Array.from(dt.items ?? []);
      const entries = items
        .map((item) => (item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }).webkitGetAsEntry?.() ?? null)
        .filter((entry): entry is FileSystemEntry => Boolean(entry));
      if (entries.length) {
        for (const entry of entries) await readEntry(entry, files);
      } else {
        files.push(...Array.from(dt.files));
      }
      if (files.length) onFiles(files);
    },
    [onFiles],
  );

  async function scanWithCamera() {
    if (!nativeMobile) {
      setCameraOpen(true);
      return;
    }
    setCameraBusy(true);
    try {
      const file = await captureWithPhoneCamera();
      if (file) onCameraFiles([file]);
    } catch (err) {
      if (err instanceof Error && /cancel/i.test(err.message)) return;
      onNotify(err instanceof Error ? err.message : "Camera capture failed.", "error");
    } finally {
      setCameraBusy(false);
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Step 1 · Capture</p>
          <h1>Capture Inbox</h1>
          <p className="muted">Drop scanned slips or pictures. OCR fills the supplier, date and total. You only confirm the account.</p>
          <span className="version-badge">v{APP_VERSION}</span>
        </div>
        <div className="head-actions">
          {canUseCamera && (
            <button className="btn btn-primary" onClick={() => void scanWithCamera()} disabled={cameraBusy}>
              {cameraBusy ? <LoaderCircle size={17} className="spin" /> : <Camera size={17} />}
              Scan with camera
            </button>
          )}
          <button className="btn btn-primary" onClick={() => fileInputRef.current?.click()}>
            <FilePlus2 size={17} /> Add files
          </button>
          <button className="btn btn-ghost" onClick={() => folderInputRef.current?.click()}>
            <FolderOpen size={17} /> Add folder
          </button>
          <button className="btn btn-ghost" onClick={() => onManual()}>Manual entry</button>
          <button className="btn btn-ghost" onClick={() => onVoice()}><Mic size={17} /> Voice entry</button>
        </div>
      </header>

      {desktop && (
        <div className="banner banner-info">
          <FolderSearch size={18} />
          <div>
            <strong>Folder watching is active.</strong>
            <span>
              New scans in <code>{settings.watchDir || "the watch folder"}</code> are picked up automatically. Stamped PDFs are filed to <code>{settings.archiveDir || "the archive folder"}</code>.
            </span>
          </div>
        </div>
      )}

      <div
        className={`dropzone ${dragging ? "dragging" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => void handleDrop(e)}
        onClick={() => fileInputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") fileInputRef.current?.click();
        }}
      >
        <span className="drop-icon"><UploadCloud size={30} /></span>
        <h3>Drop files or folders here</h3>
        <p>PDF scans, JPG, PNG, WEBP, BMP or TIFF. Each file goes through OCR on this device.</p>
        <div className="drop-tags">
          <span><ScanLine size={14} /> OCR on device</span>
          <span><CheckCircle2 size={14} /> Duplicate check</span>
          <span><ShieldCheckIcon /> Stamped PDF copy</span>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="application/pdf,image/*"
        className="hidden-input"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length) onFiles(files);
          e.target.value = "";
        }}
      />
      <input
        ref={(el) => {
          folderInputRef.current = el;
          if (el) el.setAttribute("webkitdirectory", "");
        }}
        type="file"
        multiple
        className="hidden-input"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length) onFiles(files);
          e.target.value = "";
        }}
      />

      <div className="stat-row">
        <div className="stat-card">
          <span className="stat-icon amber"><Clock size={18} /></span>
          <div><strong>{processing.length}</strong><small>Reading now</small></div>
        </div>
        <div className="stat-card">
          <span className="stat-icon teal"><AlertTriangle size={18} /></span>
          <div><strong>{review.length}</strong><small>Waiting for account</small></div>
        </div>
        <div className="stat-card">
          <span className="stat-icon green"><CheckCircle2 size={18} /></span>
          <div><strong>{postedToday.length}</strong><small>Posted today</small></div>
        </div>
      </div>

      <section className="card">
        <div className="card-head">
          <div>
            <h2>Queue</h2>
            <p className="muted">Open a slip to check the details and choose the expense account before it is posted.</p>
          </div>
          <span className="count-pill">{queue.length} pending</span>
        </div>

        {queue.length === 0 ? (
          <div className="empty-state">
            <span><CheckCircle2 size={26} /></span>
            <h3>Nothing waiting</h3>
            <p>Drop a slip above. When OCR finishes, a review popup opens for you.</p>
          </div>
        ) : (
          <div className="queue-list">
            {queue.map((slip) => {
              const account = findAccount(settings.accounts, slip.accountNumber);
              const pct = progress[slip.id];
              const isProcessing = slip.status === "processing";
              return (
                <div key={slip.id} className={`queue-item ${isProcessing ? "is-processing" : ""}`}>
                  <div className="queue-thumb">
                    {isProcessing ? <LoaderCircle size={22} className="spin" /> : <ScanLine size={22} />}
                  </div>
                  <div className="queue-main">
                    <div className="queue-title">
                      <strong>{isProcessing ? "Reading document…" : slip.supplier || "Unknown supplier"}</strong>
                      <span className={`tag tag-${slip.source}`}>{slip.source}</span>
                    </div>
                    <p className="queue-file">{slip.fileName} · by {slip.uploadedBy}</p>
                    {isProcessing ? (
                      <div className="progress-wrap">
                        <div className="progress"><i style={{ width: `${pct ?? 0}%` }} /></div>
                        <small>OCR {pct ?? 0}%</small>
                      </div>
                    ) : (
                      <div className="queue-meta">
                        <span><b>Date</b> {formatDateDDMMYYYY(slip.date)}</span>
                        <span><b>Total</b> {formatMoney(slip.amountCents, settings.currency)}</span>
                        {slip.error && <span className="warn-text"><AlertTriangle size={13} /> {slip.error}</span>}
                      </div>
                    )}
                  </div>
                  {!isProcessing && (
                    <div className="queue-actions">
                      <button className="btn btn-primary btn-sm" onClick={() => onReview(slip.id)}>
                        {account ? "Review" : "Choose account"}
                      </button>
                      <button className="icon-btn danger" title="Discard slip" onClick={() => onDiscard(slip.id)}><Trash2 size={16} /></button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {cameraOpen && (
        <CameraDialog
          onCapture={(file) => onCameraFiles([file])}
          onClose={() => setCameraOpen(false)}
        />
      )}

      <p className="foot-note">
        Signed in as {user.email}. {desktop ? "Windows desktop mode is on." : nativeMobile ? "Android camera mode is on." : "Web mode is on."} · Copyright Morné Rossouw @ Omni-Tech 2026. All posted lines land in one shared register.
      </p>
    </div>
  );
}

function ShieldCheckIcon() {
  return <CheckCircle2 size={14} />;
}
