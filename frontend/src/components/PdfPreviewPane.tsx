"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import {
  loadPdfDocument,
  parsePageRangeSet,
  renderPdfPageToCanvas,
  renderPdfThumbnailDataUrl,
} from "@/lib/pdfjs";

interface PdfPreviewPaneProps {
  file: Blob;
  title?: string;
  monochrome?: boolean;
  pageRange?: string;
  onPageCount?: (count: number) => void;
}

export function PdfPreviewPane({
  file,
  title = "PDF Preview",
  monochrome = false,
  pageRange = "",
  onPageCount,
}: PdfPreviewPaneProps) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [thumbnails, setThumbnails] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);

  const includedPages = useMemo(
    () => parsePageRangeSet(pageRange, numPages),
    [pageRange, numPages]
  );

  // Load PDF document when blob changes
  useEffect(() => {
    let cancelled = false;
    let loadedDoc: PDFDocumentProxy | null = null;
    setLoading(true);
    setError("");
    setDoc(null);
    setNumPages(0);
    setCurrentPage(1);
    setThumbnails({});

    void loadPdfDocument(file)
      .then((pdf) => {
        if (cancelled) {
          void pdf.destroy();
          return;
        }
        loadedDoc = pdf;
        setDoc(pdf);
        setNumPages(pdf.numPages);
        onPageCount?.(pdf.numPages);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to load PDF preview.");
        setLoading(false);
      });

    return () => {
      cancelled = true;
      if (loadedDoc) void loadedDoc.destroy();
    };
  }, [file, onPageCount]);

  // Render active page into main canvas
  useEffect(() => {
    if (!doc || !canvasRef.current || currentPage < 1 || currentPage > doc.numPages) return;
    let cancelled = false;
    renderTaskRef.current?.cancel();
    const width = Math.max(240, Math.min(540, (containerRef.current?.clientWidth || 380) - 24));

    void renderPdfPageToCanvas(doc, currentPage, canvasRef.current, width, 0)
      .then((task) => {
        if (cancelled) {
          task.cancel();
          return;
        }
        renderTaskRef.current = task;
        return task.promise;
      })
      .catch(() => {
        // Ignore cancelled render task errors
      });

    return () => {
      cancelled = true;
      renderTaskRef.current?.cancel();
    };
  }, [doc, currentPage]);

  // Render lightweight thumbnails sequentially for multi-page PDFs (up to first 40 pages)
  useEffect(() => {
    if (!doc || doc.numPages <= 1) return;
    let cancelled = false;
    const maxThumbs = Math.min(doc.numPages, 40);

    async function buildThumbs() {
      if (!doc) return;
      for (let p = 1; p <= maxThumbs; p += 1) {
        if (cancelled) return;
        try {
          const url = await renderPdfThumbnailDataUrl(doc, p, 120);
          if (cancelled) return;
          setThumbnails((prev) => ({ ...prev, [p]: url }));
        } catch {
          // Ignore individual thumb render failures
        }
      }
    }

    void buildThumbs();
    return () => {
      cancelled = true;
    };
  }, [doc]);

  const currentExcluded = includedPages !== null && !includedPages.has(currentPage);

  return (
    <div className="flex flex-col rounded-xl border border-slate-800 bg-slate-950/80 overflow-hidden min-w-0">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3 py-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-slate-300">
          <i className="fa-solid fa-file-pdf text-sky-400" />
          <span>{title}</span>
          {numPages > 0 && (
            <span className="font-mono text-[11px] text-slate-500">
              ({includedPages ? `${includedPages.size}/${numPages}` : numPages}p)
            </span>
          )}
        </span>

        {numPages > 1 && (
          <div className="flex items-center gap-1 font-mono text-[11px]">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="rounded-md border border-slate-700 bg-slate-900 hover:border-sky-500/50 disabled:opacity-35 px-2 py-0.5 text-slate-200"
              aria-label="Previous page"
            >
              <i className="fa-solid fa-chevron-left text-[10px]" />
            </button>
            <span className="px-1.5 text-slate-300">
              {currentPage} / {numPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= numPages}
              onClick={() => setCurrentPage((p) => Math.min(numPages, p + 1))}
              className="rounded-md border border-slate-700 bg-slate-900 hover:border-sky-500/50 disabled:opacity-35 px-2 py-0.5 text-slate-200"
              aria-label="Next page"
            >
              <i className="fa-solid fa-chevron-right text-[10px]" />
            </button>
          </div>
        )}
      </div>

      {/* Main Canvas Stage */}
      <div
        ref={containerRef}
        className="relative flex min-h-[240px] max-h-[420px] items-center justify-center overflow-auto bg-[#05070c] p-3"
      >
        {loading && (
          <div className="flex items-center gap-2 font-mono text-xs text-slate-400">
            <i className="fa-solid fa-spinner fa-spin text-sky-400" />
            <span>Rendering PDF preview...</span>
          </div>
        )}
        {error && (
          <div className="font-mono text-xs text-rose-300 text-center px-3 break-words">
            {error}
          </div>
        )}
        {!loading && !error && (
          <div className="relative inline-block shadow-2xl">
            <canvas
              ref={canvasRef}
              className={`max-w-full h-auto rounded-sm transition ${
                monochrome ? "grayscale" : ""
              } ${currentExcluded ? "opacity-35" : ""}`}
            />
            {currentExcluded && (
              <div className="absolute inset-0 flex items-center justify-center">
                <span className="rounded-lg border border-amber-500/50 bg-slate-950/90 px-2.5 py-1 font-mono text-[11px] font-semibold text-amber-300">
                  Excluded by page range
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Multi-page Thumbnail Rail */}
      {numPages > 1 && (
        <div className="flex gap-2 overflow-x-auto border-t border-slate-800 bg-slate-950/90 p-2.5">
          {Array.from({ length: numPages }, (_, idx) => idx + 1).map((pageNum) => {
            const active = pageNum === currentPage;
            const excluded = includedPages !== null && !includedPages.has(pageNum);
            const thumb = thumbnails[pageNum];
            return (
              <button
                key={pageNum}
                type="button"
                onClick={() => setCurrentPage(pageNum)}
                className={`group relative shrink-0 flex flex-col items-center gap-1 rounded-lg border p-1 transition ${
                  active
                    ? "border-sky-400 bg-sky-500/15"
                    : "border-slate-800 bg-slate-900/70 hover:border-slate-600"
                } ${excluded ? "opacity-40" : ""}`}
              >
                <div className="flex h-16 w-12 items-center justify-center overflow-hidden rounded bg-white">
                  {thumb ? (
                    <img
                      src={thumb}
                      alt={`Page ${pageNum}`}
                      className={`h-full w-full object-contain ${monochrome ? "grayscale" : ""}`}
                    />
                  ) : (
                    <span className="font-mono text-[10px] text-slate-400">{pageNum}</span>
                  )}
                </div>
                <span
                  className={`font-mono text-[10px] ${
                    active ? "text-sky-300 font-semibold" : "text-slate-400"
                  }`}
                >
                  p.{pageNum}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
