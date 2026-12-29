/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly APP_VERSION: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface DesktopBridge {
  isDesktop: true;
  getSettings(): Promise<{ watchDir: string; archiveDir: string }>;
  setWatchDir(dir: string): Promise<{ watchDir: string; archiveDir: string }>;
  setArchiveDir(dir: string): Promise<{ watchDir: string; archiveDir: string }>;
  chooseFolder(kind: "watch" | "archive"): Promise<string | null>;
  watchStart(): Promise<{ watchDir: string; archiveDir: string }>;
  saveFiled(name: string, bytes: ArrayBuffer): Promise<{ ok: boolean; error?: string }>;
  saveExport(name: string, bytes: ArrayBuffer): Promise<{ ok: boolean; path?: string; error?: string }>;
  openExport(target: string): Promise<{ ok: boolean; error?: string }>;
  showExport(target: string): Promise<void>;
  ackProcessed(sourcePath: string | null): Promise<void>;
  getLocalIp(): Promise<{
    ok: boolean;
    ip?: string;
    port?: number;
    secure?: boolean;
    url?: string;
    token?: string;
    fingerprint?: string;
    certError?: string;
    error?: string;
  }>;
  syncStart(): Promise<{ ok: boolean; port?: number; secure?: boolean }>;
  syncStop(): Promise<{ ok: boolean }>;
  syncStatus(): Promise<{ ok: boolean; port?: number; dbAvailable?: boolean; secure?: boolean }>;
  onWatchedFile(cb: (payload: { fileName: string; base64: string; sourcePath: string }) => void): () => void;
  onOpenFile(cb: (payload: { fileName: string; base64: string }) => void): () => void;
}

interface AndroidExportBridge {
  saveExcel(fileName: string, base64: string): string;
  openExcel(fileName: string): string;
  setBackgroundSyncEnabled?(enabled: boolean): void;
}

interface Window {
  erpDesktop?: DesktopBridge;
  ErpAndroid?: AndroidExportBridge;
  __erpBackgroundSync?: () => void;
}
