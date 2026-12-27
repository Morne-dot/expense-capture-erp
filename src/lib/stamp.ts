/**
 * Expense Capture ERP
 * Copyright (c) 2026 Morné Rossouw / Omni-Tech. All rights reserved.
 */

import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { formatMoney, formatDateDDMMYYYY, todayIso } from "./parse";

export interface StampMeta {
  supplier: string;
  date: string;
  amountCents: number;
  accountNumber: string;
  currency: string;
  reference: string;
  transactionNumber?: string;
  processedOn?: string;
}

async function imageToJpeg(blob: Blob): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const bitmap = await createImageBitmap(blob).catch(() => null);
  if (!bitmap) throw new Error("Could not read image for stamping.");
  const maxSide = 1600;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  bitmap.close();
  if (!out) throw new Error("Could not prepare image.");
  return { bytes: new Uint8Array(await out.arrayBuffer()), width: canvas.width, height: canvas.height };
}

interface StampPageArgs {
  pdfDoc: PDFDocument;
  pageIndex: number;
  meta: StampMeta;
}

async function drawStamp({ pdfDoc, pageIndex, meta }: StampPageArgs): Promise<void> {
  const page = pdfDoc.getPage(pageIndex);
  const { width } = page.getSize();
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const regular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const stampW = Math.min(280, width - 60);
  const stampH = 74;
  const x = width - stampW - 24;
  const y = 24;

  page.drawRectangle({
    x,
    y,
    width: stampW,
    height: stampH,
    color: rgb(1, 1, 1),
    opacity: 0.88,
    borderColor: rgb(0.06, 0.45, 0.32),
    borderWidth: 2,
    borderOpacity: 1,
  });

  page.drawText("PROCESSED", {
    x: x + 12,
    y: y + stampH - 22,
    size: 18,
    font: bold,
    color: rgb(0.06, 0.4, 0.28),
  });
  const processed = meta.processedOn ?? todayIso();
  page.drawText(`Date: ${processed}  Ref: ${meta.reference.slice(0, 10)}`, {
    x: x + 12,
    y: y + stampH - 40,
    size: 8.5,
    font: regular,
    color: rgb(0.1, 0.1, 0.1),
  });
  const line3 = `${meta.supplier.slice(0, 30)} | ${formatDateDDMMYYYY(meta.date)} | ${formatMoney(meta.amountCents, meta.currency)}${meta.transactionNumber ? ` | TXN ${meta.transactionNumber.slice(0, 16)}` : ""}`;
  page.drawText(line3.slice(0, 58), {
    x: x + 12,
    y: y + stampH - 53,
    size: 7.5,
    font: regular,
    color: rgb(0.25, 0.25, 0.25),
  });
  page.drawText(`Account: ${meta.accountNumber}`, {
    x: x + 12,
    y: y + 12,
    size: 8,
    font: bold,
    color: rgb(0.1, 0.1, 0.1),
  });
}

/** Create the filed PDF copy with a visible PROCESSED stamp. Images are converted to PDF. */
export async function createStampedPdf(original: Blob, contentType: string, meta: StampMeta): Promise<Blob> {
  const pdfDoc = await PDFDocument.create();
  const isPdf = contentType === "application/pdf";
  let stampPages: number[] = [];

  if (isPdf) {
    const source = await PDFDocument.load(await original.arrayBuffer(), { ignoreEncryption: true });
    const copied = await pdfDoc.copyPages(source, source.getPageIndices());
    for (const page of copied) pdfDoc.addPage(page);
    stampPages = copied.length > 1 ? [0, copied.length - 1] : [0];
  } else {
    const img = await imageToJpeg(original);
    const pageW = 595.28;
    const pageH = 841.89;
    const margin = 28;
    const page = pdfDoc.addPage([pageW, pageH]);
    // imageToJpeg always returns JPEG bytes, so embed them as JPEG whatever the source format was.
    const embed = await pdfDoc.embedJpg(img.bytes);
    const scale = Math.min((pageW - margin * 2) / embed.width, (pageH - margin * 2 - 90) / embed.height, 1);
    const drawW = embed.width * scale;
    const drawH = embed.height * scale;
    page.drawImage(embed, {
      x: (pageW - drawW) / 2,
      y: pageH - margin - drawH,
      width: drawW,
      height: drawH,
    });
    stampPages = [0];
  }

  for (const index of stampPages) {
    await drawStamp({ pdfDoc, pageIndex: index, meta });
  }

  pdfDoc.setTitle(`Processed slip - ${meta.supplier} - ${meta.date}`);
  pdfDoc.setSubject(`Expense slip filed ${meta.processedOn ?? todayIso()}`);
  const bytes = await pdfDoc.save();
  return new Blob([bytes.slice().buffer as ArrayBuffer], { type: "application/pdf" });
}

export function filedFileName(meta: Pick<StampMeta, "date" | "supplier" | "reference">): string {
  const safeSupplier = meta.supplier.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 28) || "supplier";
  const shortRef = meta.reference.replace(/[^a-z0-9]/gi, "").slice(0, 8) || "slip";
  return `${meta.date}_${safeSupplier}_${shortRef}.pdf`;
}
