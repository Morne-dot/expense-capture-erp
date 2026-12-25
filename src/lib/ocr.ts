import { createWorker, PSM } from "tesseract.js";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export function isPdfFile(file: Blob, name = ""): boolean {
  return file.type === "application/pdf" || /\.pdf$/i.test(name);
}

export function isSupportedFile(file: File): boolean {
  if (isPdfFile(file, file.name)) return true;
  if (file.type.startsWith("image/")) return true;
  return /\.(png|jpe?g|webp|bmp|tiff?|heic)$/i.test(file.name);
}

async function pdfToImages(data: ArrayBuffer, maxPages = 3): Promise<Blob[]> {
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(data) }).promise;
  const pages = Math.min(doc.numPages, maxPages);
  const images: Blob[] = [];
  for (let i = 1; i <= pages; i++) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) continue;
    await page.render({ canvasContext: ctx, viewport, canvas } as unknown as Parameters<typeof page.render>[0]).promise;
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (blob) images.push(blob);
  }
  await doc.destroy();
  return images;
}

/**
 * Read EXIF orientation from a JPEG blob. Returns 1-8 (1 = normal).
 */
async function readExifOrientation(blob: Blob): Promise<number> {
  if (blob.type !== "image/jpeg") return 1;
  try {
    const buf = await blob.arrayBuffer();
    const view = new DataView(buf);
    if (view.getUint16(0, false) !== 0xffd8) return 1;
    let offset = 2;
    while (offset < view.byteLength) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xffe1) {
        // APP1 (EXIF)
        offset += 2;
        if (view.getUint32(offset, false) !== 0x45786966) return 1; // "Exif"
        offset += 6;
        const tiffOffset = offset;
        const little = view.getUint16(offset, false) === 0x4949;
        const get16 = (o: number) => view.getUint16(o, little);
        const get32 = (o: number) => view.getUint32(o, little);
        const ifdOffset = get32(tiffOffset + 4);
        const numEntries = get16(tiffOffset + ifdOffset);
        for (let i = 0; i < numEntries; i++) {
          const entryOffset = tiffOffset + ifdOffset + 2 + i * 12;
          if (get16(entryOffset) === 0x0112) {
            // Orientation tag
            return get16(entryOffset + 8);
          }
        }
        return 1;
      } else if ((marker & 0xff00) === 0xff00) {
        const len = view.getUint16(offset, false);
        offset += len;
      } else {
        break;
      }
    }
  } catch {
    // ignore
  }
  return 1;
}

/**
 * Apply EXIF orientation to a canvas context by transforming.
 */
function applyOrientation(
  ctx: CanvasRenderingContext2D,
  orientation: number,
  width: number,
  height: number,
): void {
  switch (orientation) {
    case 2:
      ctx.transform(-1, 0, 0, 1, width, 0);
      break;
    case 3:
      ctx.transform(-1, 0, 0, -1, width, height);
      break;
    case 4:
      ctx.transform(1, 0, 0, -1, 0, height);
      break;
    case 5:
      ctx.transform(0, 1, 1, 0, 0, 0);
      break;
    case 6:
      ctx.transform(0, 1, -1, 0, height, 0);
      break;
    case 7:
      ctx.transform(0, -1, -1, 0, height, width);
      break;
    case 8:
      ctx.transform(0, -1, 1, 0, 0, width);
      break;
    default:
      break;
  }
}

/**
 * Prepare an image for OCR:
 * - Fix EXIF orientation (phone photos)
 * - Resize if too large (max 2000px on longest side)
 * - Enhance contrast and convert to grayscale for better OCR
 */
async function prepareImage(blob: Blob): Promise<Blob> {
  const orientation = await readExifOrientation(blob);
  const img = await createImageBitmap(blob);
  let { width, height } = img;

  // Determine canvas dimensions after orientation
  const rotated = orientation >= 5;
  const canvasW = rotated ? height : width;
  const canvasH = rotated ? width : height;

  // Resize if needed
  const maxDim = 2000;
  let scale = 1;
  if (Math.max(canvasW, canvasH) > maxDim) {
    scale = maxDim / Math.max(canvasW, canvasH);
  }
  const outW = Math.round(canvasW * scale);
  const outH = Math.round(canvasH * scale);

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return blob;

  ctx.save();
  // Scale down
  ctx.scale(scale, scale);
  applyOrientation(ctx, orientation, canvasW / scale, canvasH / scale);
  ctx.drawImage(img, 0, 0);
  ctx.restore();

  // Enhance: grayscale + contrast boost + binarization
  const imageData = ctx.getImageData(0, 0, outW, outH);
  const data = imageData.data;
  // First pass: convert to grayscale and boost contrast
  for (let i = 0; i < data.length; i += 4) {
    const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    let v = (gray - 128) * 1.6 + 128;
    v = Math.max(0, Math.min(255, v));
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
  }
  // Second pass: binarize with Otsu-like threshold
  // Calculate mean luminance
  let sum = 0, count = 0;
  for (let i = 0; i < data.length; i += 4) {
    sum += data[i];
    count++;
  }
  const mean = count > 0 ? sum / (count * 4) : 128;
  const threshold = mean;
  for (let i = 0; i < data.length; i += 4) {
    const gray = data[i];
    // Binarize: above threshold -> white (255), below -> black (0)
    const b = gray > threshold ? 255 : 0;
    data[i] = b;
    data[i + 1] = b;
    data[i + 2] = b;
  }
  ctx.putImageData(imageData, 0, 0);

  return new Promise<Blob>((resolve) => {
    canvas.toBlob((b) => resolve(b ?? blob), "image/png");
  });
}

/**
 * OCR an image or a scanned PDF. Returns the plain text found in the document.
 * Tries PSM 3 (auto) first; if result is too short, retries with PSM 6 (uniform block).
 */
export async function ocrDocument(
  blob: Blob,
  fileName: string,
  onProgress?: (percent: number) => void,
): Promise<string> {
  const pages: Blob[] = isPdfFile(blob, fileName)
    ? await pdfToImages(await blob.arrayBuffer())
    : [await prepareImage(blob)];
  if (!pages.length) throw new Error("Could not read this document.");

  const worker = await createWorker("eng", 1, {
    logger: (m) => {
      if (m.status === "recognizing text" && typeof m.progress === "number") {
        onProgress?.(Math.round(m.progress * 100));
      }
    },
  });
  try {
    const texts: string[] = [];
    for (const page of pages) {
      // Try multiple page segmentation modes and pick the one with the most text.
      const modes = [PSM.AUTO, PSM.SINGLE_BLOCK, PSM.SINGLE_COLUMN, PSM.SPARSE_TEXT];
      let bestText = "";
      for (const mode of modes) {
        try {
          await worker.setParameters({ tessedit_pageseg_mode: mode });
          const result = await worker.recognize(page);
          if (result.data.text.trim().length > bestText.trim().length) {
            bestText = result.data.text;
          }
        } catch {
          // ignore and try next mode
        }
      }
      if (!bestText.trim()) {
        // Fallback to auto mode
        await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
        const fallback = await worker.recognize(page);
        bestText = fallback.data.text;
      }

      texts.push(bestText);
    }
    return texts.join("\n");
  } finally {
    await worker.terminate();
  }
}