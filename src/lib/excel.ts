/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

import writeXlsxFile from "write-excel-file";
import type { Cell } from "write-excel-file";
import type { SlipRecord } from "./types";
import { formatMoney, formatDateDDMMYYYY } from "./parse";

const HEADER = [
  "Date", "Month", "Supplier", "Account Number", "Account Name", "Amount", "Amount (Cents)",
  "Currency", "Source", "Transaction Number", "Contra Account", "Contra Account Name",
  "Analysis 1", "Analysis 2", "Analysis 3", "Analysis 4",
  "Filed PDF", "File Hash", "Processed On", "Posted At", "Posted By",
];

const WIDTHS = [12, 9, 24, 10, 28, 14, 12, 9, 10, 18, 16, 20, 16, 16, 16, 16, 40, 20, 13, 22, 24].map((width) => ({ width }));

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
      { value: formatDateDDMMYYYY(s.date), type: String },
      { value: s.date.slice(0, 7), type: String },
      { value: s.supplier, type: String },
      { value: s.accountNumber, type: String },
      { value: account?.name ?? s.accountName, type: String },
      { value: formatMoney(s.amountCents, currency), type: String },
      { value: s.amountCents / 100, type: Number },
      { value: currency, type: String },
      { value: s.source, type: String },
      { value: s.transactionNumber ?? "", type: String },
      { value: s.contraAccount ?? "", type: String },
      { value: s.contraAccountName ?? "", type: String },
      { value: s.analysis1 ?? "", type: String },
      { value: s.analysis2 ?? "", type: String },
      { value: s.analysis3 ?? "", type: String },
      { value: s.analysis4 ?? "", type: String },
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

/** Build a dashboard sheet summarising expenses by account, supplier, month. */
export function dashboardRows(slips: SlipRecord[], currency: string, accounts: { number: string; name: string }[]) {
  const totalCents = slips.reduce((sum, s) => sum + s.amountCents, 0);
  const rows: Cell[][] = [];

  // Title
  rows.push([{ value: "Expense Capture ERP - Dashboard", type: String, fontWeight: "bold", fontSize: 14 }]);
  rows.push([{ value: `Generated ${new Date().toISOString().slice(0, 10)}`, type: String }]);
  rows.push([{ value: `Currency: ${currency}`, type: String }]);
  rows.push([]);

  // Summary
  rows.push([{ value: "Summary", type: String, fontWeight: "bold", backgroundColor: "#E6F4F0" }]);
  rows.push([{ value: "Total lines", type: String }, { value: slips.length, type: Number }]);
  rows.push([{ value: "Total amount", type: String }, { value: formatMoney(totalCents, currency), type: String }]);
  rows.push([{ value: "Total (numeric)", type: String }, { value: totalCents / 100, type: Number }]);
  rows.push([]);

  // By expense account
  rows.push([{ value: "By Expense Account", type: String, fontWeight: "bold", backgroundColor: "#E6F4F0" }]);
  rows.push([
    { value: "Account", type: String, fontWeight: "bold" },
    { value: "Name", type: String, fontWeight: "bold" },
    { value: "Lines", type: String, fontWeight: "bold" },
    { value: "Amount", type: String, fontWeight: "bold" },
  ]);
  const byAccount = new Map<string, { count: number; cents: number }>();
  for (const s of slips) {
    const key = s.accountNumber || "—";
    const entry = byAccount.get(key) ?? { count: 0, cents: 0 };
    entry.count++;
    entry.cents += s.amountCents;
    byAccount.set(key, entry);
  }
  for (const [num, v] of [...byAccount.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const acc = accounts.find((a) => a.number === num);
    rows.push([
      { value: num, type: String },
      { value: acc?.name ?? "Unknown", type: String },
      { value: v.count, type: Number },
      { value: v.cents / 100, type: Number },
    ]);
  }
  rows.push([]);

  // By supplier
  rows.push([{ value: "By Supplier", type: String, fontWeight: "bold", backgroundColor: "#E6F4F0" }]);
  rows.push([
    { value: "Supplier", type: String, fontWeight: "bold" },
    { value: "Lines", type: String, fontWeight: "bold" },
    { value: "Amount", type: String, fontWeight: "bold" },
  ]);
  const bySupplier = new Map<string, { count: number; cents: number }>();
  for (const s of slips) {
    const key = s.supplier || "Unknown";
    const entry = bySupplier.get(key) ?? { count: 0, cents: 0 };
    entry.count++;
    entry.cents += s.amountCents;
    bySupplier.set(key, entry);
  }
  for (const [name, v] of [...bySupplier.entries()].sort((a, b) => b[1].cents - a[1].cents)) {
    rows.push([
      { value: name, type: String },
      { value: v.count, type: Number },
      { value: v.cents / 100, type: Number },
    ]);
  }
  rows.push([]);

  // By month
  rows.push([{ value: "By Month", type: String, fontWeight: "bold", backgroundColor: "#E6F4F0" }]);
  rows.push([
    { value: "Month", type: String, fontWeight: "bold" },
    { value: "Lines", type: String, fontWeight: "bold" },
    { value: "Amount", type: String, fontWeight: "bold" },
  ]);
  const byMonth = new Map<string, { count: number; cents: number }>();
  for (const s of slips) {
    const key = s.date.slice(0, 7);
    const entry = byMonth.get(key) ?? { count: 0, cents: 0 };
    entry.count++;
    entry.cents += s.amountCents;
    byMonth.set(key, entry);
  }
  for (const [ym, v] of [...byMonth.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    rows.push([
      { value: ym, type: String },
      { value: v.count, type: Number },
      { value: v.cents / 100, type: Number },
    ]);
  }
  rows.push([]);

  // By contra account
  rows.push([{ value: "By Contra Account", type: String, fontWeight: "bold", backgroundColor: "#E6F4F0" }]);
  rows.push([
    { value: "Contra Account", type: String, fontWeight: "bold" },
    { value: "Lines", type: String, fontWeight: "bold" },
    { value: "Amount", type: String, fontWeight: "bold" },
  ]);
  const byContra = new Map<string, { count: number; cents: number }>();
  for (const s of slips) {
    const key = s.contraAccountName || s.contraAccount || "None";
    const entry = byContra.get(key) ?? { count: 0, cents: 0 };
    entry.count++;
    entry.cents += s.amountCents;
    byContra.set(key, entry);
  }
  for (const [name, v] of [...byContra.entries()].sort((a, b) => b[1].cents - a[1].cents)) {
    rows.push([
      { value: name, type: String },
      { value: v.count, type: Number },
      { value: v.cents / 100, type: Number },
    ]);
  }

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
  const dashboard = dashboardRows(slips, currency, accounts);
  const register = registerRows(slips, currency, accounts);

  // writeXlsxFile supports multiple sheets via an array of { sheet, data, columns }
  const blob = await writeXlsxFile(
    [dashboard, register],
    { sheets: ["Dashboard", "Register"], columns: [[{ width: 30 }, { width: 28 }, { width: 12 }, { width: 16 }], WIDTHS] },
  );

  const fileName = `expense-register-${new Date().toISOString().slice(0, 10)}.xlsx`;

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