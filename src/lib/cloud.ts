/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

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

interface ApiResult {
  ok: boolean;
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
}

function baseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return bytesToBase64(bytes);
}

async function readError(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: string };
    return data.error || `Request failed (${res.status}).`;
  } catch {
    return `Request failed (${res.status}).`;
  }
}

// ---------- Encrypted session (ECDH P-256 + HKDF + AES-256-GCM) ----------

const HKDF_INFO = "expense-capture-sync-v1";

interface HandshakeSession {
  base: string;
  sessionId: string;
  key: CryptoKey;
  expiresAt: number;
}

let activeSession: HandshakeSession | null = null;
let handshakeInFlight: { base: string; promise: Promise<HandshakeSession> } | null = null;

async function doHandshake(base: string): Promise<HandshakeSession> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("This device cannot open an encrypted link (no Web Crypto support).");

  const keyPair = (await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const clientJwk = await subtle.exportKey("jwk", keyPair.publicKey);

  const res = await fetch(`${base}/api/handshake`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientPublicKey: clientJwk }),
  });
  if (!res.ok) throw new Error(await readError(res));
  const data = (await res.json()) as {
    ok: boolean;
    sessionId: string;
    salt: string;
    serverPublicKey: JsonWebKey;
    expiresAt: number;
    error?: string;
  };
  if (!data.ok || !data.sessionId) throw new Error(data.error || "Handshake failed.");

  const serverPublic = await subtle.importKey("jwk", data.serverPublicKey, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const sharedBits = await subtle.deriveBits({ name: "ECDH", public: serverPublic }, keyPair.privateKey, 256);
  const hkdfKey = await subtle.importKey("raw", sharedBits, "HKDF", false, ["deriveKey"]);
  const salt = base64ToBytes(data.salt);
  const key = await subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: new TextEncoder().encode(HKDF_INFO) },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );

  const session: HandshakeSession = {
    base,
    sessionId: data.sessionId,
    key,
    expiresAt: typeof data.expiresAt === "number" ? data.expiresAt : Date.now() + 25 * 60 * 1000,
  };
  activeSession = session;
  return session;
}

async function getSession(url: string): Promise<HandshakeSession> {
  const base = baseUrl(url);
  const now = Date.now();
  if (activeSession && activeSession.base === base && activeSession.expiresAt - 60000 > now) {
    return activeSession;
  }
  if (handshakeInFlight && handshakeInFlight.base === base) return handshakeInFlight.promise;
  const promise = doHandshake(base).finally(() => {
    if (handshakeInFlight && handshakeInFlight.promise === promise) handshakeInFlight = null;
  });
  handshakeInFlight = { base, promise };
  return promise;
}

async function encryptBody(key: CryptoKey, value: unknown): Promise<string> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(value));
  const cipher = await globalThis.crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain);
  return JSON.stringify({ iv: bytesToBase64(iv), data: bytesToBase64(new Uint8Array(cipher)) });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function decryptBody(key: CryptoKey, envelope: { iv: string; data: string }): Promise<any> {
  const iv = base64ToBytes(envelope.iv);
  const data = base64ToBytes(envelope.data);
  const plain = await globalThis.crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
  return JSON.parse(new TextDecoder().decode(plain));
}

async function apiCall(
  url: string,
  path: string,
  opts: { method?: string; body?: unknown; token?: string } = {},
): Promise<ApiResult> {
  const base = baseUrl(url);
  for (let attempt = 0; attempt < 2; attempt++) {
    const session = await getSession(url);
    const headers: Record<string, string> = { "X-Session-Id": session.sessionId };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    let bodyText: string | undefined;
    if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
      headers["X-Encrypted"] = "1";
      bodyText = await encryptBody(session.key, opts.body);
    }
    const res = await fetch(`${base}${path}`, {
      method: opts.method || (opts.body !== undefined ? "POST" : "GET"),
      headers,
      body: bodyText,
    });

    const isEncrypted = res.headers.get("x-encrypted") === "1";
    if (!isEncrypted) {
      const data = await res.json().catch(() => ({}));
      if (res.status === 401 && data?.code === "HANDSHAKE_REQUIRED") {
        activeSession = null;
        continue;
      }
      return { ok: res.ok, status: res.status, data };
    }

    const envelope = (await res.json()) as { iv: string; data: string };
    try {
      const data = await decryptBody(session.key, envelope);
      return { ok: res.ok, status: res.status, data };
    } catch {
      // The session key no longer matches (for example after a server restart). Handshake again.
      activeSession = null;
    }
  }
  throw new Error("Could not establish an encrypted link with the server.");
}

async function authCall(url: string, path: string, body: Record<string, unknown>): Promise<CloudAuthResult> {
  const result = await apiCall(url, path, { body });
  if (!result.ok || !result.data?.ok) {
    throw new Error(result.data?.error || "Cloud sign-in failed.");
  }
  return { token: result.data.token, user: result.data.user } as CloudAuthResult;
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

export async function syncNow(
  cloud: CloudConfig,
  local: { slips: SlipRecord[]; tombstones: Tombstone[]; fileKeys: string[] },
  io: SyncIO,
  options: SyncOptions = { lastSyncAt: null, lastPushAt: null },
): Promise<SyncOutcome> {
  const pushStartedAt = new Date().toISOString();

  // Differential push: only records changed since the last successful push.
  const changedSlips = options.lastPushAt
    ? local.slips.filter((s) => (s.updatedAt || "") > options.lastPushAt!)
    : local.slips;
  const changedTombstones = options.lastPushAt
    ? local.tombstones.filter((t) => t.updatedAt > options.lastPushAt!)
    : local.tombstones;
  const deletedFileKeys = changedTombstones.flatMap((t) => [`original:${t.id}`, `filed:${t.id}`]);

  const result = await apiCall(cloud.url, "/api/sync", {
    token: cloud.token,
    body: {
      since: options.lastSyncAt,
      slips: changedSlips,
      tombstones: changedTombstones,
      fileKeys: local.fileKeys,
      deletedFileKeys,
    },
  });
  if (!result.ok || !result.data?.ok) throw new Error(result.data?.error || "Cloud sync failed.");
  const data = result.data as SyncResponse;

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
    const up = await apiCall(cloud.url, "/api/files", {
      token: cloud.token,
      body: {
        key,
        mime: blob.type || "application/octet-stream",
        base64: await blobToBase64(blob),
      },
    });
    if (!up.ok || !up.data?.ok) throw new Error(up.data?.error || "File upload failed.");
    uploaded++;
  }

  // Download only files that changed on the server and are not on this device.
  for (const f of data.files || []) {
    const existing = await io.getFile(f.key).catch(() => null);
    if (existing) continue;
    const dl = await apiCall(cloud.url, `/api/files/${encodeURIComponent(f.key)}`, { token: cloud.token });
    if (!dl.ok || !dl.data?.ok) continue;
    const bytes = base64ToBytes(String(dl.data.base64 || ""));
    const blob = new Blob([bytes], { type: String(dl.data.mime || f.mime || "application/octet-stream") });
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
