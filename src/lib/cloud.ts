import type { CloudConfig, SlipRecord, Tombstone } from "./types";

export interface CloudUser {
  id: string;
  email: string;
  name: string;
}

export interface CloudAuthResult {
  token: string;
  user: CloudUser;
}

export interface SyncIO {
  getFile(key: string): Promise<Blob | null>;
  putFile(key: string, blob: Blob): Promise<void>;
  deleteFile(key: string): Promise<void>;
}

export interface SyncOutcome {
  slips: SlipRecord[];
  tombstones: Tombstone[];
  uploaded: number;
  downloaded: number;
  serverTime: string;
  pushStartedAt: string;
}

export interface SyncOptions {
  lastSyncAt: string | null;
  lastPushAt: string | null;
}

interface SyncResponse {
  ok: boolean;
  error?: string;
  serverTime: string;
  slips: SlipRecord[];
  tombstones: Tombstone[];
  files: { key: string; mime: string }[];
  missingFiles: string[];
}

function baseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

async function readError(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    return data.error || `Request failed (${res.status}).`;
  } catch {
    return `Request failed (${res.status}).`;
  }
}

async function authCall(url: string, path: string, body: Record<string, unknown>): Promise<CloudAuthResult> {
  const res = await fetch(`${baseUrl(url)}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await readError(res));
  const data = (await res.json()) as { ok: boolean; token: string; user: CloudUser; error?: string };
  if (!data.ok || !data.token) throw new Error(data.error || "Cloud sign-in failed.");
  return { token: data.token, user: data.user };
}

export function cloudRegister(url: string, email: string, name: string, password: string): Promise<CloudAuthResult> {
  return authCall(url, "/api/register", { email, name, password });
}

export function cloudLogin(url: string, email: string, password: string): Promise<CloudAuthResult> {
  return authCall(url, "/api/login", { email, password });
}

export function slipFileKeys(slip: { id: string; filedFileName?: string }): string[] {
  const keys = [`original:${slip.id}`];
  if (slip.filedFileName) keys.push(`filed:${slip.id}`);
  return keys;
}

export function allFileKeys(slips: SlipRecord[]): string[] {
  return slips.flatMap((s) => slipFileKeys(s));
}

export function mergeTombstones(a: Tombstone[], b: Tombstone[]): Tombstone[] {
  const map = new Map<string, string>();
  for (const t of [...a, ...b]) {
    if (!t || typeof t.id !== "string") continue;
    const prev = map.get(t.id);
    if (!prev || t.updatedAt > prev) map.set(t.id, t.updatedAt);
  }
  return Array.from(map, ([id, updatedAt]) => ({ id, updatedAt }));
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function syncNow(
  cloud: CloudConfig,
  local: { slips: SlipRecord[]; tombstones: Tombstone[]; fileKeys: string[] },
  io: SyncIO,
  options: SyncOptions = { lastSyncAt: null, lastPushAt: null },
): Promise<SyncOutcome> {
  const base = baseUrl(cloud.url);
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${cloud.token}` };
  const pushStartedAt = new Date().toISOString();

  // Differential push: only records changed since the last successful push.
  const changedSlips = options.lastPushAt
    ? local.slips.filter((s) => (s.updatedAt || "") > options.lastPushAt!)
    : local.slips;
  const changedTombstones = options.lastPushAt
    ? local.tombstones.filter((t) => t.updatedAt > options.lastPushAt!)
    : local.tombstones;
  const deletedFileKeys = changedTombstones.flatMap((t) => [`original:${t.id}`, `filed:${t.id}`]);

  const res = await fetch(`${base}/api/sync`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      since: options.lastSyncAt,
      slips: changedSlips,
      tombstones: changedTombstones,
      fileKeys: local.fileKeys,
      deletedFileKeys,
    }),
  });
  if (!res.ok) throw new Error(await readError(res));
  const data = (await res.json()) as SyncResponse;
  if (!data.ok) throw new Error(data.error || "Cloud sync failed.");

  const tombstones = mergeTombstones(local.tombstones, data.tombstones || []);
  const tombMap = new Map(tombstones.map((t) => [t.id, t.updatedAt]));

  const slipMap = new Map<string, SlipRecord>();
  for (const s of local.slips) slipMap.set(s.id, s);
  for (const s of data.slips || []) {
    const prev = slipMap.get(s.id);
    if (!prev || (s.updatedAt || "") > (prev.updatedAt || "")) slipMap.set(s.id, s);
  }
  const mergedSlips: SlipRecord[] = [];
  for (const s of slipMap.values()) {
    const tomb = tombMap.get(s.id);
    if (tomb && tomb >= (s.updatedAt || "")) continue;
    mergedSlips.push(s);
  }

  const mergedIds = new Set(mergedSlips.map((s) => s.id));
  for (const s of local.slips) {
    if (!mergedIds.has(s.id)) {
      await io.deleteFile(`original:${s.id}`).catch(() => undefined);
      await io.deleteFile(`filed:${s.id}`).catch(() => undefined);
    }
  }

  let uploaded = 0;
  let downloaded = 0;

  // Upload only the files the server says it is missing.
  for (const key of data.missingFiles || []) {
    const blob = await io.getFile(key);
    if (!blob) continue;
    const body = JSON.stringify({
      key,
      mime: blob.type || "application/octet-stream",
      base64: await blobToBase64(blob),
    });
    const up = await fetch(`${base}/api/files`, { method: "POST", headers, body });
    if (!up.ok) throw new Error(await readError(up));
    uploaded++;
  }

  // Download only files that changed on the server and are not on this device.
  for (const f of data.files || []) {
    const existing = await io.getFile(f.key).catch(() => null);
    if (existing) continue;
    const dl = await fetch(`${base}/api/files/${encodeURIComponent(f.key)}`, {
      headers: { Authorization: `Bearer ${cloud.token}` },
    });
    if (!dl.ok) continue;
    const blob = await dl.blob();
    await io.putFile(f.key, blob);
    downloaded++;
  }

  return {
    slips: mergedSlips,
    tombstones,
    uploaded,
    downloaded,
    serverTime: data.serverTime,
    pushStartedAt,
  };
}
