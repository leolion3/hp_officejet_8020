"use client";

import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";

let pdfjsModulePromise: Promise<typeof import("pdfjs-dist")> | null = null;

async function getPdfJs() {
  if (!pdfjsModulePromise) {
    pdfjsModulePromise = import("pdfjs-dist").then((mod) => {
      if (typeof window !== "undefined") {
        mod.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.js";
      }
      return mod;
    });
  }
  return pdfjsModulePromise;
}

export async function loadPdfDocument(blob: Blob): Promise<PDFDocumentProxy> {
  const pdfjs = await getPdfJs();
  const buffer = await blob.arrayBuffer();
  const data = new Uint8Array(buffer.slice(0));
  const loadingTask = pdfjs.getDocument({ data });
  return loadingTask.promise;
}

export async function renderPdfPageToCanvas(
  doc: PDFDocumentProxy,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  targetCssWidth: number,
  extraRotation: 0 | 90 | 180 | 270 = 0
): Promise<RenderTask> {
  const page = await doc.getPage(pageNumber);
  const totalRotation = (page.rotate + extraRotation) % 360;
  const baseViewport = page.getViewport({ scale: 1, rotation: totalRotation });
  const cssScale = Math.max(0.25, targetCssWidth / Math.max(1, baseViewport.width));
  const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
  const viewport = page.getViewport({ scale: cssScale * dpr, rotation: totalRotation });

  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  canvas.style.width = `${Math.round(viewport.width / dpr)}px`;
  canvas.style.height = `${Math.round(viewport.height / dpr)}px`;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2D canvas context unavailable.");
  }
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  return page.render({ canvasContext: ctx, viewport });
}

export async function renderPdfThumbnailDataUrl(
  doc: PDFDocumentProxy,
  pageNumber: number,
  maxWidth = 180
): Promise<string> {
  const page = await doc.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });
  const scale = Math.max(0.15, maxWidth / Math.max(1, baseViewport.width));
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));

  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas.toDataURL("image/jpeg", 0.78);
}

/**
 * Parse a print page range like "1-3, 5" into a 1-based Set of included page numbers.
 * Returns null when spec is blank (meaning all pages are included).
 */
export function parsePageRangeSet(spec: string, totalPages: number): Set<number> | null {
  const trimmed = spec.trim();
  if (!trimmed || totalPages <= 0) return null;
  const included = new Set<number>();
  for (const raw of trimmed.split(",")) {
    const token = raw.trim();
    if (!token) continue;
    const parts = token.split("-");
    if (parts.length === 1 && /^\d+$/.test(parts[0])) {
      const p = Number(parts[0]);
      if (p >= 1 && p <= totalPages) included.add(p);
    } else if (parts.length === 2 && /^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1])) {
      const start = Math.max(1, Number(parts[0]));
      const end = Math.min(totalPages, Number(parts[1]));
      for (let p = start; p <= end; p += 1) included.add(p);
    }
  }
  return included;
}
