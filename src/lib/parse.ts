export interface ParsedSlip {
  supplier: string;
  date: string;
  amountCents: number;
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

/** Find a receipt date in OCR text. Returns YYYY-MM-DD or null. */
export function parseDate(text: string): string | null {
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

/** Find the total amount in cents. Falls back to the largest amount-like value. */
export function parseAmountCents(text: string): number | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const strong = /(grand\s*total|total\s*(due|amount|incl|inc|payable)?|amount\s*due|balance\s*due|amount\s*paid|paid\s*in\s*total|total)\b/i;
  const weak = /\b(sub\s*total|subtotal|vat|tax|cash|change|tendered|discount|saving)\b/i;
  const strongHits: number[] = [];
  const allHits: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const vals = moneyCandidates(line);
    if (!vals.length) continue;
    allHits.push(...vals);
    if (strong.test(line) && !weak.test(line)) {
      strongHits.push(vals[vals.length - 1]);
    } else if (strong.test(line)) {
      strongHits.push(vals[vals.length - 1]);
      // A total may be on the next line.
    } else if (i > 0 && /^\s*total\b/i.test(lines[i - 1])) {
      strongHits.push(vals[vals.length - 1]);
    }
  }
  if (strongHits.length) return strongHits[strongHits.length - 1];
  if (!allHits.length) return null;
  return Math.max(...allHits);
}

const SUPPLIER_STOP = /(tax invoice|invoice|receipt|thank you|welcome|www\.|https?:|\.com|\.co\.|\.net|@|tel[: ]|phone|fax|vat (no|reg|nr)|reg(istration)? (no|nr)|till|slip|order|date|time|cashier|server|table|customer|client|total|subtotal|amount|balance|cash|change|card|paid|bank|account|vat|tax)/i;

/** Learn from processed slips: if OCR text contains "shell" → motor vehicle petrol account */
export function learnAccountFromText(rawText: string): string | null {
  const lower = rawText.toLowerCase();
  if (/shell/.test(lower)) {
    return "acc-6100"; // Motor Vehicle - Fuel
  }
  return null;
}

/** Pick the most likely supplier name, preferring early lines with letters. */
export function parseSupplier(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/[|*_~`]+/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const scored: { name: string; score: number }[] = [];
  for (let i = 0; i < Math.min(lines.length, 12); i++) {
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
    score += Math.max(0, 10 - i) * 4;
    if (line === line.toUpperCase()) score += 4;
    if (/\b(pty|inc|ltd|llc|limited|trading|stores|shop|market|pharmacy|clinic|garage|restaurant|cafe|hotel|services|suppliers|auto|electronics|hardware|fuel|petrol|shell|engen|bp|sasol|pick n pay|woolworths|checkers|spar|dis-?chem)\b/i.test(line)) score += 12;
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

export interface ParsedSlipFull extends ParsedSlip {
  rawText: string;
  supplierKey: string;
}

export function parseSlip(rawText: string, fallbackDate: string = todayIso()): ParsedSlipFull {
  const text = rawText.replace(/\u00a0/g, " ");
  const supplier = parseSupplier(text);
  const date = parseDate(text) ?? fallbackDate;
  const amountCents = parseAmountCents(text) ?? 0;
  return { supplier, supplierKey: supplierKey(supplier), date, amountCents, rawText };
}

export function formatMoney(cents: number, currency = "ZAR"): string {
  return new Intl.NumberFormat("en-ZA", { style: "currency", currency, minimumFractionDigits: 2 }).format(cents / 100);
}

export function monthLabel(ym: string): string {
  if (!/^\d{4}-\d{2}$/.test(ym)) return ym;
  const [y, m] = ym.split("-");
  const d = new Date(Number(y), Number(m) - 1, 1);
  return d.toLocaleDateString("en-ZA", { month: "short", year: "numeric" });
}
