/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 *
 * LAN sync client — connects the Android/web app to the Windows desktop app's
 * SQLite sync server over the local network.
 */

import type { SlipRecord } from "./types";

export interface LanSyncConfig {
  host: string;
  port: number;
  secure?: boolean;
  token?: string;
}

export interface LanSyncFile {
  key: string;
  mime: string;
  data: string; // base64
}

export interface LanSyncTombstone {
  id: string;
  updatedAt: string;
}

const DEFAULT_PORT = 47824;

export function getLanSyncUrl(config: LanSyncConfig): string {
  const host = config.host.replace(/\/+$/, "");
  const port = config.port || DEFAULT_PORT;
  const scheme = config.secure === false ? "http" : "https";
  return `${scheme}://${host}:${port}`;
}

function authHeaders(config: LanSyncConfig, json = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (json) headers["Content-Type"] = "application/json";
  if (config.token) headers["X-Sync-Token"] = config.token;
  return headers;
}

export async function lanSyncHealth(config: LanSyncConfig): Promise<boolean> {
  if (!config.token) return false;
  try {
    const url = `${getLanSyncUrl(config)}/api/sync-health`;
    const res = await fetch(url, { method: "GET", headers: authHeaders(config) });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean };
    return data.ok === true;
  } catch {
    return false;
  }
}

const NO_TOKEN_ERROR = "Set the sync key from the PC Settings first.";
const BAD_TOKEN_ERROR = "Sync key is missing or wrong. Copy it from the PC Settings and paste it here.";

export async function lanSyncSend(
  config: LanSyncConfig,
  slips: SlipRecord[],
  tombstones: LanSyncTombstone[],
  files?: LanSyncFile[],
): Promise<{ ok: boolean; received: number; deleted: number; filesReceived: number; error?: string }> {
  if (!config.token) {
    return { ok: false, received: 0, deleted: 0, filesReceived: 0, error: NO_TOKEN_ERROR };
  }
  try {
    const url = `${getLanSyncUrl(config)}/api/sync-receive`;
    const res = await fetch(url, {
      method: "POST",
      headers: authHeaders(config, true),
      body: JSON.stringify({ slips, tombstones, files: files ?? [] }),
    });
    if (res.status === 401) {
      return { ok: false, received: 0, deleted: 0, filesReceived: 0, error: BAD_TOKEN_ERROR };
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, received: 0, deleted: 0, filesReceived: 0, error: text || `HTTP ${res.status}` };
    }
    const data = (await res.json()) as { ok?: boolean; received?: number; deleted?: number; filesReceived?: number; error?: string };
    if (data.ok !== true) {
      return { ok: false, received: 0, deleted: 0, filesReceived: 0, error: data.error ?? "The PC did not accept the slips." };
    }
    return {
      ok: true,
      received: data.received ?? 0,
      deleted: data.deleted ?? 0,
      filesReceived: data.filesReceived ?? 0,
    };
  } catch (err) {
    const base = err instanceof Error ? err.message : "Network error";
    const hint = config.secure === false ? "" : " If the PC uses HTTP, switch Connection to HTTP in Settings.";
    return { ok: false, received: 0, deleted: 0, filesReceived: 0, error: base + hint };
  }
}

const INVALID_REPLY = "The PC sent an incomplete reply. Local slips were kept.";

export async function lanSyncReceive(
  config: LanSyncConfig,
  since?: string | null,
): Promise<{
  ok: boolean;
  slips: SlipRecord[];
  tombstones: LanSyncTombstone[];
  files: LanSyncFile[];
  count: number;
  serverTime?: string;
  error?: string;
}> {
  if (!config.token) {
    return { ok: false, slips: [], tombstones: [], files: [], count: 0, error: NO_TOKEN_ERROR };
  }
  try {
    const url = `${getLanSyncUrl(config)}/api/sync-send${since ? `?since=${encodeURIComponent(since)}` : ""}`;
    const res = await fetch(url, { method: "GET", headers: authHeaders(config) });
    if (res.status === 401) {
      return { ok: false, slips: [], tombstones: [], files: [], count: 0, error: BAD_TOKEN_ERROR };
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, slips: [], tombstones: [], files: [], count: 0, error: text || `HTTP ${res.status}` };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      slips?: unknown;
      tombstones?: unknown;
      files?: unknown;
      count?: unknown;
      serverTime?: unknown;
      error?: string;
    };
    // Strict validation: a malformed or empty reply must never look valid.
    if (data.ok !== true || !Array.isArray(data.slips) || !Array.isArray(data.tombstones) || !Array.isArray(data.files)) {
      return { ok: false, slips: [], tombstones: [], files: [], count: 0, error: data.error ?? INVALID_REPLY };
    }
    if (typeof data.count === "number" && data.count !== data.slips.length) {
      return { ok: false, slips: [], tombstones: [], files: [], count: 0, error: INVALID_REPLY };
    }
    const slips = data.slips.filter((s): s is SlipRecord => Boolean(s) && typeof (s as SlipRecord).id === "string");
    if (slips.length !== data.slips.length) {
      return { ok: false, slips: [], tombstones: [], files: [], count: 0, error: INVALID_REPLY };
    }
    const tombstones = data.tombstones.filter(
      (t): t is LanSyncTombstone => Boolean(t) && typeof (t as LanSyncTombstone).id === "string",
    );
    const files = data.files.filter((f): f is LanSyncFile => Boolean(f) && typeof (f as LanSyncFile).key === "string");
    return {
      ok: true,
      slips,
      tombstones,
      files,
      count: slips.length,
      serverTime: typeof data.serverTime === "string" ? data.serverTime : undefined,
    };
  } catch (err) {
    const base = err instanceof Error ? err.message : "Network error";
    const hint = config.secure === false ? "" : " If the PC uses HTTP, switch Connection to HTTP in Settings.";
    return { ok: false, slips: [], tombstones: [], files: [], count: 0, error: base + hint };
  }
}

export async function lanSyncFull(
  config: LanSyncConfig,
  localSlips: SlipRecord[],
  localTombstones: LanSyncTombstone[],
  lastSyncAt: string | null,
  localFiles?: LanSyncFile[],
): Promise<{
  ok: boolean;
  sent: number;
  received: SlipRecord[];
  receivedTombstones: LanSyncTombstone[];
  receivedFiles: LanSyncFile[];
  newLastSyncAt: string;
  error?: string;
}> {
  const fail = (error: string, sent = 0) => ({
    ok: false,
    sent,
    received: [] as SlipRecord[],
    receivedTombstones: [] as LanSyncTombstone[],
    receivedFiles: [] as LanSyncFile[],
    newLastSyncAt: lastSyncAt ?? "",
    error,
  });

  const sendResult = await lanSyncSend(config, localSlips, localTombstones, localFiles);
  if (!sendResult.ok) return fail(sendResult.error ?? "Could not send local slips to the PC.");

  // Always ask for the last 6 months from the PC. Do not rely on a time cursor
  // for the reply, so a clock difference cannot make the reply look empty.
  const receiveResult = await lanSyncReceive(config, null);
  if (!receiveResult.ok) return fail(receiveResult.error ?? "Could not read slips from the PC.", sendResult.received);

  // A valid but empty reply is reported with ok:true. The caller keeps its local
  // slips when the reply is empty, so an empty reply can never wipe local data.
  const newLastSyncAt = receiveResult.serverTime ?? new Date().toISOString();
  return {
    ok: true,
    sent: sendResult.received,
    received: receiveResult.slips,
    receivedTombstones: receiveResult.tombstones,
    receivedFiles: receiveResult.files,
    newLastSyncAt,
  };
}
