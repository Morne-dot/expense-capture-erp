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

const DEFAULT_PORT = 47824;

export function getLanSyncUrl(config: LanSyncConfig): string {
  const host = config.host.replace(/\/+$/, "");
  const port = config.port || DEFAULT_PORT;
  // Default to HTTPS so the phone reaches the desktop's TLS sync server.
  const scheme = config.secure === false ? "http" : "https";
  return `${scheme}://${host}:${port}`;
}

export async function lanSyncHealth(config: LanSyncConfig): Promise<boolean> {
  try {
    const url = `${getLanSyncUrl(config)}/api/sync-health`;
    const res = await fetch(url, { method: "GET" });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean };
    return data.ok === true;
  } catch {
    return false;
  }
}

export async function lanSyncSend(
  config: LanSyncConfig,
  slips: SlipRecord[],
  tombstones: { id: string; updatedAt: string }[],
  files?: LanSyncFile[],
): Promise<{ ok: boolean; received: number; deleted: number; filesReceived: number; error?: string }> {
  try {
    const url = `${getLanSyncUrl(config)}/api/sync-receive`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(config.token ? { "X-Sync-Token": config.token } : {}),
      },
      body: JSON.stringify({ slips, tombstones, files: files ?? [] }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, received: 0, deleted: 0, filesReceived: 0, error: text || `HTTP ${res.status}` };
    }
    const data = (await res.json()) as { ok?: boolean; received?: number; deleted?: number; filesReceived?: number; error?: string };
    return {
      ok: data.ok === true,
      received: data.received ?? 0,
      deleted: data.deleted ?? 0,
      filesReceived: data.filesReceived ?? 0,
      error: data.error,
    };
  } catch (err) {
    return { ok: false, received: 0, deleted: 0, filesReceived: 0, error: err instanceof Error ? err.message : "Network error" };
  }
}

export async function lanSyncReceive(
  config: LanSyncConfig,
  since?: string | null,
): Promise<{ ok: boolean; slips: SlipRecord[]; tombstones: { id: string; updatedAt: string }[]; files: LanSyncFile[]; count: number; error?: string }> {
  try {
    const url = `${getLanSyncUrl(config)}/api/sync-send${since ? `?since=${encodeURIComponent(since)}` : ""}`;
    const res = await fetch(url, {
      method: "GET",
      headers: {
        ...(config.token ? { "X-Sync-Token": config.token } : {}),
      },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, slips: [], tombstones: [], files: [], count: 0, error: text || `HTTP ${res.status}` };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      slips?: SlipRecord[];
      tombstones?: { id: string; updatedAt: string }[];
      files?: LanSyncFile[];
      count?: number;
      error?: string;
    };
    return {
      ok: data.ok === true,
      slips: data.slips ?? [],
      tombstones: data.tombstones ?? [],
      files: data.files ?? [],
      count: data.count ?? 0,
      error: data.error,
    };
  } catch (err) {
    return { ok: false, slips: [], tombstones: [], files: [], count: 0, error: err instanceof Error ? err.message : "Network error" };
  }
}

export async function lanSyncFull(
  config: LanSyncConfig,
  localSlips: SlipRecord[],
  localTombstones: { id: string; updatedAt: string }[],
  lastSyncAt: string | null,
  localFiles?: LanSyncFile[],
): Promise<{
  ok: boolean;
  sent: number;
  received: SlipRecord[];
  receivedTombstones: { id: string; updatedAt: string }[];
  receivedFiles: LanSyncFile[];
  newLastSyncAt: string;
  error?: string;
}> {
  const sendResult = await lanSyncSend(config, localSlips, localTombstones, localFiles);
  if (!sendResult.ok) {
    return { ok: false, sent: 0, received: [], receivedTombstones: [], receivedFiles: [], newLastSyncAt: lastSyncAt ?? "", error: sendResult.error };
  }

  const receiveResult = await lanSyncReceive(config, lastSyncAt);
  if (!receiveResult.ok) {
    return { ok: false, sent: sendResult.received, received: [], receivedTombstones: [], receivedFiles: [], newLastSyncAt: lastSyncAt ?? "", error: receiveResult.error };
  }

  const newLastSyncAt = new Date().toISOString();
  return {
    ok: true,
    sent: sendResult.received,
    received: receiveResult.slips,
    receivedTombstones: receiveResult.tombstones,
    receivedFiles: receiveResult.files,
    newLastSyncAt,
  };
}
