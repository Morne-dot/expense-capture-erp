#!/usr/bin/env node
/**
 * Download the Whisper tiny English model and ONNX wasm files into public/
 * so voice recognition works offline (web, desktop, Android).
 * Files are cached: existing files are skipped.
 * Usage: node scripts/fetch-whisper.mjs
 */

import { cpSync, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const root = resolve(process.cwd());
const MODEL_ID = "Xenova/whisper-tiny.en";
const modelDir = join(root, "public", "whisper", ...MODEL_ID.split("/"));
const ortDir = join(root, "public", "ort");
const base = `https://huggingface.co/${MODEL_ID}/resolve/main/`;

const MODEL_FILES = [
  "config.json",
  "generation_config.json",
  "preprocessor_config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "added_tokens.json",
  "special_tokens_map.json",
  "vocab.json",
  "merges.txt",
  "normalizer.json",
  "onnx/encoder_model_quantized.onnx",
  "onnx/decoder_model_merged_quantized.onnx",
];

async function download(url, dest) {
  if (existsSync(dest) && statSync(dest).size > 0) {
    console.log(`skip  ${dest.slice(root.length + 1)}`);
    return;
  }
  console.log(`fetch ${url}`);
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  mkdirSync(dirname(dest), { recursive: true });
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(dest, buf);
  console.log(`saved ${dest.slice(root.length + 1)} (${(buf.length / 1048576).toFixed(1)} MB)`);
}

async function main() {
  for (const file of MODEL_FILES) {
    await download(base + file, join(modelDir, ...file.split("/")));
  }

  const dist = join(root, "node_modules", "onnxruntime-web", "dist");
  if (!existsSync(dist)) {
    throw new Error("onnxruntime-web is not installed. Run npm install first.");
  }
  mkdirSync(ortDir, { recursive: true });
  for (const name of [
    "ort-wasm.wasm",
    "ort-wasm-simd.wasm",
    "ort-wasm-threaded.wasm",
    "ort-wasm-simd-threaded.wasm",
    "ort-wasm-threaded.worker.js",
  ]) {
    const src = join(dist, name);
    if (existsSync(src)) cpSync(src, join(ortDir, name));
  }
  console.log("Whisper model and ONNX wasm files are ready in public/.");
}

main().catch((err) => {
  console.error("Could not bundle Whisper:", err instanceof Error ? err.message : err);
  process.exit(1);
});
