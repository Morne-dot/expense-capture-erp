/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

// Local machine learning: learns supplier → account mappings from user corrections.
// Stored in localStorage so the app gets smarter over time.

import { storageGet, storageSet } from "./safeStorage";

const LEARN_KEY = "erp.learn.v1";

interface LearnEntry {
  supplierKey: string;
  keywords: string[];
  accountNumber: string;
  count: number;
  lastUsed: string;
}

interface LearnStore {
  entries: LearnEntry[];
}

function loadStore(): LearnStore {
  try {
    const raw = storageGet(LEARN_KEY);
    if (!raw) return { entries: [] };
    const parsed = JSON.parse(raw) as LearnStore;
    if (!Array.isArray(parsed.entries)) return { entries: [] };
    return parsed;
  } catch {
    return { entries: [] };
  }
}

function saveStore(store: LearnStore): void {
  storageSet(LEARN_KEY, JSON.stringify(store));
}

/** Extract keywords from OCR text for matching. */
export function extractKeywords(text: string): string[] {
  const lower = text.toLowerCase();
  // Extract words that are 3+ chars, alphanumeric, not common stop words.
  const stop = new Set(["the", "and", "for", "are", "but", "not", "you", "all", "can", "had", "her", "was", "one", "our", "out", "day", "get", "has", "him", "how", "man", "new", "now", "old", "see", "two", "way", "who", "boy", "did", "its", "let", "put", "say", "she", "too", "use", "vat", "tax", "total", "amount", "date", "cash", "card", "paid", "change", "subtotal", "balance", "invoice", "receipt", "slip"]);
  const words = lower.match(/[a-z0-9]{3,}/g) ?? [];
  const unique = Array.from(new Set(words.filter((w) => !stop.has(w))));
  return unique.slice(0, 20);
}

/** Record a user's account selection for a supplier. */
export function learnAccount(supplier: string, ocrText: string, accountNumber: string): void {
  if (!accountNumber) return;
  const store = loadStore();
  const sKey = supplier.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const keywords = extractKeywords(ocrText);
  const now = new Date().toISOString();

  // Find existing entry with same supplier key.
  const existing = store.entries.find((e) => e.supplierKey === sKey);
  if (existing) {
    existing.accountNumber = accountNumber;
    existing.keywords = Array.from(new Set([...existing.keywords, ...keywords]));
    existing.count += 1;
    existing.lastUsed = now;
  } else {
    store.entries.push({
      supplierKey: sKey,
      keywords,
      accountNumber,
      count: 1,
      lastUsed: now,
    });
  }

  // Cap at 500 entries to prevent unbounded growth.
  if (store.entries.length > 500) {
    store.entries.sort((a, b) => new Date(b.lastUsed).getTime() - new Date(a.lastUsed).getTime());
    store.entries = store.entries.slice(0, 500);
  }

  saveStore(store);
}

/** Predict the best account for a slip based on learned data. */
export function predictAccount(supplier: string, ocrText: string): string | null {
  const store = loadStore();
  if (!store.entries.length) return null;

  const sKey = supplier.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const keywords = extractKeywords(ocrText);

  // Score each entry: exact supplier match = highest, keyword overlap = lower.
  let best: { account: string; score: number } | null = null;

  for (const entry of store.entries) {
    let score = 0;

    // Exact supplier key match.
    if (entry.supplierKey === sKey) {
      score += 100;
    } else if (sKey && entry.supplierKey.includes(sKey)) {
      score += 60;
    } else if (sKey && sKey.includes(entry.supplierKey)) {
      score += 40;
    }

    // Keyword overlap.
    const overlap = keywords.filter((k) => entry.keywords.includes(k)).length;
    score += overlap * 5;

    // Recency boost: recently used entries get a small boost.
    const daysSince = (Date.now() - new Date(entry.lastUsed).getTime()) / (1000 * 60 * 60 * 24);
    if (daysSince < 30) score += 10;
    if (daysSince < 7) score += 10;

    // Frequency boost.
    score += Math.min(entry.count, 20);

    if (score > 0 && (!best || score > best.score)) {
      best = { account: entry.accountNumber, score };
    }
  }

  // Only return prediction if score is meaningful (at least 20).
  if (best && best.score >= 20) {
    return best.account;
  }
  return null;
}

/** Get all learned entries for debugging. */
export function getLearnedEntries(): LearnEntry[] {
  return loadStore().entries;
}

/** Clear all learned data. */
export function clearLearnedData(): void {
  storageSet(LEARN_KEY, JSON.stringify({ entries: [] }));
}