/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

export interface ParsedSlip {
  supplier: string;
  date: string;
  amountCents: number;
  transactionNumber: string;
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

export function supplierKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function todayIso(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function validDate(y: number, m: number, d: number): string | null {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function normaliseYear(y: number): number {
  return y < 100 ? 2000 + y : y;
}

/** Try to find a date in a single line of text. Returns YYYY-MM-DD or null. */
export function tryParseDate(text: string): string | null {
  const cleaned = text.replace(/[|]/g, " ");
  // ISO yyyy-mm-dd or yyyy/mm/dd
  let m = cleaned.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (m) {
    const iso = validDate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (iso) return iso;
  }
  // dd Mon yyyy / Mon dd, yyyy
  m = cleaned.match(/\b(\d{1,2})[\s-]+([A-Za-z]{3,9})\.?[\s,-]+(\d{2,4})\b/);
  if (m) {
    const month = MONTHS[m[2].toLowerCase()];
    if (month) {
      const iso = validDate(normaliseYear(Number(m[3])), month, Number(m[1]));
      if (iso) return iso;
    }
  }
  m = cleaned.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{2,4})\b/);
  if (m) {
    const month = MONTHS[m[1].toLowerCase()];
    if (month) {
      const iso = validDate(normaliseYear(Number(m[3])), month, Number(m[2]));
      if (iso) return iso;
    }
  }
  // dd/mm/yyyy or dd-mm-yy. Prefer day-first unless the first value cannot be a day.
  m = cleaned.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const y = normaliseYear(Number(m[3]));
    const dayFirst = validDate(y, b, a);
    const monthFirst = validDate(y, a, b);
    if (a > 12 && dayFirst) return dayFirst;
    if (b > 12 && monthFirst) return monthFirst;
    if (dayFirst) return dayFirst;
    if (monthFirst) return monthFirst;
  }
  return null;
}

/** Find a receipt date in OCR text. Returns YYYY-MM-DD or null.
 *  Prefers dates on or just after a line containing the word "date". */
export function parseDate(text: string): string | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  // Priority 1: a line that contains the word "date"
  for (let i = 0; i < lines.length; i++) {
    if (/\bdate\b/i.test(lines[i])) {
      const d = tryParseDate(lines[i]);
      if (d) return d;
      // Date may be on the next line
      if (i + 1 < lines.length) {
        const d2 = tryParseDate(lines[i + 1]);
        if (d2) return d2;
      }
    }
  }
  // Priority 2: scan the whole text
  return tryParseDate(text);
}

/** Parse a numeric token such as 1,234.56 / 1.234,56 / 12,50 into cents. */
export function parseMoneyToken(token: string): number | null {
  let t = token.replace(/[^\d.,-]/g, "").replace(/-/g, "");
  if (!/\d/.test(t)) return null;
  const lastDot = t.lastIndexOf(".");
  const lastComma = t.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    if (lastComma > lastDot) {
      // 1.234,56 European
      t = t.replace(/\./g, "").replace(",", ".");
    } else {
      // 1,234.56
      t = t.replace(/,/g, "");
    }
  } else if (lastComma >= 0) {
    const decimals = t.length - lastComma - 1;
    const commas = (t.match(/,/g) ?? []).length;
    if (commas === 1 && decimals > 0 && decimals <= 2) t = t.replace(",", ".");
    else t = t.replace(/,/g, "");
  } else if (lastDot >= 0) {
    const dots = (t.match(/\./g) ?? []).length;
    const decimals = t.length - lastDot - 1;
    if (dots > 1 || decimals === 3) t = t.replace(/\./g, "");
  }
  const value = Number(t);
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 100);
}

const MONEY_RE = /(?:\b(?:R|ZAR|USD|\$|€|£|KSh|KES|NGN|GH₵|GHS|AUD|CAD|EUR)\s*)?(\d{1,3}(?:[ ,.]\d{3})*(?:[.,]\d{1,2})?|\d+[.,]\d{1,2}|\d+)\b/g;

function moneyCandidates(line: string): number[] {
  const out: number[] = [];
  for (const m of line.matchAll(MONEY_RE)) {
    const cents = parseMoneyToken(m[1]);
    if (cents !== null && cents > 0 && cents < 100_000_000) out.push(cents);
  }
  return out;
}

/** Find the total amount in cents. Falls back to the largest amount-like value.
 *  Prefers amounts on or just after a line containing "total" (or "total (incl)"). */
const STRICT_TOTAL_RE = /\b(grand\s*total|total\s*(due|amount|incl|inc|payable)|amount\s*due|balance\s*due)\b/i;

export function parseAmountCents(text: string): number | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const allHits: number[] = [];
  const totalHits: number[] = [];   // generic "total" lines
  const strictHits: number[] = [];  // "grand total" / "total (incl)" / "amount due"

  function moneyPick(line: string, fallbackLine?: string): number | undefined {
    const matches = [...line.matchAll(MONEY_RE)];
    const parsed = matches
      .map((m) => ({ raw: m[0], cents: parseMoneyToken(m[1]) }))
      .filter((p) => p.cents !== null && p.cents! > 0 && p.cents! < 100_000_000) as { raw: string; cents: number }[];
    // Prefer tokens that look like money (have a decimal point or a currency symbol)
    // over plain integers such as an item count printed on the same row.
    const moneyish = parsed.filter((p) => /[.,]\d{1,2}\b/.test(p.raw) || /[R$€£]/.test(p.raw));
    const pool = moneyish.length ? moneyish : parsed;
    if (pool.length) return pool[pool.length - 1].cents;
    if (fallbackLine) {
      const fb = moneyCandidates(fallbackLine);
      if (fb.length) return fb[fb.length - 1];
    }
    return undefined;
  }

  for (let i = 0; i < lines.length; i++) {
    // Drop bracketed reference tokens like [12] (and other bracket styles) so they are not read as money.
    const line = lines[i]
      .replace(/\[[^\]]*\]/g, " ")
      .replace(/\[\s*[^\]]*\s*\]/g, " ")
      .replace(/\([^)]*\)/g, " ")
      .replace(/\{[^}]*\}/g, " ");
    // Also strip any remaining bracket-adjacent numbers that look like reference codes.
    const cleanedLine = line.replace(/\b\d{1,3}\b(?=\s*\])/g, " ");
    const vals = moneyCandidates(cleanedLine);
    if (vals.length) allHits.push(...vals);
    if (!/\btotal\b/i.test(line) || /\b(sub\s*total|subtotal|vat|tax)\b/i.test(line)) continue;
    // A row like "Total items 12" is an item count, not the money total.
    if (/\btotal\s*(items?|qty|quantity|units?|pcs|pieces?|articles?)\b/i.test(line)) continue;
    const pick = moneyPick(line, i + 1 < lines.length ? lines[i + 1] : undefined);
    if (pick === undefined) continue;
    (STRICT_TOTAL_RE.test(line) ? strictHits : totalHits).push(pick);
  }

  const chosen = strictHits.length ? strictHits : totalHits;
  if (chosen.length) return chosen[chosen.length - 1];
  if (!allHits.length) return null;
  return Math.max(...allHits);
}

const SUPPLIER_KEYWORDS = /\b(pty|inc|ltd|llc|limited|trading|stores|shop|market|pharmacy|clinic|garage|restaurant|cafe|hotel|services|suppliers|auto|electronics|hardware|fuel|petrol|shell|engen|bp|sasol|pick n pay|woolworths|spar|dis-?chem|checkers)\b/i;
const keywordRe = SUPPLIER_KEYWORDS;

const SUPPLIER_STOP = /(tax invoice|invoice|receipt|thank you|welcome|www\.|https?:|\.com|\.co\.|\.net|@|tel[: ]|phone|fax|vat (no|reg|nr)|reg(istration)? (no|nr)|till|slip|order|time|cashier|server|table|customer|client|subtotal|amount|balance|cash|change|card|paid|bank|account|vat|tax|street|road|avenue|ave|drive|lane|blvd|suite|floor|building|centre|center|mall|city|province|state|country)/i;

/** Learn from processed slips: try to match an account by number or description parts found in the OCR text. */
export function learnAccountFromText(rawText: string, accounts?: { number: string; name: string }[]): string | null {
  const lower = rawText.toLowerCase();
  if (accounts && accounts.length) {
    for (const acc of accounts) {
      if (acc.number && lower.includes(acc.number.toLowerCase())) return acc.number;
      const nameParts = acc.name.toLowerCase().split(/[^a-z0-9]+/).filter((p) => p.length >= 4);
      for (const part of nameParts) {
        if (lower.includes(part)) return acc.number;
      }
    }
  }
  // Fallback keyword hints
  if (/shell|fuel|petrol|gas/.test(lower)) return "acc-6100"; // Motor Vehicle - Fuel
  if (/office|stationery|printing/.test(lower)) return "acc-6200"; // Office Supplies
  if (/travel|hotel|accommodation/.test(lower)) return "acc-6010"; // Travel - Accommodation
  return null;
}

/** Pick the most likely supplier name, preferring early lines with letters. */
export function parseSupplier(text: string): string {
      const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/[|*_~`]+/g, " ").replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const scored: { name: string; score: number }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length < 3 || line.length > 60) continue;
    const letters = (line.match(/[A-Za-z]/g) ?? []).length;
    const digits = (line.match(/\d/g) ?? []).length;
    if (letters < 3 || letters < digits) continue;
    if (SUPPLIER_STOP.test(line)) continue;
    if (/^[\d\s.,:/-]+$/.test(line)) continue;
    if (/\b(street|road|avenue|ave|drive|lane|blvd|suite|floor|building|centre|center|mall|city|province|state|country|\d{4,})\b/i.test(line)) continue;
    const words = line.split(/\s+/).length;
    if (words > 8) continue;
    let score = letters;
    score += Math.max(0, 10 - i) * 2;
    if (line === line.toUpperCase()) score += 4;
    if (keywordRe.test(line)) score += 20;
    scored.push({ name: line, score });
  }
  if (!scored.length) return "Unknown supplier";
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0].name;
  if (best === best.toUpperCase()) {
    return best.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return best;
}



/** Pull a transaction-number-like token from text. Skips dates, times and money. */
function txnTokenFrom(s: string, minDigits = 2): string | null {
  for (const m of s.matchAll(/[A-Za-z0-9][A-Za-z0-9/-]{1,}/g)) {
    const t = m[0];
    const idx = m.index ?? 0;
    const end = idx + t.length;
    const before = s.slice(Math.max(0, idx - 3), idx);
    const after = s.slice(end, end + 4);
    const digits = (t.match(/\d/g) ?? []).length;
    if (digits < minDigits) continue;
    if (/^(r|zar|usd|eur|gbp)$/i.test(t)) continue;
    if (/[R$€£]\s*$/i.test(before)) continue;
    if (/^[.,]\d{2}\b/.test(after)) continue;
    if (/^\d{1,2}:\d{2}$/.test(t)) continue;
    if (/\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(t)) continue;
    if (/^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/.test(t)) continue;
    return t.toUpperCase();
  }
  return null;
}

/** Find the transaction number printed near TXN or "transaction number".
 *  Usually at the bottom of the slip. Returns null when none is found. */
export function parseTransactionNumber(text: string): string | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/[|]/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);

  // A line counts as a transaction-number label when it names one of these
  // concepts AND either carries a digit or a number marker (no, #, :).
  const isLabel = (line: string) =>
    /\b(txn|transaction|trans(?:action)?|receipt|invoice|slip|doc(?:ument)?|ref(?:erence)?|checkers)\b/i.test(line) &&
    (/\d/.test(line) || /\b(no|nr|number|#|:)\b/i.test(line));

  // 1. Labelled occurrence: value on the same line or the line below.
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!isLabel(line)) continue;
    // Prefer a token that appears after the label word.
    const labelMatch = line.match(/\b(txn|transaction|trans|receipt|invoice|slip|doc(?:ument)?|ref(?:erence)?)\b/i);
    const after = labelMatch ? line.slice(labelMatch.index! + labelMatch[0].length) : line;
    const sameTok = txnTokenFrom(after, 2);
    if (sameTok) return sameTok;
    if (i + 1 < lines.length && lines[i + 1].length <= 40) {
      const nextTok = txnTokenFrom(lines[i + 1], 2);
      if (nextTok) return nextTok;
    }
  }

  // 2. Fallback: a short code-like token on one of the last few lines.
  const tail = lines.slice(-8);
  for (let i = tail.length - 1; i >= 0; i--) {
    const tok = txnTokenFrom(tail[i], 3);
    if (tok) return tok;
  }
  // 3. Checkers-specific: look for a numeric code near the bottom after a line with "slip" or "receipt".
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 12); i--) {
    if (/\b(slip|receipt|txn|transaction)\b/i.test(lines[i])) {
      const next = i + 1 < lines.length ? lines[i + 1] : "";
      const tok = txnTokenFrom(next, 2) ?? txnTokenFrom(lines[i], 2);
      if (tok) return tok;
    }
  }
  return null;
}

export interface ParsedSlipFull extends ParsedSlip {
  rawText: string;
  supplierKey: string;
  transactionNumber: string;
}

export function parseSlip(rawText: string, fallbackDate: string = todayIso()): ParsedSlipFull {
  const text = rawText.replace(/\u00a0/g, " ");
  const supplier = parseSupplier(text);
  const date = parseDate(text) ?? fallbackDate;
  const amountCents = parseAmountCents(text) ?? 0;
  const transactionNumber = parseTransactionNumber(text) ?? "";
  return { supplier, supplierKey: supplierKey(supplier), date, amountCents, rawText, transactionNumber };
}

export function formatMoney(cents: number, currency = "ZAR"): string {
  return new Intl.NumberFormat("en-ZA", { style: "currency", currency, minimumFractionDigits: 2 }).format(cents / 100);
}

/** Format an ISO date (YYYY-MM-DD) as dd/mm/yyyy for display. */
export function formatDateDDMMYYYY(iso: string): string {
  if (!iso) return "";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function monthLabel(ym: string): string {
  if (!/^\d{4}-\d{2}$/.test(ym)) return ym;
  const [y, m] = ym.split("-");
  const d = new Date(Number(y), Number(m) - 1, 1);
  return d.toLocaleDateString("en-ZA", { month: "short", year: "numeric" });
}
