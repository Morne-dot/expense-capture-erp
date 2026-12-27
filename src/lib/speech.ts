/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

export function isSpeechSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    ("SpeechRecognition" in window || "webkitSpeechRecognition" in window)
  );
}

/** Request microphone permission (needed on Android WebView). */
export async function requestMicPermission(): Promise<boolean> {
  try {
    // On Android (native), try Capacitor permissions if available
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    if (cap?.isNativePlatform?.()) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const perms = (window as any).Capacitor?.Plugins?.Permissions;
        if (perms?.request) {
          await perms.request({ name: "microphone" });
        }
      } catch {
        // fall through to getUserMedia
      }
    }
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      return true;
    }
    return true; // assume granted on desktop
  } catch {
    return false;
  }
}

export function listenOnce(lang = "en-ZA", timeoutMs = 12000): Promise<string> {
  return new Promise((resolve, reject) => {
    const Ctor =
      (window as unknown as { SpeechRecognition?: new () => any }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => any }).webkitSpeechRecognition;
    if (!Ctor) {
      reject(new Error("Speech recognition is not supported in this browser. Type your sentence instead."));
      return;
    }
    const rec = new Ctor();
    rec.lang = lang;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.continuous = false;

    let settled = false;
    const finish = (value: string | null, err?: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try {
        rec.stop();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else resolve(value ?? "");
    };

    const timer = window.setTimeout(() => finish(null, new Error("Listening timed out.")), timeoutMs);

    rec.onresult = (e: any) => {
      const transcript = e?.results?.[0]?.[0]?.transcript ?? "";
      finish(transcript);
    };
    rec.onerror = (e: any) => {
      const code = e?.error ? String(e.error) : "Speech recognition error";
      if (code === "not-allowed" || code === "service-not-allowed") {
        finish(null, new Error("Microphone permission denied. Please allow microphone access in your browser or device settings."));
      } else if (code === "network") {
        if (!navigator.onLine) {
          // Tier 2: no internet — try local minimal model
          attemptLocalModel().then((text) => finish(text)).catch(() => finish(null, new Error("No internet connection and no local model available. Type your sentence instead.")));
        } else {
          // Tier 2: internet available but network error — try local model as fallback
          attemptLocalModel().then((text) => finish(text)).catch(() => finish(null, new Error("Network error: speech recognition needs an internet connection. Type your sentence instead.")));
        }
      } else {
        finish(null, new Error(code));
      }
    };
    rec.onend = () => {
      // If no result arrived, resolve with empty string.
      finish("");
    };

    try {
      rec.start();
    } catch (err) {
      finish(null, err instanceof Error ? err : new Error("Could not start listening."));
    }
  });
}

/** Tier 2: Attempt a local minimal-model ASR. Returns transcript or throws. */
async function attemptLocalModel(): Promise<string> {
  // Placeholder for a WASM-based local ASR (e.g. Vosk tiny model ~5-10MB).
  // To enable: install vosk-browser, load the model, and run inference here.
  // For now, reject so callers fall through to Tier 3 (manual text entry).
  throw new Error("Local model not yet configured.");
}

/** Tier 3: Manual text entry is always available via the textarea in VoiceEntry. */
export function isOffline(): boolean {
  return typeof navigator !== "undefined" && !navigator.onLine;
}