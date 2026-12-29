/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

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
  transactionNumber?: string;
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
  watchSourcePath?: string | null;
  updatedAt?: string;
  // Contra account (journal entry)
  contraAccount?: string; // "petty_cash" | "credit_card" | "eft" | account number
  contraAccountName?: string;
  // 4 additional renameable transaction analysis fields
  analysis1?: string;
  analysis2?: string;
  analysis3?: string;
  analysis4?: string;
  // Answer to the "capture an image of the slip?" prompt during manual/voice capture.
  captureImageResponse?: "yes" | "no";
  // Last audit note for this slip.
  audit?: string;
}

export interface Tombstone {
  id: string;
  updatedAt: string;
}

export interface CloudConfig {
  url: string;
  email: string;
  name?: string;
  token: string;
}

export interface AppUser {
  email: string;
  name: string;
  picture?: string;
  mode: "local";
}

export interface AnalysisFieldNames {
  field1: string;
  field2: string;
  field3: string;
  field4: string;
}

export interface AppSettings {
  currency: string;
  accounts: ExpenseAccount[];
  watchDir?: string;
  archiveDir?: string;
  cloud?: CloudConfig;
  lanSync?: { host: string; port: number; secure?: boolean; token?: string };
  analysisFieldNames?: AnalysisFieldNames;
  contraAccounts?: { pettyCash: string; creditCard: string; eft: string };
}