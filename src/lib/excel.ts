/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

import writeXlsxFile from "write-excel-file";
import type { Cell } from "write-excel-file";
import type { SlipRecord } from "./types";
import { formatMoney } from "./parse";

const HEADER = [
  "Date", "Month", "Supplier", "Account Number", "Account Name", "Amount", "Amount (Cents)",
  "Currency", "Source", "Transaction Number", "Filed PDF", "File Hash", "Processed On", "Posted At", "Posted By",
];

const WIDTHS = [12, 9, 24, 10, 28, 14, 12, 9, 10, 18, 40, 20, 13, 22, 24].map((width) => ({ width }));

export interface ExcelExportResult {
  fileName: string;
  channel: "desktop" | "android" | "web";
  location: string;
  path?: string;
}

export function registerRows(slips: SlipRecord[], currency: string, accounts: { number: string; name: string }[]) {
  const header: Cell[] = HEADER.map((label) => ({ value: label, type: String, fontWeight: "bold", backgroundColor: "#E6F4F0" }));
  const rows: Cell[][] = [header];
  for (const s of slips) {
    const account = accounts.find((a) => a.number === s.accountNumber);
    rows.push([
      { value: s.date, type: String },
      { value: s.date.slice(0, 7), type: String },
      { value: s.supplier, type: String },
      { value: s.accountNumber, type: String },
      { value: account?.name ?? s.accountName, type: String },
      { value: formatMoney(s.amountCents, currency), type: String },
      { value: s.amountCents / 100, type: Number },
      { value: currency, type: String },
      { value: s.source, type: String },
      { value: s.transactionNumber ?? "", type: String },
      { value: s.filedFileName ?? "", type: String },
      { value: s.fileHash, type: String },
      { value: s.processedOn ?? "", type: String },
      { value: s.postedAt ?? "", type: String },
      { value: s.postedBy ?? "", type: String },
    ]);
  }
  rows.push([
    { value: "TOTAL", type: String, fontWeight: "bold" },
    null, null, null, null,
    { value: formatMoney(slips.reduce((sum, s) => sum + s.amountCents, 0), currency), type: String, fontWeight: "bold" },
    { value: slips.reduce((sum, s) => sum + s.amountCents, 0) / 100, type: Number, fontWeight: "bold" },
  ]);
  return rows;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function exportRegisterToXlsx(
  slips: SlipRecord[],
  currency: string,
  accounts: { number: string; name: string }[],
): Promise<ExcelExportResult> {
  const rows = registerRows(slips, currency, accounts);
  const fileName = `expense-register-${new Date().toISOString().slice(0, 10)}.xlsx`;
  const blob = await writeXlsxFile(rows, { sheet: "Register", columns: WIDTHS });

  // Windows desktop app: save to the Downloads folder and report the path.
  const desktop = window.erpDesktop;
  if (desktop?.saveExport) {
    const res = await desktop.saveExport(fileName, await blob.arrayBuffer());
    if (!res.ok || !res.path) throw new Error(res.error || "Could not save the Excel file.");
    return { fileName, channel: "desktop", location: res.path, path: res.path };
  }

  // Android app: save the file and allow opening it with the Excel app.
  const android = window.ErpAndroid;
  if (android?.saveExcel) {
    const raw = android.saveExcel(fileName, await blobToBase64(blob));
    let res: { ok?: boolean; path?: string; error?: string } = {};
    try {
      res = JSON.parse(raw) as { ok?: boolean; path?: string; error?: string };
    } catch {
      res = {};
    }
    if (!res.ok) throw new Error(res.error || "Could not save the Excel file.");
    return { fileName, channel: "android", location: res.path || fileName };
  }

  // Web browser: normal download.
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return { fileName, channel: "web", location: "your browser's Downloads folder" };
}
