/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Inbox as InboxIcon,
  LogOut,
  Receipt,
  Settings as SettingsIcon,
} from "lucide-react";
import type { AppSettings, AppUser, CloudConfig, SlipRecord, SlipSource, Tombstone } from "./lib/types";
import { STANDARD_ACCOUNTS, findAccount } from "./lib/accounts";
import { sha256Hex, newId } from "./lib/hash";
import { ocrDocument, isSupportedFile } from "./lib/ocr";
import { parseSlip, supplierKey, todayIso } from "./lib/parse";
import { applyLayout, learnLayout } from "./lib/layoutLearn";
import { createStampedPdf, filedFileName } from "./lib/stamp";
import { deleteFile, getFile, putFile } from "./lib/idb";
import { isNativeMobile } from "./lib/camera";
import { storageGet, storageRemove, storageSet } from "./lib/safeStorage";
import { allFileKeys, mergeTombstones, syncNow } from "./lib/cloud";
import { lanSyncFull } from "./lib/lanSync";
import SignIn from "./components/SignIn";
import Inbox from "./components/Inbox";
import Register from "./components/Register";
import Settings from "./components/Settings";
import ReviewDialog from "./components/ReviewDialog";
import VoiceEntry from "./components/VoiceEntry";
import Toasts, { type Toast } from "./components/Toasts";

type Tab = "inbox" | "register" | "settings";

interface CloudStatus {
  lastSyncAt: string | null;
  lastPushAt: string | null;
  error: string | null;
}

interface LanStatus {
  lastSyncAt: string | null;
  error: string | null;
}

const DEFAULT_CLOUD_STATUS: CloudStatus = { lastSyncAt: null, lastPushAt: null, error: null };
const DEFAULT_LAN_STATUS: LanStatus = { lastSyncAt: null, error: null };

const LS = {
  slips: "erp.slips.v1",
  settings: "erp.settings.v1",
  user: "erp.user.v1",
  tombstones: "erp.tombstones.v1",
  cloudStatus: "erp.cloudStatus.v1",
  lanStatus: "erp.lanStatus.v1",
};

const DEFAULT_SETTINGS: AppSettings = {
  currency: "ZAR",
  accounts: STANDARD_ACCOUNTS,
  analysisFieldNames: { field1: "Analysis 1", field2: "Analysis 2", field3: "Analysis 3", field4: "Analysis 4" },
  contraAccounts: { pettyCash: "Petty Cash", creditCard: "Credit Card", eft: "EFT / Cheque Account" },
};

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = storageGet(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function base64ToFile(base64: string, fileName: string): File {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const type = /\.pdf$/i.test(fileName) ? "application/pdf" : /\.png$/i.test(fileName) ? "image/png" : "image/jpeg";
  return new File([bytes], fileName, { type });
}

export default function App() {
  const [user, setUser] = useState<AppUser | null>(() => loadJson<AppUser | null>(LS.user, null));
  const [settings, setSettings] = useState<AppSettings>(() => {
    const saved = loadJson<Partial<AppSettings> | null>(LS.settings, null);
    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      accounts: saved?.accounts?.length ? saved.accounts : STANDARD_ACCOUNTS,
      analysisFieldNames: saved?.analysisFieldNames ?? DEFAULT_SETTINGS.analysisFieldNames,
      contraAccounts: saved?.contraAccounts ?? DEFAULT_SETTINGS.contraAccounts,
    };
  });
  const [slips, setSlipsState] = useState<SlipRecord[]>(() =>
    loadJson<SlipRecord[]>(LS.slips, []).map((s) => {
      const base: SlipRecord = { ...s, updatedAt: s.updatedAt ?? s.postedAt ?? s.uploadedAt };
      return s.status === "processing"
        ? { ...base, status: "needs_review", error: s.error ?? "Processing was stopped. Review and confirm the details." }
        : base;
    }),
  );
  const [tombstones, setTombstonesState] = useState<Tombstone[]>(() => loadJson<Tombstone[]>(LS.tombstones, []));
  const [cloudStatus, setCloudStatus] = useState<CloudStatus>(() => ({
    ...DEFAULT_CLOUD_STATUS,
    ...loadJson<Partial<CloudStatus>>(LS.cloudStatus, {}),
  }));
  const [lanStatus, setLanStatus] = useState<LanStatus>(() => ({
    ...DEFAULT_LAN_STATUS,
    ...loadJson<Partial<LanStatus>>(LS.lanStatus, {}),
  }));
  const [tab, setTab] = useState<Tab>("inbox");
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [activeReviewId, setActiveReviewId] = useState<string | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [imagePrompt, setImagePrompt] = useState<{ kind: "manual" } | { kind: "voice"; values: any } | null>(null);
  const [attachTargetId, setAttachTargetId] = useState<string | null>(null);
  const attachInputRef = useRef<HTMLInputElement | null>(null);
  const [correctingId, setCorrectingId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const slipsRef = useRef(slips);
  const settingsRef = useRef(settings);
  const userRef = useRef(user);
  const tombstonesRef = useRef(tombstones);
  const cloudStatusRef = useRef(cloudStatus);
  const lanStatusRef = useRef(lanStatus);
  const syncingRef = useRef(false);
  const lanSyncingRef = useRef(false);
  const lanRetryTimerRef = useRef<number | null>(null);
  const lanRetryAttemptRef = useRef(0);

  useEffect(() => {
    userRef.current = user;
    if (user) storageSet(LS.user, JSON.stringify(user));
  }, [user]);
  useEffect(() => {
    settingsRef.current = settings;
    storageSet(LS.settings, JSON.stringify(settings));
  }, [settings]);
  useEffect(() => {
    storageSet(LS.slips, JSON.stringify(slips));
  }, [slips]);
  useEffect(() => {
    tombstonesRef.current = tombstones;
    storageSet(LS.tombstones, JSON.stringify(tombstones));
  }, [tombstones]);
  useEffect(() => {
    cloudStatusRef.current = cloudStatus;
    storageSet(LS.cloudStatus, JSON.stringify(cloudStatus));
  }, [cloudStatus]);
  useEffect(() => {
    lanStatusRef.current = lanStatus;
    storageSet(LS.lanStatus, JSON.stringify(lanStatus));
  }, [lanStatus]);

  const setTombstones = useCallback((updater: (prev: Tombstone[]) => Tombstone[]) => {
    const next = updater(tombstonesRef.current);
    tombstonesRef.current = next;
    setTombstonesState(next);
  }, []);

  const notify = useCallback((message: string, kind: Toast["kind"] = "info") => {
    const id = newId();
    setToasts((prev) => [...prev.slice(-3), { id, message, kind }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 5200);
  }, []);

  const setSlips = useCallback((updater: (prev: SlipRecord[]) => SlipRecord[]) => {
    const next = updater(slipsRef.current);
    slipsRef.current = next;
    setSlipsState(next);
  }, []);

  const updateSlip = useCallback(
    (id: string, patch: Partial<SlipRecord>) => {
      setSlips((prev) =>
        prev.map((s) =>
          s.id === id ? { ...s, ...patch, updatedAt: patch.updatedAt ?? new Date().toISOString() } : s,
        ),
      );
    },
    [setSlips],
  );

  const runOcr = useCallback(
    async (id: string, file: File) => {
      try {
        const text = await ocrDocument(file, file.name, (p) => setProgress((prev) => ({ ...prev, [id]: p })));
        const parsed = parseSlip(text);
        // Apply any layout previously learned for this supplier.
        const learned = applyLayout(text, parsed.supplierKey, {
          supplier: parsed.supplier,
          date: parsed.date,
          amountCents: parsed.amountCents,
          transactionNumber: parsed.transactionNumber,
        });
        const refined = { ...parsed, supplier: learned.supplier, date: learned.date, amountCents: learned.amountCents, transactionNumber: learned.transactionNumber };
        const existing = slipsRef.current.find(
          (s) => s.status === "posted" && s.supplierKey === refined.supplierKey,
        );
        const supplier = existing && refined.supplierKey !== supplierKey("Unknown supplier") ? existing.supplier : refined.supplier;
        // Check OCR quality: too little text means poor scan quality.
        const wordCount = text.trim().split(/\s+/).filter(Boolean).length;
        const poorQuality = text.trim().length < 30 || wordCount < 5;
        let errorMsg: string | undefined;
        if (poorQuality) {
          errorMsg = "The scan quality is too low. Please rescan or enter the details manually.";
        } else if (refined.amountCents === 0) {
          errorMsg = "Total not found in the text. Check the amount.";
        }
        // Duplicate check against posted slips.
        if (!errorMsg) {
          const dup = slipsRef.current.find(
            (s) =>
              s.status === "posted" &&
              ((refined.amountCents > 0 &&
                s.supplierKey === refined.supplierKey &&
                s.date === refined.date &&
                s.amountCents === refined.amountCents) ||
                (refined.transactionNumber &&
                  s.transactionNumber &&
                  s.transactionNumber === refined.transactionNumber &&
                  s.supplierKey === refined.supplierKey)),
          );
          if (dup) errorMsg = "Possible duplicate of a posted slip (same supplier, date, total or transaction number).";
        }
        updateSlip(id, {
          status: "needs_review",
          supplier,
          supplierKey: supplierKey(supplier),
          date: refined.date,
          amountCents: refined.amountCents,
          transactionNumber: refined.transactionNumber,
          ocrText: text.slice(0, 8000),
          error: errorMsg,
        });
      } catch (err) {
        updateSlip(id, {
          status: "needs_review",
          supplier: "Unknown supplier",
          supplierKey: "unknown supplier",
          date: todayIso(),
          amountCents: 0,
          error: err instanceof Error ? `OCR failed: ${err.message}` : "OCR failed. Check the image and enter the details.",
        });
      } finally {
        setProgress((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
      }
    },
    [updateSlip],
  );

  const processFiles = useCallback(
    async (files: File[], source: SlipSource, sourcePath: string | null = null) => {
      const accepted = files.filter((f) => isSupportedFile(f));
      if (!accepted.length) {
        notify("No supported files. Drop images or PDFs.", "error");
        return;
      }
      let queued = 0;
      let duplicates = 0;
      for (const file of accepted) {
        const data = await file.arrayBuffer();
        const hash = await sha256Hex(data);
        const duplicate = slipsRef.current.some((s) => s.fileHash === hash);
        if (duplicate) {
          duplicates++;
          // Clean up the inbox folder for watched files that are duplicates.
          if (sourcePath && window.erpDesktop) {
            try {
              await window.erpDesktop.ackProcessed(sourcePath);
            } catch {
              // ignore
            }
          }
          continue;
        }
        const id = newId();
        const now = new Date().toISOString();
        const email = userRef.current?.email ?? "local";
        const record: SlipRecord = {
          id,
          fileName: file.name,
          contentType: file.type || "application/octet-stream",
          fileHash: hash,
          supplier: "",
          supplierKey: "",
          date: todayIso(),
          amountCents: 0,
          accountNumber: "",
          accountName: "",
          status: "processing",
          uploadedBy: email,
          uploadedAt: now,
          source,
          watchSourcePath: sourcePath,
          updatedAt: now,
        };
        try {
          await putFile(`original:${id}`, file);
        } catch {
          notify(`Could not store ${file.name} locally.`, "error");
          continue;
        }
        setSlips((prev) => [record, ...prev]);
        setProgress((prev) => ({ ...prev, [id]: 0 }));
        queued++;
        ocrChainRef.current = ocrChainRef.current.then(() => runOcr(id, file)).catch(() => undefined);
      }
      if (queued) {
        notify(`${queued} file${queued === 1 ? "" : "s"} added to the OCR queue.`);
        setTab("inbox");
      }
      if (duplicates) {
        notify(`${duplicates} file${duplicates === 1 ? "" : "s"} skipped: already captured.`);
        setTab("inbox");
      }
    },
    [notify, runOcr, setSlips],
  );

  const ocrChainRef = useRef<Promise<void>>(Promise.resolve());

  const [dismissed, setDismissed] = useState<Set<string>>(new Set());

  // Handle Android hardware back button to close review/correct dialogs.
  useEffect(() => {
    const handler = () => {
      if (voiceOpen) {
        setVoiceOpen(false);
      } else if (activeReviewId) {
        setDismissed((prev) => new Set(prev).add(activeReviewId));
        setActiveReviewId(null);
      } else if (correctingId) {
        setCorrectingId(null);
      }
    };
    document.addEventListener("backbutton", handler);
    return () => document.removeEventListener("backbutton", handler);
  }, [activeReviewId, correctingId, voiceOpen]);

  const firstPending = useMemo(
    () => slips.find((s) => s.status === "needs_review" && !dismissed.has(s.id)),
    [slips, dismissed],
  );

  useEffect(() => {
    if (!activeReviewId && !correctingId && firstPending) setActiveReviewId(firstPending.id);
  }, [activeReviewId, correctingId, firstPending]);

  useEffect(() => {
    const bridge = window.erpDesktop;
    if (!bridge) return;
    const offWatch = bridge.onWatchedFile((payload) => {
      const file = base64ToFile(payload.base64, payload.fileName);
      void processFiles([file], "desktop", payload.sourcePath).catch((err) => {
        notify(err instanceof Error ? err.message : "Could not process the scanned file.", "error");
      });
    });
    const offOpen = bridge.onOpenFile((payload) => {
      const file = base64ToFile(payload.base64, payload.fileName);
      void processFiles([file], "desktop", null);
    });
    void bridge
      .watchStart()
      .then((cfg) => {
        if (cfg.watchDir || cfg.archiveDir) {
          setSettings((prev) => ({ ...prev, watchDir: cfg.watchDir || prev.watchDir, archiveDir: cfg.archiveDir || prev.archiveDir }));
        }
      })
      .catch(() => undefined);
    return () => {
      offWatch();
      offOpen();
    };
  }, [processFiles]);

  const activeReview = activeReviewId ? slips.find((s) => s.id === activeReviewId) ?? null : null;
  const correcting = correctingId ? slips.find((s) => s.id === correctingId) ?? null : null;

  const handlePost = useCallback(
    async (id: string, values: { supplier: string; date: string; amountCents: number; accountNumber: string; transactionNumber?: string; analysis1?: string; analysis2?: string; analysis3?: string; analysis4?: string; contraAccount?: string }) => {
      const slip = slipsRef.current.find((s) => s.id === id);
      if (!slip) return;
      const account = findAccount(settingsRef.current.accounts, values.accountNumber);
      if (!account) {
        notify("Select an expense account.", "error");
        return;
      }
      const supplier = values.supplier.trim() || "Unknown supplier";
      learnLayout(supplierKey(supplier), slip.ocrText, {
        supplier,
        date: values.date,
        amountCents: values.amountCents,
        transactionNumber: (values.transactionNumber ?? slip.transactionNumber ?? "").trim(),
      });
      const processedOn = todayIso();
      try {
        const original = (await getFile(`original:${id}`)) ?? (await getFile(`filed:${id}`));
        const basePatch: Omit<Partial<SlipRecord>, "updatedAt"> = {
          status: "posted",
          supplier,
          supplierKey: supplierKey(supplier),
          date: values.date,
          amountCents: values.amountCents,
          transactionNumber: (values.transactionNumber ?? "").trim(),
          accountNumber: account.number,
          accountName: account.name,
          processedOn,
          analysis1: values.analysis1?.trim() || "",
          analysis2: values.analysis2?.trim() || "",
          analysis3: values.analysis3?.trim() || "",
          analysis4: values.analysis4?.trim() || "",
          contraAccount: values.contraAccount || "",
          contraAccountName: values.contraAccount === "petty_cash" ? "Petty Cash" : values.contraAccount === "credit_card" ? "Credit Card" : values.contraAccount === "eft" ? "EFT / Cheque Account" : "",
          audit: `Posted ${new Date().toISOString()} by ${userRef.current?.email ?? "local"}`,
        };
        if (original) {
          const fileName = filedFileName({ date: values.date, supplier, reference: id });
          const stamped = await createStampedPdf(original, slip.contentType, {
            supplier,
            date: values.date,
            amountCents: values.amountCents,
            accountNumber: account.number,
            currency: settingsRef.current.currency,
            reference: id,
            transactionNumber: values.transactionNumber?.trim() || slip.transactionNumber,
            processedOn,
          });
          await putFile(`filed:${id}`, stamped);
          updateSlip(id, { ...basePatch, filedFileName: fileName, postedAt: new Date().toISOString(), postedBy: userRef.current?.email ?? "local" });
          const bridge = window.erpDesktop;
          if (bridge) {
            try {
              const bytes = await stamped.arrayBuffer();
              const res = await bridge.saveFiled(fileName, bytes);
              if (!res.ok) throw new Error(res.error ?? "Could not save the PDF to the archive folder.");
              await bridge.ackProcessed(slip.watchSourcePath ?? null);
            } catch (err) {
              notify(err instanceof Error ? err.message : "Could not file the PDF on this PC.", "error");
            }
          }
          notify("Slip stamped and posted to the register.", "success");
        } else {
          updateSlip(id, { ...basePatch, postedAt: new Date().toISOString(), postedBy: userRef.current?.email ?? "local" });
          notify("Slip posted to the register.", "success");
        }
        setActiveReviewId(null);
      } catch (err) {
        const detail = err instanceof Error ? err.message : typeof err === "object" && err && "message" in err ? String((err as { message: unknown }).message) : String(err);
        notify(`Could not post this slip. ${detail}`, "error");
      }
    },
    [notify, updateSlip],
  );

  const handleCorrect = useCallback(
    (id: string, values: { supplier: string; date: string; amountCents: number; accountNumber: string; transactionNumber?: string; analysis1?: string; analysis2?: string; analysis3?: string; analysis4?: string; contraAccount?: string }) => {
      const slip = slipsRef.current.find((s) => s.id === id);
      const account = findAccount(settingsRef.current.accounts, values.accountNumber);
      if (!account) {
        notify("Select an expense account.", "error");
        return;
      }
      const supplier = values.supplier.trim() || "Unknown supplier";
      if (slip?.ocrText) {
        learnLayout(supplierKey(supplier), slip.ocrText, {
          supplier,
          date: values.date,
          amountCents: values.amountCents,
          transactionNumber: (values.transactionNumber ?? slip.transactionNumber ?? "").trim(),
        });
      }
      updateSlip(id, {
        supplier,
        supplierKey: supplierKey(supplier),
        date: values.date,
        amountCents: values.amountCents,
        transactionNumber: values.transactionNumber?.trim() || "",
        analysis1: values.analysis1?.trim() || "",
        analysis2: values.analysis2?.trim() || "",
        analysis3: values.analysis3?.trim() || "",
        analysis4: values.analysis4?.trim() || "",
        accountNumber: account.number,
        accountName: account.name,
        contraAccount: values.contraAccount || "",
        contraAccountName: values.contraAccount === "petty_cash" ? "Petty Cash" : values.contraAccount === "credit_card" ? "Credit Card" : values.contraAccount === "eft" ? "EFT / Cheque Account" : "",
        audit: `Corrected ${new Date().toISOString()} by ${userRef.current?.email ?? "local"}`,
      });
      setCorrectingId(null);
      notify("Line corrected.", "success");
    },
    [notify, updateSlip],
  );

  const handleDiscard = useCallback(
    async (id: string) => {
      const slip = slipsRef.current.find((s) => s.id === id);
      await deleteFile(`original:${id}`).catch(() => undefined);
      await deleteFile(`filed:${id}`).catch(() => undefined);
      setSlips((prev) => prev.filter((s) => s.id !== id));
      setTombstones((prev) => mergeTombstones(prev, [{ id, updatedAt: new Date().toISOString() }]));
      if (activeReviewId === id) setActiveReviewId(null);
      if (correctingId === id) setCorrectingId(null);
      if (slip?.watchSourcePath && window.erpDesktop) {
        // Leave the original in the watch folder so the user can decide what to do with it.
      }
      notify("Slip removed.", "info");
    },
    [activeReviewId, correctingId, notify, setSlips],
  );

  const handleManual = useCallback(
    (values?: { supplier?: string; date?: string; amountCents?: number; transactionNumber?: string; accountNumber?: string; contraAccount?: string; analysis?: { analysis1?: string; analysis2?: string; analysis3?: string; analysis4?: string } }, captureImageResponse?: "yes" | "no") => {
      const id = newId();
      const now = new Date().toISOString();
      const email = userRef.current?.email ?? "local";
      const supplier = (values?.supplier ?? "").trim();
      const accountNumber = values?.accountNumber ?? "";
      const account = findAccount(settingsRef.current.accounts, accountNumber);
      const record: SlipRecord = {
        id,
        fileName: "Manual entry",
        contentType: "image/jpeg",
        fileHash: `manual-${id}`,
        supplier: supplier || "",
        supplierKey: supplier ? supplierKey(supplier) : "",
        date: values?.date ?? todayIso(),
        amountCents: values?.amountCents ?? 0,
        transactionNumber: values?.transactionNumber ?? "",
        contraAccount: values?.contraAccount ?? "",
        contraAccountName: values?.contraAccount === "petty_cash" ? "Petty Cash" : values?.contraAccount === "credit_card" ? "Credit Card" : values?.contraAccount === "eft" ? "EFT / Cheque Account" : values?.contraAccount ?? "",
        analysis1: values?.analysis?.analysis1 ?? "",
        analysis2: values?.analysis?.analysis2 ?? "",
        analysis3: values?.analysis?.analysis3 ?? "",
        analysis4: values?.analysis?.analysis4 ?? "",
        accountNumber: account ? account.number : "",
        accountName: account ? account.name : "",
        status: "needs_review",
        uploadedBy: email,
        uploadedAt: now,
        source: window.erpDesktop ? "desktop" : isNativeMobile() ? "android" : "web",
        watchSourcePath: null,
        updatedAt: now,
        captureImageResponse,
      };
      setSlips((prev) => [record, ...prev]);
      setTab("inbox");
      setActiveReviewId(id);
      notify("Manual entry created. Attach a photo of the slip for filing.", "info");
      return id;
    },
    [notify, setSlips],
  );

  const handleAttachFile = useCallback(
    async (id: string, file: File) => {
      try {
        const data = await file.arrayBuffer();
        const hash = await sha256Hex(data);
        await putFile(`original:${id}`, file);
        const slip = slipsRef.current.find((s) => s.id === id);
        // If the slip is already posted, restamp the PDF so the filed copy reflects the new image.
        if (slip && slip.status === "posted") {
          const account = findAccount(settingsRef.current.accounts, slip.accountNumber);
          if (account) {
            const stamped = await createStampedPdf(file, file.type || "image/jpeg", {
              supplier: slip.supplier,
              date: slip.date,
              amountCents: slip.amountCents,
              accountNumber: account.number,
              currency: settingsRef.current.currency,
              reference: id,
              transactionNumber: slip.transactionNumber,
              processedOn: slip.processedOn ?? todayIso(),
            });
            const fileName = filedFileName({ date: slip.date, supplier: slip.supplier, reference: id });
            await putFile(`filed:${id}`, stamped);
            const bridge = window.erpDesktop;
            if (bridge) {
              try {
                const bytes = await stamped.arrayBuffer();
                const res = await bridge.saveFiled(fileName, bytes);
                if (!res.ok) throw new Error(res.error ?? "Could not save the PDF to the archive folder.");
              } catch (err) {
                notify(err instanceof Error ? err.message : "Could not file the PDF on this PC.", "error");
              }
            }
            updateSlip(id, { fileName: file.name, contentType: file.type || "image/jpeg", fileHash: hash, filedFileName: fileName });
          } else {
            updateSlip(id, { fileName: file.name, contentType: file.type || "image/jpeg", fileHash: hash });
          }
        } else {
          updateSlip(id, { fileName: file.name, contentType: file.type || "image/jpeg", fileHash: hash });
        }
        notify("Photo attached for filing.", "success");
      } catch {
        notify("Could not attach the photo.", "error");
      }
    },
    [notify, updateSlip],
  );

  const handleImagePromptAnswer = useCallback(
    (answer: "yes" | "no") => {
      const prompt = imagePrompt;
      setImagePrompt(null);
      const id =
        prompt?.kind === "voice"
          ? handleManual(prompt.values, answer)
          : handleManual(undefined, answer);
      notify(`Image capture: ${answer === "yes" ? "Yes" : "No"}.`, "info");
      if (answer === "yes") {
        setAttachTargetId(id);
        window.setTimeout(() => attachInputRef.current?.click(), 50);
      }
    },
    [imagePrompt, handleManual, notify],
  );

  const handleSignOut = useCallback(() => {
    storageRemove(LS.user);
    setUser(null);
    setActiveReviewId(null);
    setCorrectingId(null);
  }, []);

  const handleResetData = useCallback(async () => {
    const all = slipsRef.current;
    for (const s of all) {
      await deleteFile(`original:${s.id}`).catch(() => undefined);
      await deleteFile(`filed:${s.id}`).catch(() => undefined);
    }
    // Clear this device only. Do not create tombstones, so other devices keep their slips.
    // Reset the sync cursor so the next sync loads the cloud copies back.
    setSlips(() => []);
    setCloudStatus(DEFAULT_CLOUD_STATUS);
    notify(
      settingsRef.current.cloud?.token
        ? "Local slips cleared. Cloud slips stay and will load again on the next sync."
        : "Local slips removed.",
      "info",
    );
  }, [notify, setSlips]);

  const runCloudSync = useCallback(
    async (announce = false) => {
      const cloud = settingsRef.current.cloud;
      if (!cloud?.url || !cloud?.token) return;
      if (syncingRef.current) return;
      syncingRef.current = true;
      try {
        const localSlips = slipsRef.current;
        const status = cloudStatusRef.current;
        const outcome = await syncNow(
          cloud,
          { slips: localSlips, tombstones: tombstonesRef.current, fileKeys: allFileKeys(localSlips) },
          {
            getFile: (key) => getFile(key),
            putFile: (key, blob) => putFile(key, blob),
            deleteFile: (key) => deleteFile(key),
          },
          { lastSyncAt: status.lastSyncAt, lastPushAt: status.lastPushAt },
        );
        setTombstones(() => outcome.tombstones);
        setSlips(() => outcome.slips);
        setCloudStatus({ lastSyncAt: outcome.serverTime, lastPushAt: outcome.pushStartedAt, error: null });
        if (announce) {
          notify(`Cloud sync done. ${outcome.uploaded} file(s) up, ${outcome.downloaded} down.`, "success");
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : "Cloud sync failed.";
        setCloudStatus((prev) => ({ ...prev, error: message }));
        if (announce) notify(message, "error");
      } finally {
        syncingRef.current = false;
      }
    },
    [notify, setSlips, setTombstones],
  );

  const runLanSync = useCallback(
    async (announce = false, override?: { host: string; port: number; secure?: boolean; token?: string }) => {
      if (window.erpDesktop) {
        if (announce) notify("This device is the LAN sync server. Use a phone or web client to sync.", "info");
        return;
      }
      let cfg = override ?? settingsRef.current.lanSync;
      if (override) {
        settingsRef.current = { ...settingsRef.current, lanSync: override };
      }
      if (!cfg?.host) {
        const msg = "Set the Windows PC host and port in Settings first.";
        setLanStatus((prev) => ({ ...prev, error: msg }));
        if (announce) notify(msg, "error");
        return;
      }
      if (!cfg?.token) {
        const msg = "Set the sync key from the PC Settings first.";
        setLanStatus((prev) => ({ ...prev, error: msg }));
        if (announce) notify(msg, "error");
        return;
      }
      if (lanSyncingRef.current) return;
      lanSyncingRef.current = true;
      try {
        // Gather local files to send.
        const fileKeys = allFileKeys(slipsRef.current);
        const localFiles: { key: string; mime: string; data: string }[] = [];
        for (const key of fileKeys) {
          const blob = await getFile(key);
          if (!blob) continue;
          const buf = await blob.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let binary = "";
          for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
          localFiles.push({ key, mime: blob.type || "application/octet-stream", data: btoa(binary) });
        }
        const outcome = await lanSyncFull(
          { host: cfg.host, port: cfg.port || 47824, secure: cfg.secure, token: cfg.token },
          slipsRef.current,
          tombstonesRef.current,
          lanStatusRef.current.lastSyncAt,
          localFiles,
        );
        if (!outcome.ok) {
          setLanStatus((prev) => ({ ...prev, error: outcome.error ?? "LAN sync failed." }));
          if (announce) notify(outcome.error ?? "LAN sync failed.", "error");
          // Retry with backoff.
          scheduleLanRetry();
          return;
        }
        const tombstoneIds = new Set(outcome.receivedTombstones.map((t) => t.id));
        // Replace local slips with the server copy (clears sent slips).
        // Guard: never wipe local slips when the reply has no usable slips.
        const received = outcome.received.filter((s) => !tombstoneIds.has(s.id));
        const remainingLocal = slipsRef.current.filter((s) => !tombstoneIds.has(s.id));
        let keptLocal = false;
        if (received.length === 0 && remainingLocal.length > 0) {
          // Guard: an empty valid reply must not wipe local slips. Keep them and still apply tombstones and files.
          keptLocal = true;
          setSlips((prev) => prev.filter((s) => !tombstoneIds.has(s.id)));
        } else {
          setSlips(() => received);
        }
        // Write received files to local store.
        for (const f of outcome.receivedFiles) {
          try {
            const bin = atob(f.data);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const blob = new Blob([bytes], { type: f.mime || "application/octet-stream" });
            await putFile(f.key, blob);
          } catch {
            // ignore file write errors
          }
        }
        setTombstones((prev) => mergeTombstones(prev, outcome.receivedTombstones));
        setLanStatus({ lastSyncAt: outcome.newLastSyncAt, error: null });
        lanRetryAttemptRef.current = 0;
        if (announce) {
          notify(
            keptLocal
              ? `LAN sync done. ${outcome.sent} sent. The PC returned no slips, so your local slips were kept.`
              : `LAN sync done. ${outcome.sent} sent, ${outcome.received.length} received.`,
            keptLocal ? "warning" : "success",
          );
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : "LAN sync failed.";
        setLanStatus((prev) => ({ ...prev, error: message }));
        if (announce) notify(message, "error");
        scheduleLanRetry();
      } finally {
        lanSyncingRef.current = false;
      }
    },
    [notify, setSlips, setTombstones],
  );

  const scheduleLanRetry = useCallback(() => {
    if (lanRetryTimerRef.current) window.clearTimeout(lanRetryTimerRef.current);
    const attempt = lanRetryAttemptRef.current;
    if (attempt >= 3) {
      lanRetryAttemptRef.current = 0;
      return;
    }
    const delay = 5000 * Math.pow(2, attempt);
    lanRetryAttemptRef.current = attempt + 1;
    lanRetryTimerRef.current = window.setTimeout(() => void runLanSync(false), delay);
  }, [runLanSync]);

  useEffect(() => {
    const cloud = settings.cloud;
    if (!cloud?.url || !cloud?.token) return;
    void runCloudSync(false);
    const timer = window.setInterval(() => void runCloudSync(false), 3000);
    return () => window.clearInterval(timer);
  }, [settings.cloud?.url, settings.cloud?.token, runCloudSync]);

  useEffect(() => {
    const cfg = settings.lanSync;
    if (!cfg?.host || window.erpDesktop) return;
    void runLanSync(false);
    const timer = window.setInterval(() => void runLanSync(false), 10000);
    return () => window.clearInterval(timer);
  }, [settings.lanSync?.host, settings.lanSync?.port, settings.lanSync?.secure, settings.lanSync?.token, runLanSync]);

  // Allow the Android background sync service to trigger a LAN sync in this WebView.
  useEffect(() => {
    window.__erpBackgroundSync = () => void runLanSync(false);
    return () => {
      delete window.__erpBackgroundSync;
    };
  }, [runLanSync]);

  // Tell Android whether background sync should run while the app is in the background.
  useEffect(() => {
    const enabled = Boolean(settings.lanSync?.host && settings.lanSync?.token) && !window.erpDesktop;
    try {
      window.ErpAndroid?.setBackgroundSyncEnabled?.(enabled);
    } catch {
      // Ignore on platforms without the Android bridge.
    }
  }, [settings.lanSync?.host]);

  const handleCloudChange = useCallback((cloud: CloudConfig | undefined) => {
    const prev = settingsRef.current.cloud;
    if (!cloud || !prev || cloud.url !== prev.url || cloud.email !== prev.email) {
      setCloudStatus(DEFAULT_CLOUD_STATUS);
    }
    setSettings((prev) => ({ ...prev, cloud }));
  }, []);

  const activeTab = tab;

  if (!user) {
    return (
      <>
        <SignIn
          busy={false}
          onLocal={(email, name) => {
            setUser({ email, name, mode: "local" });
            notify("Signed in in local mode. Data stays on this device.", "info");
          }}
          onError={(m) => notify(m, "error")}
        />
        <Toasts toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
      </>
    );
  }

  const navItems: { id: Tab; label: string; icon: typeof InboxIcon; badge?: number }[] = [
    { id: "inbox", label: "Capture Inbox", icon: InboxIcon, badge: slips.filter((s) => s.status === "needs_review" || s.status === "processing").length },
    { id: "register", label: "Expense Register", icon: BookOpen },
    { id: "settings", label: "Settings", icon: SettingsIcon },
  ];

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark"><Receipt size={22} /></span>
          <div>
            <strong>Expense Capture</strong>
            <small>ERP · slips to ledger</small>
          </div>
        </div>
        <nav className="nav">
          {navItems.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${activeTab === item.id ? "active" : ""}`}
              onClick={() => setTab(item.id)}
            >
              <item.icon size={18} />
              <span>{item.label}</span>
              {item.badge ? <em>{item.badge}</em> : null}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="copyright">Copyright Morné Rossouw @ Omni-Tech 2026</div>
          <div className="cloud-pill">
            <span>{settings.cloud?.token ? "Cloud linked" : "Local only"}</span>
          </div>
          <div className="user-card">
            <span className="avatar">{(user.name || user.email).slice(0, 1).toUpperCase()}</span>
            <div>
              <strong>{user.name}</strong>
              <small>{user.email}</small>
            </div>
            <button className="icon-btn" title="Sign out" onClick={handleSignOut}><LogOut size={16} /></button>
          </div>
        </div>
      </aside>

      <main className="main">
        <div className="mobile-top">
          <div className="brand">
            <span className="brand-mark"><Receipt size={20} /></span>
            <strong>Expense Capture ERP</strong>
          </div>
          <button className="icon-btn" title="Sign out" onClick={handleSignOut}><LogOut size={18} /></button>
        </div>
        <nav className="mobile-nav" aria-label="Sections">
          {navItems.map((item) => (
            <button
              key={item.id}
              className={`mobile-nav-item ${activeTab === item.id ? "active" : ""}`}
              onClick={() => setTab(item.id)}
            >
              <item.icon size={16} />
              <span>{item.label}</span>
              {item.badge ? <em>{item.badge}</em> : null}
            </button>
          ))}
        </nav>

        {activeTab === "inbox" && (
          <Inbox
            slips={slips}
            progress={progress}
            settings={settings}
            user={user}
            desktop={Boolean(window.erpDesktop)}
            nativeMobile={isNativeMobile()}
            onFiles={(files) => processFiles(files, window.erpDesktop ? "desktop" : isNativeMobile() ? "android" : "web")}
            onCameraFiles={(files) => processFiles(files, isNativeMobile() ? "android" : "web")}
            onManual={() => setImagePrompt({ kind: "manual" })}
            onVoice={() => setVoiceOpen(true)}
            onReview={(id) => setActiveReviewId(id)}
            onDiscard={handleDiscard}
            onNotify={notify}
          />
        )}

        {activeTab === "register" && (
          <Register
            slips={slips.filter((s) => s.status === "posted")}
            settings={settings}
            onCorrect={(id) => setCorrectingId(id)}
            onNotify={notify}
          />
        )}

        {activeTab === "settings" && (
          <Settings
            settings={settings}
            slips={slips}
            onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
            onResetData={handleResetData}
            onNotify={notify}
            onCloudChange={handleCloudChange}
            onCloudSyncNow={() => void runCloudSync(true)}
            cloudStatus={cloudStatus}
            onLanSyncNow={(config, announce) => void runLanSync(announce ?? true, config)}
            lanStatus={lanStatus}
          />
        )}
      </main>

      {activeReview && (
        <ReviewDialog
          key={`review-${activeReview.id}`}
          mode="review"
          record={activeReview}
          postedSlips={slips.filter((s) => s.status === "posted")}
          accounts={settings.accounts}
          currency={settings.currency}
          analysisFieldNames={settings.analysisFieldNames}
          contraAccounts={settings.contraAccounts}
          onSubmit={(values) => void handlePost(activeReview.id, values)}
          onLater={() => {
            setDismissed((prev) => new Set(prev).add(activeReview.id));
            setActiveReviewId(null);
          }}
          onDiscard={() => void handleDiscard(activeReview.id)}
          onAttachFile={handleAttachFile}
        />
      )}

      {voiceOpen && (
        <VoiceEntry
          accounts={settings.accounts}
          currency={settings.currency}
          analysisFieldNames={settings.analysisFieldNames}
          contraAccounts={settings.contraAccounts}
          onClose={() => setVoiceOpen(false)}
          onNotify={notify}
          onSubmit={(values) => {
            setVoiceOpen(false);
            setImagePrompt({ kind: "voice", values });
          }}
        />
      )}

      {correcting && (
        <ReviewDialog
          key={`correct-${correcting.id}`}
          mode="correct"
          record={correcting}
          postedSlips={slips.filter((s) => s.status === "posted")}
          accounts={settings.accounts}
          currency={settings.currency}
          analysisFieldNames={settings.analysisFieldNames}
          contraAccounts={settings.contraAccounts}
          onSubmit={(values) => handleCorrect(correcting.id, values)}
          onLater={() => setCorrectingId(null)}
          onAttachFile={handleAttachFile}
        />
      )}

      {imagePrompt && (
        <div className="modal-overlay" role="presentation" style={{ zIndex: 100 }} onMouseDown={(e) => { if (e.target === e.currentTarget) setImagePrompt(null); }}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="Capture image prompt">
            <h2>Would you like to capture an image of the slip?</h2>
            <p className="muted">Choose Yes to attach a photo for filing, or No to skip.</p>
            <div className="modal-actions" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn btn-ghost" onClick={() => handleImagePromptAnswer("no")}>No</button>
              <button type="button" className="btn btn-primary" onClick={() => handleImagePromptAnswer("yes")}>Yes</button>
            </div>
          </div>
        </div>
      )}

      <input
        ref={attachInputRef}
        type="file"
        accept="image/*,application/pdf"
        className="hidden-input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file && attachTargetId) void handleAttachFile(attachTargetId, file);
          setAttachTargetId(null);
          if (attachInputRef.current) attachInputRef.current.value = "";
        }}
      />

      <Toasts toasts={toasts} onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))} />
    </div>
  );
}