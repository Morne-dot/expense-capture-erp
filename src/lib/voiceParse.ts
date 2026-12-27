/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

import { todayIso, tryParseDate, parseMoneyToken } from "./parse";
import { findAccountByQuery } from "./accounts";
import type { ExpenseAccount } from "./types";

export interface VoiceCommand {
  action: "add" | "unknown";
  supplier: string;
  date: string; // YYYY-MM-DD, defaults to today
  amountCents: number;
  transactionNumber: string;
  accountNumber: string;
  contraAccount: string;
  missing: string[];
}

function clean(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function findSupplier(t: string): string {
  // "from X", "supplier X", "slip from X"
  const stop = "(?:for|on|amount|total|transaction|txn|trans|account|allocated|to|date|today|todays|yesterday)";
  let m = t.match(new RegExp(`(?:from|supplier)\\s+([a-z][a-z0-9&' -]*?)(?=\\s+${stop}\\b|$)`, "i"));
  if (m) return clean(m[1]);
  // "add a slip from X for ..."
  m = t.match(new RegExp(`slip\\s+(?:from\\s+)?([a-z][a-z0-9&' -]*?)(?=\\s+${stop}\\b|$)`, "i"));
  if (m) return clean(m[1]);
  return "";
}

function findAmount(t: string): number {
  // "amount of R 123.45" / "amount R123" / "amount of 123"
  let m = t.match(/amount\s*(?:of)?\s*R?\s*([0-9][0-9.,]*)/i);
  if (m) {
    const cents = parseMoneyToken(m[1].replace(/\s/g, ""));
    if (cents && cents > 0) return cents;
  }
  // "R 123.45" / "R123"
  m = t.match(/\bR\s*([0-9][0-9.,]*)/i);
  if (m) {
    const cents = parseMoneyToken(m[1]);
    if (cents && cents > 0) return cents;
  }
  // "for 123 rand"
  m = t.match(/([0-9][0-9.,]*)\s*rand/i);
  if (m) {
    const cents = parseMoneyToken(m[1]);
    if (cents && cents > 0) return cents;
  }
  return 0;
}

function findDate(t: string): string {
  const low = t.toLowerCase();
  if (/\btoday(?:'s)?\b/.test(low) || /todays date/.test(low)) return todayIso();
  if (/\byesterday\b/.test(low)) {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return todayIso(d);
  }
  // try whole transcript
  const d = tryParseDate(t);
  if (d) return d;
  // "date 2026-..." already covered by tryParseDate
  // "for date X"
  const m = t.match(/date\s+([0-9][0-9./-]*(?:\s+[A-Za-z]{3,9}\s+[0-9]{2,4})?)/i);
  if (m) {
    const dd = tryParseDate(m[1]);
    if (dd) return dd;
  }
  return todayIso();
}

function findTransactionNumber(t: string): string {
  // Look for a label followed by a code-like token that contains a digit.
  const re = /(?:transaction|txn|trans|receipt|invoice|ref(?:erence)?)\s*(?:number|no|nr|#|:)?\s*[:#]?\s*([A-Za-z0-9][A-Za-z0-9/-]{1,})/gi;
  for (const m of t.matchAll(re)) {
    const tok = m[1];
    if (/^(allocated|today|account|for|on|to|date|amount|total|from)$/i.test(tok)) continue;
    if (!/\d/.test(tok)) continue;
    return tok.toUpperCase();
  }
  return "";
}

function findAccountNumber(t: string, accounts: ExpenseAccount[] = []): string {
  // First try explicit numeric account number in the sentence.
  let m = t.match(/allocated\s+to\s+([0-9]{3,6})/i);
  if (m) return m[1];
  m = t.match(/account\s*(?:number|no|nr)?\s*[:#]?\s*([0-9]{3,6})/i);
  if (m) return m[1];
  m = t.match(/to\s+([0-9]{3,6})\s*account/i);
  if (m) return m[1];
  m = t.match(/\bto\s+([0-9]{3,6})\b/i);
  if (m) return m[1];

  // Contra account shortcuts.
  m = t.match(/\bpett(?:y|cash)?\b/i);
  if (m) return "petty_cash";
  m = t.match(/\bcredit\s+card\b/i);
  if (m) return "credit_card";
  m = t.match(/\beft\b/i);
  if (m) return "eft";

  // Otherwise match by a part of the account description/name.
  // e.g. "allocated to fuel account" -> Motor Vehicle - Fuel (6100)
  const descMatch = t.match(/(?:allocated\s+to|account)\s+([a-z][a-z0-9&' -]*?)(?=\s+(?:account|for|on|date|today|amount|transaction|txn|trans)\b|$)/i);
  if (descMatch && accounts.length) {
    const acc = findAccountByQuery(accounts, descMatch[1].trim());
    if (acc) return acc.number;
  }
  // Try matching any word in the sentence against account descriptions.
  if (accounts.length) {
    const words = t.toLowerCase().split(/\s+/);
    for (const w of words) {
      if (w.length < 3) continue;
      const acc = findAccountByQuery(accounts, w);
      if (acc) return acc.number;
    }
  }
  return "";
}

export function parseVoiceCommand(transcript: string, accounts: ExpenseAccount[] = []): VoiceCommand {
  const t = clean(transcript);
  const low = t.toLowerCase();
  const action: VoiceCommand["action"] =
    /\b(add|create|new|capture|enter)\b/.test(low) || /\bslip\b/.test(low) ? "add" : "unknown";

  const supplier = findSupplier(t);
  const date = findDate(t);
  const amountCents = findAmount(t);
  const transactionNumber = findTransactionNumber(t);
  const accountNumber = findAccountNumber(t, accounts);
  // Contra account detection
  let contraAccount = "";
  if (/\bpett(?:y|cash)?\b/i.test(t)) contraAccount = "petty_cash";
  else if (/\bcredit\s+card\b/i.test(t)) contraAccount = "credit_card";
  else if (/\beft\b/i.test(t)) contraAccount = "eft";

  const missing: string[] = [];
  if (!supplier) missing.push("supplier");
  if (!amountCents) missing.push("amount");
  if (!accountNumber) missing.push("account number");

  return { action, supplier, date, amountCents, transactionNumber, accountNumber, contraAccount, missing };
}