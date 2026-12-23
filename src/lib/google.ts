export interface GoogleToken {
  accessToken: string;
  expiresAt: number;
}

export interface GoogleProfile extends GoogleToken {
  email: string;
  name: string;
  picture?: string;
}

export class GoogleAuthError extends Error {
  constructor(message = "Google session expired. Connect Google again.") {
    super(message);
    this.name = "GoogleAuthError";
  }
}

export function isGoogleAuthError(err: unknown): err is GoogleAuthError {
  return err instanceof GoogleAuthError;
}

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface TokenClient {
  requestAccessToken(overrides?: { prompt?: string }): void;
}

interface GoogleGlobal {
  accounts: {
    oauth2: {
      initTokenClient(config: {
        client_id: string;
        scope: string;
        hint?: string;
        callback: (resp: TokenResponse) => void;
        error_callback?: (err: { type?: string; message?: string }) => void;
      }): TokenClient;
    };
  };
}

const GIS_URL = "https://accounts.google.com/gsi/client";
const SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/spreadsheets",
].join(" ");
const FOLDER_MIME = "application/vnd.google-apps.folder";
const SHEET_NAME = "Register";
/** Renew the token this long before it expires, so a sync cannot start with a token that dies mid-way. */
const EXPIRY_SKEW_MS = 60_000;

let currentToken: GoogleToken | null = null;
let refresher: (() => Promise<GoogleToken | null>) | null = null;

/** Keep the token used by the API helpers in step with the app state. */
export function setGoogleAccessToken(token: GoogleToken | null): void {
  currentToken = token;
}

/** Register the function that renews the token without user interaction. */
export function setGoogleRefresher(fn: (() => Promise<GoogleToken | null>) | null): void {
  refresher = fn;
}

export function googleClientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? "").trim();
}

export function isGoogleConfigured(): boolean {
  return googleClientId().length > 0;
}

async function loadGis(): Promise<GoogleGlobal> {
  if ((window as unknown as { google?: GoogleGlobal }).google) {
    return (window as unknown as { google: GoogleGlobal }).google;
  }
  await new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_URL}"]`);
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("Could not load Google sign-in.")));
      return;
    }
    const script = document.createElement("script");
    script.src = GIS_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Could not load Google sign-in."));
    document.head.appendChild(script);
  });
  const google = (window as unknown as { google?: GoogleGlobal }).google;
  if (!google) throw new Error("Google sign-in is not available.");
  return google;
}

function requestToken(options: { prompt?: string; hint?: string }): Promise<TokenResponse> {
  return loadGis().then(
    (google) =>
      new Promise<TokenResponse>((resolve, reject) => {
        const client = google.accounts.oauth2.initTokenClient({
          client_id: googleClientId(),
          scope: SCOPES,
          hint: options.hint,
          callback: (resp) => resolve(resp),
          error_callback: (err) => reject(new Error(err.message ?? "Google sign-in was cancelled.")),
        });
        client.requestAccessToken(options.prompt !== undefined ? { prompt: options.prompt } : undefined);
      }),
  );
}

function tokenFromResponse(resp: TokenResponse): GoogleToken {
  if (!resp.access_token) throw new Error(resp.error_description ?? resp.error ?? "Google sign-in failed.");
  return {
    accessToken: resp.access_token,
    expiresAt: Date.now() + (resp.expires_in ?? 3600) * 1000,
  };
}

/** Opens the Google account dialog. Requests Drive, Sheets and profile access. */
export async function signInWithGoogle(): Promise<GoogleProfile> {
  if (!googleClientId()) throw new Error("Set VITE_GOOGLE_CLIENT_ID to enable Google sign-in.");
  const token = tokenFromResponse(await requestToken({ prompt: "select_account" }));
  const profileRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: { Authorization: `Bearer ${token.accessToken}` },
  });
  if (!profileRes.ok) throw new Error("Could not read your Google profile.");
  const profile = (await profileRes.json()) as { email?: string; name?: string; picture?: string };
  return {
    ...token,
    email: profile.email ?? "google-user",
    name: profile.name ?? profile.email ?? "Google user",
    picture: profile.picture,
  };
}

/**
 * Renews the access token without a click. Google returns a new token when the
 * user already gave consent, and returns null when the user must sign in again.
 */
export async function refreshGoogleAccessToken(hint?: string): Promise<GoogleToken | null> {
  if (!googleClientId()) return null;
  try {
    const resp = await requestToken({ prompt: "", hint });
    if (!resp.access_token) return null;
    return tokenFromResponse(resp);
  } catch {
    return null;
  }
}

async function renewToken(): Promise<GoogleToken> {
  if (!refresher) throw new GoogleAuthError();
  let next: GoogleToken | null = null;
  try {
    next = await refresher();
  } catch {
    next = null;
  }
  if (!next?.accessToken || next.expiresAt - EXPIRY_SKEW_MS <= Date.now()) throw new GoogleAuthError();
  currentToken = next;
  return next;
}

async function freshToken(): Promise<GoogleToken> {
  if (currentToken && currentToken.expiresAt - EXPIRY_SKEW_MS > Date.now()) return currentToken;
  return renewToken();
}

function withAuth(init: RequestInit, token: string): RequestInit {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  return { ...init, headers };
}

/** Authorised fetch: renews the token when it is near expiry or rejected, then retries once. */
async function authFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const token = await freshToken();
  let res = await fetch(url, withAuth(init, token.accessToken));
  if (res.status === 401) {
    const renewed = await renewToken();
    res = await fetch(url, withAuth(init, renewed.accessToken));
    if (res.status === 401) throw new GoogleAuthError();
  }
  return res;
}

async function apiError(res: Response, label: string): Promise<Error> {
  const body = await res.text().catch(() => "");
  let detail = "";
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string } | string };
    detail = typeof parsed.error === "string" ? parsed.error : parsed.error?.message ?? "";
  } catch {
    detail = body.slice(0, 180);
  }
  return new Error(detail ? `${label}: ${detail}` : label);
}

async function gjson<T>(url: string, init: RequestInit = {}, label = "Google API request failed"): Promise<T> {
  const res = await authFetch(url, init);
  if (!res.ok) throw await apiError(res, `${label} (${res.status})`);
  return (await res.json()) as T;
}

/** Find or create the app folder in the user's Google Drive. */
export async function ensureDriveFolder(folderName: string, knownId?: string): Promise<string> {
  if (knownId) {
    const check = await authFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(knownId)}?fields=id,trashed,mimeType`,
    );
    if (check.ok) {
      const file = (await check.json()) as { id: string; trashed?: boolean; mimeType?: string };
      if (!file.trashed && (!file.mimeType || file.mimeType === FOLDER_MIME)) return file.id;
    } else if (check.status !== 404 && check.status !== 403) {
      throw await apiError(check, `Could not check the Drive folder (${check.status})`);
    }
  }
  const safeName = folderName.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const q = encodeURIComponent(`mimeType='${FOLDER_MIME}' and name='${safeName}' and trashed=false`);
  const listed = await gjson<{ files?: { id: string }[] }>(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&spaces=drive&pageSize=10`,
    {},
    "Could not list the Drive folder",
  );
  if (listed.files?.length) return listed.files[0].id;
  const created = await gjson<{ id: string }>(
    "https://www.googleapis.com/drive/v3/files?fields=id",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: folderName, mimeType: FOLDER_MIME }),
    },
    "Could not create the Drive folder",
  );
  return created.id;
}

function multipartBody(metadata: object, pdf: Blob): { body: Blob; contentType: string } {
  const boundary = `erp${Math.random().toString(36).slice(2)}`;
  const body = new Blob(
    [
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
      `--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`,
      pdf,
      `\r\n--${boundary}--`,
    ],
    { type: `multipart/related; boundary=${boundary}` },
  );
  return { body, contentType: `multipart/related; boundary=${boundary}` };
}

/**
 * Upload the stamped PDF to the app folder in Google Drive.
 * When an existing file id is given, its content is replaced so a re-sync does not make a copy.
 */
export async function uploadPdfToDrive(
  folderId: string,
  fileName: string,
  pdf: Blob,
  existingId?: string,
): Promise<string> {
  if (existingId) {
    const { body, contentType } = multipartBody({ name: fileName, mimeType: "application/pdf" }, pdf);
    const patched = await authFetch(
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingId)}?uploadType=multipart&fields=id`,
      { method: "PATCH", body, headers: { "Content-Type": contentType } },
    );
    if (patched.ok) return existingId;
    if (patched.status !== 404 && patched.status !== 403) {
      throw await apiError(patched, `Drive upload failed (${patched.status})`);
    }
  }
  const { body, contentType } = multipartBody(
    { name: fileName, parents: [folderId], mimeType: "application/pdf" },
    pdf,
  );
  const res = await authFetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id",
    { method: "POST", body, headers: { "Content-Type": contentType } },
  );
  if (!res.ok) throw await apiError(res, `Drive upload failed (${res.status})`);
  const data = (await res.json()) as { id: string };
  return data.id;
}

export interface SheetRow {
  date: string;
  month: string;
  supplier: string;
  accountNumber: string;
  accountName: string;
  amount: number;
  currency: string;
  source: string;
  pdfFile: string;
  driveFileId: string;
  fileHash: string;
  processedOn: string;
  postedAt: string;
  postedBy: string;
}

const SHEET_HEADER = [
  "Date", "Month", "Supplier", "Account Number", "Account Name", "Amount", "Currency",
  "Source", "Filed PDF", "Drive File ID", "File Hash", "Processed On", "Posted At", "Posted By",
];

function rowValues(r: SheetRow): (string | number)[] {
  return [
    r.date, r.month, r.supplier, r.accountNumber, r.accountName, r.amount, r.currency,
    r.source, r.pdfFile, r.driveFileId, r.fileHash, r.processedOn, r.postedAt, r.postedBy,
  ];
}

/** Create the "Expense Capture Register" spreadsheet on first use. Returns the spreadsheet id. */
export async function ensureRegisterSheet(knownId?: string): Promise<string> {
  if (knownId) {
    const check = await authFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(knownId)}?fields=spreadsheetId`,
    );
    if (check.ok) return knownId;
    if (check.status !== 404 && check.status !== 403) {
      throw await apiError(check, `Could not open the Google Sheet (${check.status})`);
    }
  }
  const created = await gjson<{ spreadsheetId: string }>(
    "https://sheets.googleapis.com/v4/spreadsheets",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        properties: { title: "Expense Capture Register" },
        sheets: [{ properties: { title: SHEET_NAME } }],
      }),
    },
    "Could not create the Google Sheet",
  );
  return created.spreadsheetId;
}

async function ensureRegisterTab(sheetId: string): Promise<void> {
  const meta = await gjson<{ sheets?: { properties?: { title?: string } }[] }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}?fields=sheets.properties.title`,
    {},
    "Could not read the Google Sheet",
  );
  const titles = meta.sheets?.map((s) => s.properties?.title ?? "") ?? [];
  if (titles.includes(SHEET_NAME)) return;
  await gjson(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}:batchUpdate`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requests: [{ addSheet: { properties: { title: SHEET_NAME } } }] }),
    },
    "Could not add the Register tab",
  );
}

/** Rewrite the Register sheet with the full list of posted slips. Old rows are cleared first. */
export async function syncRegisterSheet(sheetId: string, rows: SheetRow[]): Promise<void> {
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}`;
  await ensureRegisterTab(sheetId);
  await gjson(
    `${base}/values/${SHEET_NAME}!A1:Z10000:clear`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
    "Could not clear the old Google Sheet rows",
  );
  const values = [SHEET_HEADER, ...rows.map(rowValues)];
  await gjson(
    `${base}/values/${SHEET_NAME}!A1?valueInputOption=RAW`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ range: `${SHEET_NAME}!A1`, majorDimension: "ROWS", values }),
    },
    "Could not write the Google Sheet",
  );
}

export function driveFileLink(id: string): string {
  return `https://drive.google.com/file/d/${id}/view`;
}
