/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

import type { ExpenseAccount } from "./types";

export const STANDARD_ACCOUNTS: ExpenseAccount[] = [
  { id: "acc-5000", number: "5000", name: "Cost of Sales - Materials", active: true },
  { id: "acc-5100", number: "5100", name: "Subcontractors", active: true },
  { id: "acc-6000", number: "6000", name: "Travel - Local", active: true },
  { id: "acc-6010", number: "6010", name: "Travel - Accommodation", active: true },
  { id: "acc-6020", number: "6020", name: "Meals and Entertainment", active: true },
  { id: "acc-6100", number: "6100", name: "Motor Vehicle - Fuel", active: true },
  { id: "acc-6110", number: "6110", name: "Motor Vehicle - Repairs", active: true },
  { id: "acc-6200", number: "6200", name: "Office Supplies", active: true },
  { id: "acc-6210", number: "6210", name: "Computer and Software", active: true },
  { id: "acc-6220", number: "6220", name: "Telephone and Internet", active: true },
  { id: "acc-6300", number: "6300", name: "Rent", active: true },
  { id: "acc-6310", number: "6310", name: "Electricity and Water", active: true },
  { id: "acc-6400", number: "6400", name: "Repairs and Maintenance", active: true },
  { id: "acc-6500", number: "6500", name: "Professional Fees", active: true },
  { id: "acc-6600", number: "6600", name: "Bank Charges", active: true },
  { id: "acc-6700", number: "6700", name: "Fuel and Gas", active: true },
  { id: "acc-6800", number: "6800", name: "Printing and Stationery", active: true },
  { id: "acc-6900", number: "6900", name: "Cleaning", active: true },
  { id: "acc-7000", number: "7000", name: "Marketing", active: true },
  { id: "acc-8000", number: "8000", name: "General Expenses", active: true },
];

export function findAccount(accounts: ExpenseAccount[], number: string): ExpenseAccount | undefined {
  // First try exact number match
  const exact = accounts.find((a) => a.number === number);
  if (exact) return exact;
  // Fall back to partial name/description match (case-insensitive)
  const lower = number.toLowerCase();
  return accounts.find((a) => a.name.toLowerCase().includes(lower) || a.number.toLowerCase().includes(lower));
}

export function formatAccount(a: Pick<ExpenseAccount, "number" | "name">): string {
  return `${a.number} - ${a.name}`;
}

/** Find accounts whose number or description (name) contains the query (case-insensitive). */
export function searchAccounts(accounts: ExpenseAccount[], query: string): ExpenseAccount[] {
  const q = query.trim().toLowerCase();
  if (!q) return accounts.filter((a) => a.active);
  return accounts.filter(
    (a) => a.active && (a.number.toLowerCase().includes(q) || a.name.toLowerCase().includes(q)),
  );
}

/** Find one account by number or by a part of its description/name (case-insensitive). */
export function findAccountByQuery(accounts: ExpenseAccount[], query: string): ExpenseAccount | undefined {
  const q = query.trim().toLowerCase();
  if (!q) return undefined;
  // Exact number match first
  const exact = accounts.find((a) => a.number.toLowerCase() === q);
  if (exact) return exact;
  // Then partial number or description match
  return accounts.find((a) => a.number.toLowerCase().includes(q) || a.name.toLowerCase().includes(q));
}
