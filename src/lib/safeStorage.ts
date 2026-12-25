/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

// localStorage can throw in a restricted preview frame. Keep a memory copy so the app still works.
const memory = new Map<string, string>();

function store(): Storage | null {
  try {
    const s = window.localStorage;
    const probe = "__erp_probe__";
    s.setItem(probe, "1");
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

export function storageGet(key: string): string | null {
  const s = store();
  if (s) {
    try {
      return s.getItem(key);
    } catch {
      // fall through to memory
    }
  }
  return memory.get(key) ?? null;
}

export function storageSet(key: string, value: string): void {
  memory.set(key, value);
  const s = store();
  if (!s) return;
  try {
    s.setItem(key, value);
  } catch {
    // memory copy is kept
  }
}

export function storageRemove(key: string): void {
  memory.delete(key);
  const s = store();
  if (!s) return;
  try {
    s.removeItem(key);
  } catch {
    // memory copy is kept
  }
}
