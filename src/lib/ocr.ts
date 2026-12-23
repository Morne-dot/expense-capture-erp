import { createWorker } from "tesseract.js";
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
 * OCR an image or a scanned PDF. Returns the plain text found in the document.
 */
export async function ocrDocument(
  blob: Blob,
  fileName: string,
  onProgress?: (percent: number) => void,
): Promise<string> {
  const pages: Blob[] = isPdfFile(blob, fileName) ? await pdfToImages(await blob.arrayBuffer()) : [blob];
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
      const result = await worker.recognize(page);
      texts.push(result.data.text);
    }
    return texts.join("\n");
  } finally {
    await worker.terminate();
  }
}
