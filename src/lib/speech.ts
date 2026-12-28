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
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    if (cap?.isNativePlatform?.()) {
      try {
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
    return true;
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
    let gotResult = false;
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
      gotResult = true;
      const transcript = e?.results?.[0]?.[0]?.transcript ?? "";
      finish(transcript);
    };
    rec.onerror = (e: any) => {
      const code = e?.error ? String(e.error) : "Speech recognition error";
      if (code === "not-allowed" || code === "service-not-allowed") {
        finish(null, new Error("Microphone permission denied. Please allow microphone access in your browser or device settings."));
      } else if (code === "network") {
        attemptLocalModel().then((text) => finish(text)).catch(() => finish(null, new Error("Network error: speech recognition needs an internet connection. Type your sentence instead.")));
      } else {
        finish(null, new Error(code));
      }
    };
    rec.onend = () => {
      if (!gotResult) finish("");
    };

    try {
      rec.start();
    } catch (err) {
      finish(null, err instanceof Error ? err : new Error("Could not start listening."));
    }
  });
}

/**
 * Tier 2: Local ASR using @xenova/transformers Whisper model.
 * Captures a short audio clip from the microphone using MediaRecorder,
 * then transcribes it with the Whisper tiny English model.
 * Returns the transcript text, or throws if the model fails to load.
 */
async function attemptLocalModel(): Promise<string> {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error("No microphone access. Type your sentence instead.");
  }

  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });

  // Record a short audio clip (up to 5 seconds).
  const mimeType = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "audio/mp4";
  const recorder = new MediaRecorder(stream, { mimeType });
  const chunks: Blob[] = [];

  return new Promise<string>((resolve, reject) => {
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      try {
        const blob = new Blob(chunks, { type: mimeType });
        const url = URL.createObjectURL(blob);
        const { pipeline } = await import("@xenova/transformers");
        const transcriber = await pipeline("automatic-speech-recognition", "Xenova/whisper-tiny.en");
        const output = await transcriber(url);
        URL.revokeObjectURL(url);
        const text = Array.isArray(output) ? (output[0] as { text?: string })?.text : (output as { text?: string })?.text;
        resolve(text ?? "");
      } catch (err) {
        reject(err instanceof Error ? err : new Error("Local model failed. Type your sentence instead."));
      }
    };
    recorder.onerror = () => {
      stream.getTracks().forEach((t) => t.stop());
      reject(new Error("Recording failed. Type your sentence instead."));
    };

    recorder.start();
    window.setTimeout(() => {
      if (recorder.state === "recording") recorder.stop();
    }, 5000);
  });
}
