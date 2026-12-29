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

    const timer = window.setTimeout(() => finish(null, new Error("Listening timed out. Try again or type the sentence.")), timeoutMs);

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
        // Tier 2: local Whisper model, bundled in the app for offline use.
        listenLocal()
          .then((text) => finish(text))
          .catch(() => finish(null, new Error("Online speech recognition needs internet, and the offline model failed. Type your sentence instead.")));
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

/** Tier 2: offline speech recognition with the bundled Whisper tiny English model. */
export async function listenLocal(): Promise<string> {
  const audio = await recordMonoPcm(6000);
  if (audio.length === 0) throw new Error("No audio was recorded. Try again.");
  const transcriber = await getTranscriber();
  const output = await transcriber(audio, { task: "transcribe" });
  const text = Array.isArray(output)
    ? (output[0] as { text?: string })?.text
    : (output as { text?: string })?.text;
  return (text ?? "").trim();
}

type Transcriber = (audio: Float32Array, options?: Record<string, unknown>) => Promise<unknown>;
let transcriberPromise: Promise<Transcriber> | null = null;

function getTranscriber(): Promise<Transcriber> {
  if (!transcriberPromise) {
    transcriberPromise = (async () => {
      const { env, pipeline } = await import("@xenova/transformers");
      // All model files and ONNX wasm files are bundled under public/, so no internet is needed.
      const base = new URL("whisper/", window.location.href).href;
      env.allowRemoteModels = false;
      env.allowLocalModels = true;
      env.localModelPath = base;
      env.useBrowserCache = false;
      const wasm = env.backends?.onnx?.wasm;
      if (wasm) {
        wasm.wasmPaths = new URL("ort/", window.location.href).href;
        wasm.numThreads = 1;
        wasm.simd = true;
      }
      const pipe = await pipeline("automatic-speech-recognition", "Xenova/whisper-tiny.en", { quantized: true });
      return pipe as unknown as Transcriber;
    })().catch((err) => {
      transcriberPromise = null;
      throw err;
    });
  }
  return transcriberPromise;
}

/** Record microphone audio as 16 kHz mono PCM (the format Whisper expects). */
async function recordMonoPcm(durationMs: number): Promise<Float32Array> {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error("No microphone access. Type your sentence instead.");
  }
  const AudioCtor =
    (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtor) throw new Error("Audio recording is not supported on this device. Type your sentence instead.");

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  const ctx = new AudioCtor();
  const source = ctx.createMediaStreamSource(stream);
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  let total = 0;

  processor.onaudioprocess = (event) => {
    const data = event.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(data));
    total += data.length;
  };
  source.connect(processor);
  processor.connect(ctx.destination);

  try {
    await new Promise<void>((resolve) => window.setTimeout(resolve, durationMs));
  } finally {
    processor.onaudioprocess = null;
    try {
      processor.disconnect();
      source.disconnect();
    } catch {
      // ignore
    }
    stream.getTracks().forEach((t) => t.stop());
  }

  const sampleRate = ctx.sampleRate || 48000;
  await ctx.close().catch(() => undefined);

  if (!total) return new Float32Array(0);
  const merged = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return resampleTo16k(merged, sampleRate);
}

function resampleTo16k(input: Float32Array, inputRate: number): Float32Array {
  const targetRate = 16000;
  if (inputRate === targetRate) return input;
  const ratio = inputRate / targetRate;
  const length = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const pos = i * ratio;
    const left = Math.floor(pos);
    const right = Math.min(input.length - 1, left + 1);
    const frac = pos - left;
    output[i] = input[left] * (1 - frac) + input[right] * frac;
  }
  return output;
}
