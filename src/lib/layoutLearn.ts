/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

// Adaptive layout learning: remembers where total, date, supplier and
// transaction number appear on each supplier's slip. The next slip from the
// same supplier uses those positions to read the fields more reliably.

import { storageGet, storageSet } from "./safeStorage";
import { tryParseDate, parseMoneyToken, parseTransactionNumber } from "./parse";

const KEY = "erp.layout.v1";

interface LayoutEntry {
  supplierKey: string;
  // Zero-based line index on the supplier's template, plus a short snippet used
  // to recognise the same template after small layout shifts.
  supplierLine?: number;
  supplierSnippet?: string;
  dateLine?: number;
  dateSnippet?: string;
  totalLine?: number;
  totalSnippet?: string;
  txnLine?: number;
  txnSnippet?: string;
  count: number;
  lastUsed: string;
}

interface Store {
  entries: LayoutEntry[];
}

function load(): Store {
  try {
    const raw = storageGet(KEY);
    if (!raw) return { entries: [] };
    const p = JSON.parse(raw) as Store;
    if (!Array.isArray(p.entries)) return { entries: [] };
    return p;
  } catch {
    return { entries: [] };
  }
}

function save(store: Store): void {
  storageSet(KEY, JSON.stringify(store));
}

function snippet(line: string): string {
  return line.trim().slice(0, 40).toLowerCase();
}

function similar(a: string, b: string): boolean {
  if (!a || !b) return false;
  const n = Math.min(12, a.length, b.length);
  return a === b || a.slice(0, n) === b.slice(0, n);
}

function linesOf(text: string): string[] {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

function moneyOn(line: string): number | null {
  const matches = [...line.replace(/\[[^\]]*\]/g, " ").matchAll(/\d[\d.,]*/g)];
  for (let i = matches.length - 1; i >= 0; i--) {
    const raw = matches[i][0];
    if (!/[.,]\d{1,2}\b|^R\s*/i.test(raw) && !/[.,]\d{1,2}\b/.test(line.match(/[R$€£]?\s*\d[\d.,]*/g)?.[matches.length - 1] ?? "")) {
      // Plain integer with no decimal part; still allow it if nothing else works.
      const cents = parseMoneyToken(raw);
      if (cents) return cents;
    }
    const cents = parseMoneyToken(raw);
    if (cents) return cents;
  }
  return null;
}

/** Learn the field positions from a slip the user confirmed. */
export function learnLayout(
  supplierKey: string,
  ocrText: string | undefined,
  final: { supplier: string; date: string; amountCents: number; transactionNumber?: string },
): void {
  if (!supplierKey || supplierKey === "unknown supplier" || !ocrText) return;
  const lines = linesOf(ocrText);
  if (!lines.length) return;

  const store = load();
  let entry = store.entries.find((e) => e.supplierKey === supplierKey);
  if (!entry) {
    entry = { supplierKey, count: 0, lastUsed: new Date().toISOString() };
    store.entries.push(entry);
  }

  const amountStr = final.amountCents > 0 ? (final.amountCents / 100).toFixed(2) : "";
  const amountAlt = amountStr.replace(".", ",");
  const supKey = final.supplier.toLowerCase().slice(0, 8);
  const txn = (final.transactionNumber ?? "").trim().toUpperCase();

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const low = line.toLowerCase();

    if (entry.supplierLine === undefined && supKey && low.includes(supKey)) {
      entry.supplierLine = i;
      entry.supplierSnippet = snippet(line);
    }
    if (entry.dateLine === undefined && final.date && tryParseDate(line) === final.date) {
      entry.dateLine = i;
      entry.dateSnippet = snippet(line);
    }
    if (entry.totalLine === undefined && amountStr && (line.includes(amountStr) || line.includes(amountAlt))) {
      // Prefer a line with the word total; otherwise take the match.
      entry.totalLine = i;
      entry.totalSnippet = snippet(line);
    }
    if (entry.txnLine === undefined && txn && line.toUpperCase().includes(txn)) {
      entry.txnLine = i;
      entry.txnSnippet = snippet(line);
    }
  }

  entry.count += 1;
  entry.lastUsed = new Date().toISOString();

  if (store.entries.length > 200) {
    store.entries.sort((a, b) => new Date(b.lastUsed).getTime() - new Date(a.lastUsed).getTime());
    store.entries = store.entries.slice(0, 200);
  }
  save(store);
}

/** Find the learned line for a field. Uses the stored index first, then a
 *  nearby line with a matching snippet so small layout shifts still work. */
function locate(lines: string[], line?: number, snip?: string): number | null {
  if (line === undefined || !snip || !lines.length || line >= lines.length) return null;
  if (similar(snippet(lines[line]), snip)) return line;
  const window = 4;
  for (let d = 1; d <= window; d++) {
    if (line - d >= 0 && similar(snippet(lines[line - d]), snip)) return line - d;
    if (line + d < lines.length && similar(snippet(lines[line + d]), snip)) return line + d;
  }
  return null;
}

/** Use the learned layout to refine a parsed slip. Learned positions override
 *  the generic parse only when the template still matches the learned snippet. */
export function applyLayout(
  ocrText: string,
  supplierKey: string,
  parsed: { supplier: string; date: string; amountCents: number; transactionNumber: string },
): { supplier: string; date: string; amountCents: number; transactionNumber: string } {
  const entry = load().entries.find((e) => e.supplierKey === supplierKey);
  if (!entry) return parsed;
  const lines = linesOf(ocrText);
  const out = { ...parsed };
  if (!lines.length) return out;

  const tIdx = locate(lines, entry.totalLine, entry.totalSnippet);
  if (tIdx !== null) {
    let cents = moneyOn(lines[tIdx]);
    if (!cents && tIdx + 1 < lines.length) cents = moneyOn(lines[tIdx + 1]);
    if (cents && cents > 0) out.amountCents = cents;
  }

  const dIdx = locate(lines, entry.dateLine, entry.dateSnippet);
  if (dIdx !== null) {
    const d = tryParseDate(lines[dIdx]) ?? (dIdx + 1 < lines.length ? tryParseDate(lines[dIdx + 1]) : null);
    if (d) out.date = d;
  }

  const sIdx = locate(lines, entry.supplierLine, entry.supplierSnippet);
  if (sIdx !== null) {
    const cand = lines[sIdx].replace(/[|*_~`]+/g, " ").replace(/\s+/g, " ").trim();
    if (cand.length >= 3 && cand.length <= 60) out.supplier = cand;
  }

  const xIdx = locate(lines, entry.txnLine, entry.txnSnippet);
  if (xIdx !== null) {
    const txn = parseTransactionNumber(lines[xIdx]) ?? (xIdx + 1 < lines.length ? parseTransactionNumber(lines[xIdx + 1]) : null);
    if (txn) out.transactionNumber = txn;
  }

  return out;
}

/** Remove learned layouts for testing or reset. */
export function clearLayouts(): void {
  storageSet(KEY, JSON.stringify({ entries: [] }));
}
