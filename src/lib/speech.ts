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
      reject(new Error("Speech recognition is not supported in this browser."));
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
        finish(null, new Error("Network error: speech recognition needs an internet connection. Type your sentence instead."));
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