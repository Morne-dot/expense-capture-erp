/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

const DB_NAME = "expense-erp-files";
const STORE = "files";

// IndexedDB can be blocked (private mode or a restricted preview frame). Keep files in memory then.
const memory = new Map<string, Blob>();
let idbBlocked = false;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (idbBlocked || typeof indexedDB === "undefined") {
      idbBlocked = true;
      reject(new Error("File storage is not available here"));
      return;
    }
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, 1);
    } catch (err) {
      idbBlocked = true;
      reject(err);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      idbBlocked = true;
      reject(req.error ?? new Error("Could not open file store"));
    };
  });
}

export async function putFile(key: string, blob: Blob): Promise<void> {
  memory.set(key, blob);
  if (idbBlocked) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(blob, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Could not save file"));
    });
    db.close();
  } catch {
    idbBlocked = true;
  }
}

export async function getFile(key: string): Promise<Blob | null> {
  if (!idbBlocked) {
    try {
      const db = await openDb();
      const blob = await new Promise<Blob | null>((resolve, reject) => {
        const tx = db.transaction(STORE, "readonly");
        const req = tx.objectStore(STORE).get(key);
        req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
        req.onerror = () => reject(req.error ?? new Error("Could not read file"));
      });
      db.close();
      if (blob) return blob;
    } catch {
      idbBlocked = true;
    }
  }
  return memory.get(key) ?? null;
}

export async function deleteFile(key: string): Promise<void> {
  memory.delete(key);
  if (idbBlocked) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Could not delete file"));
    });
    db.close();
  } catch {
    idbBlocked = true;
  }
}
