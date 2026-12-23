export type SlipStatus = "processing" | "needs_review" | "posted" | "duplicate";

export type SlipSource = "web" | "desktop" | "android";

export interface ExpenseAccount {
  id: string;
  number: string;
  name: string;
  active: boolean;
}

export interface SlipRecord {
  id: string;
  fileName: string;
  contentType: string;
  fileHash: string;
  supplier: string;
  supplierKey: string;
  date: string;
  amountCents: number;
  accountNumber: string;
  accountName: string;
  status: SlipStatus;
  uploadedBy: string;
  uploadedAt: string;
  postedAt?: string;
  postedBy?: string;
  processedOn?: string;
  source: SlipSource;
  ocrText?: string;
  error?: string;
  filedFileName?: string;
  driveFileId?: string;
  sheetSynced?: boolean;
  watchSourcePath?: string | null;
}

export interface AppUser {
  email: string;
  name: string;
  picture?: string;
  mode: "google" | "local";
}

export interface GoogleState {
  connected: boolean;
  accessToken?: string;
  expiresAt?: number;
  folderId?: string;
  sheetId?: string;
  email?: string;
  name?: string;
  picture?: string;
}

export interface AppSettings {
  folderName: string;
  currency: string;
  accounts: ExpenseAccount[];
  googleSheetId?: string;
  googleFolderId?: string;
  watchDir?: string;
  archiveDir?: string;
}
