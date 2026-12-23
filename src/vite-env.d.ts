/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  readonly VITE_GOOGLE_FOLDER?: string;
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
  ackProcessed(sourcePath: string | null): Promise<void>;
  onWatchedFile(cb: (payload: { fileName: string; base64: string; sourcePath: string }) => void): () => void;
  onOpenFile(cb: (payload: { fileName: string; base64: string }) => void): () => void;
}

interface Window {
  erpDesktop?: DesktopBridge;
}
