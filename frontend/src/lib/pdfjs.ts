"use client";

import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";

export type PdfZoomMode = "fit-page" | "fit-width" | "custom";

export interface PdfRenderMetrics {
  scale: number;
  zoomPercent: number;
  cssWidth: number;
  cssHeight: number;
}

const PDF_POINTS_PER_CSS_INCH = 72 / 96; // 0.75 (CSS 96dpi / PDF 72pt)

let pdfjsModulePromise: Promise<typeof import("pdfjs-dist")> | null = null;

async function getPdfJs() {
  if (!pdfjsModulePromise) {
    pdfjsModulePromise = import("pdfjs-dist").then((mod) => {
      if (typeof window !== "undefined") {
        const basePath = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/+$/, "");
        mod.GlobalWorkerOptions.workerSrc = `${basePath}/pdf.worker.min.js`;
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

/**
 * Render a PDF page at an exact responsive zoom mode (fit-page, fit-width, or custom scale).
 * Returns the active RenderTask and resolved scale/dimensions for UI zoom readouts.
 */
export async function renderPdfPageResponsive(
  doc: PDFDocumentProxy,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  opts: {
    availWidth: number;
    availHeight: number;
    zoomMode: PdfZoomMode;
    customScale: number;
    extraRotation?: 0 | 90 | 180 | 270;
  }
): Promise<{ task: RenderTask; metrics: PdfRenderMetrics }> {
  const page = await doc.getPage(pageNumber);
  const totalRotation = (page.rotate + (opts.extraRotation ?? 0)) % 360;
  const baseViewport = page.getViewport({ scale: 1, rotation: totalRotation });
  const baseW = Math.max(1, baseViewport.width);
  const baseH = Math.max(1, baseViewport.height);

  const fitWidthScale = Math.max(0.2, opts.availWidth / baseW);
  const fitPageScale = Math.max(0.2, Math.min(opts.availWidth / baseW, opts.availHeight / baseH));

  const cssScale =
    opts.zoomMode === "fit-page"
      ? fitPageScale
      : opts.zoomMode === "fit-width"
        ? fitWidthScale
        : Math.max(0.25, Math.min(3.5, opts.customScale));

  const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
  const viewport = page.getViewport({ scale: cssScale * dpr, rotation: totalRotation });

  const cssWidth = Math.max(1, Math.round(viewport.width / dpr));
  const cssHeight = Math.max(1, Math.round(viewport.height / dpr));

  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${cssHeight}px`;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2D canvas context unavailable.");
  }
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const task = page.render({ canvasContext: ctx, viewport });
  const zoomPercent = Math.max(10, Math.round(cssScale * PDF_POINTS_PER_CSS_INCH * 100));
  return {
    task,
    metrics: { scale: cssScale, zoomPercent, cssWidth, cssHeight },
  };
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
