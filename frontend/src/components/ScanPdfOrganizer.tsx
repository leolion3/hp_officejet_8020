"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import {
  loadPdfDocument,
  renderPdfPageResponsive,
  renderPdfThumbnailDataUrl,
  type PdfZoomMode,
} from "@/lib/pdfjs";
import { DocForgeSavePanel } from "@/components/DocForgeSaveModal";
import type { PrinterApiClient } from "@/lib/printerApi";
import type { DocForgeStatus, PdfPageOperation } from "@/types/printer";

interface OrganizerPage {
  uid: string;
  originalIndex: number; // 0-based page index in source PDF
  rotation: 0 | 90 | 180 | 270;
}

interface ScanPdfOrganizerProps {
  api: PrinterApiClient;
  blob: Blob;
  initialFilename: string;
  docForgeStatus?: DocForgeStatus | null;
  scanSource?: string;
  onDownloadComplete: (filename: string, sizeBytes: number, pageCount: number) => void;
  onClose: () => void;
}

export function ScanPdfOrganizer({
  api,
  blob,
  initialFilename,
  docForgeStatus,
  scanSource = "scanner",
  onDownloadComplete,
  onClose,
}: ScanPdfOrganizerProps) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [totalSourcePages, setTotalSourcePages] = useState(0);
  const [pages, setPages] = useState<OrganizerPage[]>([]);
  const [selectedUid, setSelectedUid] = useState<string>("");
  const [thumbnails, setThumbnails] = useState<Record<number, string>>({});
  const [zoomMode, setZoomMode] = useState<PdfZoomMode>("fit-page");
  const [customScale, setCustomScale] = useState(1.0);
  const [effectiveScale, setEffectiveScale] = useState(1.0);
  const [zoomPercent, setZoomPercent] = useState(100);
  const [stageSize, setStageSize] = useState({ width: 520, height: 600 });
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [filename, setFilename] = useState(() => initialFilename.replace(/\.pdf$/i, ""));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showDocForgeSave, setShowDocForgeSave] = useState(false);
  const [error, setError] = useState("");

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);

  useEffect(() => {
    setFilename(initialFilename.replace(/\.pdf$/i, ""));
  }, [initialFilename]);

  // Measure preview stage responsively so default fit-page adapts to screen & document size
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof window === "undefined") return;

    const measure = () => {
      const targetHeight = Math.max(380, Math.min(760, Math.round(window.innerHeight * 0.62)));
      const nextWidth = Math.max(240, el.clientWidth - 24);
      setStageSize((prev) =>
        Math.abs(prev.width - nextWidth) > 4 || Math.abs(prev.height - targetHeight) > 8
          ? { width: nextWidth, height: targetHeight }
          : prev
      );
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  // Load scanned PDF via PDF.js
  useEffect(() => {
    let cancelled = false;
    let loadedDoc: PDFDocumentProxy | null = null;
    setLoading(true);
    setError("");
    setDoc(null);
    setPages([]);
    setThumbnails({});
    setZoomMode("fit-page");

    void loadPdfDocument(blob)
      .then((pdf) => {
        if (cancelled) {
          void pdf.destroy();
          return;
        }
        loadedDoc = pdf;
        const initial: OrganizerPage[] = Array.from({ length: pdf.numPages }, (_, idx) => ({
          uid: `src-${idx}`,
          originalIndex: idx,
          rotation: 0,
        }));
        setDoc(pdf);
        setTotalSourcePages(pdf.numPages);
        setPages(initial);
        setSelectedUid(initial[0]?.uid ?? "");
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to parse scanned PDF.");
        setLoading(false);
      });

    return () => {
      cancelled = true;
      if (loadedDoc) void loadedDoc.destroy();
    };
  }, [blob]);

  // Render thumbnails sequentially
  useEffect(() => {
    if (!doc) return;
    let cancelled = false;

    async function renderAllThumbs() {
      if (!doc) return;
      for (let i = 0; i < doc.numPages; i += 1) {
        if (cancelled) return;
        try {
          const url = await renderPdfThumbnailDataUrl(doc, i + 1, 180);
          if (cancelled) return;
          setThumbnails((prev) => ({ ...prev, [i]: url }));
        } catch {
          // Ignore individual thumbnail error
        }
      }
    }

    void renderAllThumbs();
    return () => {
      cancelled = true;
    };
  }, [doc]);

  const selectedIndex = useMemo(() => {
    const idx = pages.findIndex((p) => p.uid === selectedUid);
    return idx >= 0 ? idx : 0;
  }, [pages, selectedUid]);

  const selectedPage = pages[selectedIndex] ?? null;

  // Render active page into split-screen main preview canvas with smart zoom
  useEffect(() => {
    if (!doc || !selectedPage || !canvasRef.current) return;
    let cancelled = false;
    renderTaskRef.current?.cancel();

    void renderPdfPageResponsive(doc, selectedPage.originalIndex + 1, canvasRef.current, {
      availWidth: stageSize.width,
      availHeight: stageSize.height,
      zoomMode,
      customScale,
      extraRotation: selectedPage.rotation,
    })
      .then(({ task, metrics }) => {
        if (cancelled) {
          task.cancel();
          return;
        }
        renderTaskRef.current = task;
        setEffectiveScale(metrics.scale);
        setZoomPercent(metrics.zoomPercent);
        return task.promise;
      })
      .catch(() => {
        // Ignore canceled render
      });

    return () => {
      cancelled = true;
      renderTaskRef.current?.cancel();
    };
  }, [doc, selectedPage, stageSize, zoomMode, customScale]);

  const isModified = useMemo(() => {
    if (pages.length !== totalSourcePages) return true;
    return pages.some((p, idx) => p.originalIndex !== idx || p.rotation !== 0);
  }, [pages, totalSourcePages]);

  function stepZoom(factor: number) {
    const next = Math.max(0.25, Math.min(3.5, Number((effectiveScale * factor).toFixed(3))));
    setCustomScale(next);
    setZoomMode("custom");
  }

  function movePage(fromIndex: number, toIndex: number) {
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= pages.length ||
      toIndex >= pages.length
    ) {
      return;
    }
    setPages((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }

  function rotatePage(index: number, delta: 90 | 180 | 270) {
    setPages((prev) =>
      prev.map((p, idx) =>
        idx === index
          ? { ...p, rotation: (((p.rotation + delta) % 360) as 0 | 90 | 180 | 270) }
          : p
      )
    );
  }

  function removePage(index: number) {
    if (pages.length <= 1) return;
    setPages((prev) => {
      const next = prev.filter((_, idx) => idx !== index);
      if (prev[index]?.uid === selectedUid) {
        const fallback = next[Math.min(index, next.length - 1)];
        setSelectedUid(fallback?.uid ?? "");
      }
      return next;
    });
  }

  function reverseAllPages() {
    setPages((prev) => [...prev].reverse());
  }

  function resetAllPages() {
    if (!totalSourcePages) return;
    const restored: OrganizerPage[] = Array.from({ length: totalSourcePages }, (_, idx) => ({
      uid: `src-${idx}`,
      originalIndex: idx,
      rotation: 0,
    }));
    setPages(restored);
    setSelectedUid(restored[0]?.uid ?? "");
  }

  async function buildFinalPdf(): Promise<{ blob: Blob; filename: string; pageCount: number }> {
    const safeStem = filename.trim().replace(/\.pdf$/i, "") || "scan";
    if (!isModified) {
      return { blob, filename: `${safeStem}.pdf`, pageCount: pages.length };
    }
    const ops: PdfPageOperation[] = pages.map((p) => ({
      page_index: p.originalIndex,
      rotation: p.rotation,
    }));
    const result = await api.reorganizePdf(blob, ops, safeStem);
    return {
      blob: result.blob,
      filename: result.filename,
      pageCount: result.totalPages ?? pages.length,
    };
  }

  async function handleDownload() {
    if (pages.length === 0 || saving) return;
    setSaving(true);
    setError("");
    try {
      const built = await buildFinalPdf();
      triggerBlobDownload(built.blob, built.filename);
      onDownloadComplete(built.filename, built.blob.size, built.pageCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-2xl border border-emerald-500/40 bg-slate-950/90 p-4 sm:p-5 space-y-4 shadow-xl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-300">
            <i className="fa-solid fa-file-pdf" />
          </span>
          <div className="min-w-0">
            <h3 className="font-display text-sm font-semibold text-white break-words">
              Review &amp; Organize Pages Before Download
            </h3>
            <p className="font-mono text-[11px] text-slate-400 break-words">
              {pages.length} of {totalSourcePages} page(s) · Drag thumbnails or use arrows to reorder, rotate, or delete
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {pages.length > 1 && (
            <button
              type="button"
              disabled={saving}
              onClick={reverseAllPages}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:border-sky-500/50 px-2.5 py-1.5 text-xs text-slate-300 transition"
              title="Reverse the order of all pages"
            >
              <i className="fa-solid fa-arrow-down-up-across-line text-[11px]" />
              <span>Reverse All</span>
            </button>
          )}
          {isModified && (
            <button
              type="button"
              disabled={saving}
              onClick={resetAllPages}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 px-2.5 py-1.5 text-xs text-amber-200 transition"
            >
              <i className="fa-solid fa-rotate-left text-[11px]" />
              <span>Reset</span>
            </button>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-400 hover:text-slate-200 transition"
            title="Close review panel"
          >
            <i className="fa-solid fa-xmark" />
          </button>
        </div>
      </div>

      {/* Split-Screen PDF.js Viewer + Reorderable Page Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left: Crisp Full-Page PDF.js Preview with Smart Zoom */}
        <div className="xl:col-span-7 flex flex-col rounded-xl border border-slate-800 bg-[#05070c] min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-950/80 px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-300">
              <span>
                Page <strong>{selectedIndex + 1}</strong> / {pages.length || 1}
              </span>
              {selectedPage && selectedPage.originalIndex !== selectedIndex && (
                <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300">
                  was p.{selectedPage.originalIndex + 1}
                </span>
              )}
              {selectedPage && selectedPage.rotation !== 0 && (
                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                  ↻{selectedPage.rotation}°
                </span>
              )}
            </div>

            {selectedPage && (
              <div className="flex flex-wrap items-center gap-1.5">
                {/* Zoom Controls */}
                <div className="inline-flex items-center rounded-lg border border-slate-700 bg-slate-900 font-mono text-[11px] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => stepZoom(0.8)}
                    className="px-2 py-1 text-slate-200 hover:bg-slate-800"
                    title="Zoom out"
                    aria-label="Zoom out"
                  >
                    <i className="fa-solid fa-minus text-[10px]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoomMode("fit-page")}
                    className="border-x border-slate-700 px-2 py-1 text-[10px] text-sky-300 hover:bg-slate-800"
                    title="Reset to Fit Page"
                  >
                    {zoomPercent}%
                  </button>
                  <button
                    type="button"
                    onClick={() => stepZoom(1.25)}
                    className="px-2 py-1 text-slate-200 hover:bg-slate-800"
                    title="Zoom in"
                    aria-label="Zoom in"
                  >
                    <i className="fa-solid fa-plus text-[10px]" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setZoomMode(zoomMode === "fit-page" ? "fit-width" : "fit-page")}
                  className={`rounded-lg border px-2 py-1 font-mono text-[10px] transition ${
                    zoomMode !== "custom"
                      ? "border-sky-500/50 bg-sky-500/15 text-sky-200"
                      : "border-slate-700 bg-slate-900 text-slate-300 hover:border-sky-500/50"
                  }`}
                  title={zoomMode === "fit-page" ? "Switch to Fit Width" : "Switch to Fit Full Page"}
                >
                  {zoomMode === "fit-page"
                    ? "Fit Page"
                    : zoomMode === "fit-width"
                      ? "Fit Width"
                      : "Fit"}
                </button>

                <span className="h-4 w-px bg-slate-800" />

                {/* Page Navigation & Orientation */}
                <button
                  type="button"
                  disabled={selectedIndex <= 0}
                  onClick={() => setSelectedUid(pages[selectedIndex - 1].uid)}
                  className="rounded-md border border-slate-700 bg-slate-900 hover:border-sky-500/50 disabled:opacity-35 px-2 py-1 text-[11px] text-slate-200"
                  title="Previous page"
                >
                  <i className="fa-solid fa-chevron-left" />
                </button>
                <button
                  type="button"
                  disabled={selectedIndex >= pages.length - 1}
                  onClick={() => setSelectedUid(pages[selectedIndex + 1].uid)}
                  className="rounded-md border border-slate-700 bg-slate-900 hover:border-sky-500/50 disabled:opacity-35 px-2 py-1 text-[11px] text-slate-200"
                  title="Next page"
                >
                  <i className="fa-solid fa-chevron-right" />
                </button>
                <button
                  type="button"
                  onClick={() => rotatePage(selectedIndex, 270)}
                  className="rounded-md border border-slate-700 bg-slate-900 hover:border-sky-500/50 px-2 py-1 text-[11px] text-slate-200"
                  title="Rotate 90° left"
                >
                  <i className="fa-solid fa-rotate-left" />
                </button>
                <button
                  type="button"
                  onClick={() => rotatePage(selectedIndex, 90)}
                  className="rounded-md border border-slate-700 bg-slate-900 hover:border-sky-500/50 px-2 py-1 text-[11px] text-slate-200"
                  title="Rotate 90° right"
                >
                  <i className="fa-solid fa-rotate-right" />
                </button>
                {pages.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removePage(selectedIndex)}
                    className="rounded-md border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 px-2 py-1 text-[11px] text-rose-300"
                    title="Remove this page"
                  >
                    <i className="fa-solid fa-trash-can" />
                  </button>
                )}
              </div>
            )}
          </div>

          <div
            ref={stageRef}
            className={`flex overflow-auto p-3 ${
              zoomMode === "fit-page" ? "min-h-[360px]" : "h-[65dvh] min-h-[380px] max-h-[800px]"
            }`}
          >
            {loading ? (
              <div className="m-auto flex items-center gap-2 font-mono text-xs text-slate-400">
                <i className="fa-solid fa-spinner fa-spin text-sky-400" />
                <span>Loading PDF preview...</span>
              </div>
            ) : (
              <div className="m-auto shrink-0 shadow-2xl">
                <canvas ref={canvasRef} className="block rounded-sm" />
              </div>
            )}
          </div>
        </div>

        {/* Right: Draggable & Touch-Friendly Page Organizer */}
        <div className="xl:col-span-5 flex flex-col rounded-xl border border-slate-800 bg-slate-900/60 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3 py-2 text-xs text-slate-400">
            <span className="font-semibold text-slate-300">Page Order</span>
            <span className="font-mono text-[10px] text-slate-500">Drag or tap arrows</span>
          </div>

          <div className="max-h-[65dvh] overflow-y-auto p-2.5 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-2 gap-2.5">
            {pages.map((item, idx) => {
              const active = item.uid === selectedPage?.uid;
              const isDropTarget = dragOverIndex === idx && dragIndex !== idx;
              const thumb = thumbnails[item.originalIndex];
              return (
                <div
                  key={item.uid}
                  draggable
                  onDragStart={() => setDragIndex(idx)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverIndex(idx);
                  }}
                  onDragLeave={() => setDragOverIndex((cur) => (cur === idx ? null : cur))}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragIndex !== null) movePage(dragIndex, idx);
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  onDragEnd={() => {
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  onClick={() => setSelectedUid(item.uid)}
                  className={`cursor-grab active:cursor-grabbing rounded-xl border p-2 transition select-none flex flex-col gap-1.5 ${
                    isDropTarget
                      ? "border-emerald-400 bg-emerald-500/15 ring-1 ring-emerald-400"
                      : active
                        ? "border-sky-400 bg-sky-500/15"
                        : "border-slate-800 bg-slate-950/75 hover:border-slate-600"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1 font-mono text-[10px]">
                    <span
                      className={active ? "text-sky-300 font-bold" : "text-slate-300 font-semibold"}
                    >
                      #{idx + 1}
                    </span>
                    <div className="flex items-center gap-1">
                      {item.originalIndex !== idx && (
                        <span className="text-slate-500">({item.originalIndex + 1})</span>
                      )}
                      {item.rotation !== 0 && (
                        <span className="text-emerald-300">↻{item.rotation}°</span>
                      )}
                      <i className="fa-solid fa-grip-vertical text-slate-600 text-[9px]" />
                    </div>
                  </div>

                  <div className="flex h-32 items-center justify-center rounded-lg bg-white/95 p-1">
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={`Page ${idx + 1}`}
                        style={{ transform: `rotate(${item.rotation}deg)` }}
                        className="max-h-full max-w-full object-contain transition-transform"
                        draggable={false}
                      />
                    ) : (
                      <span className="font-mono text-xs text-slate-400">p.{idx + 1}</span>
                    )}
                  </div>

                  {/* Mobile & Desktop Quick Controls */}
                  <div
                    className="flex flex-wrap items-center justify-between gap-1 pt-0.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => movePage(idx, idx - 1)}
                        className="rounded border border-slate-700 bg-slate-900 hover:border-sky-500/50 disabled:opacity-30 px-1.5 py-0.5 text-[10px] text-slate-300"
                        title="Move earlier"
                      >
                        <i className="fa-solid fa-arrow-left" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === pages.length - 1}
                        onClick={() => movePage(idx, idx + 1)}
                        className="rounded border border-slate-700 bg-slate-900 hover:border-sky-500/50 disabled:opacity-30 px-1.5 py-0.5 text-[10px] text-slate-300"
                        title="Move later"
                      >
                        <i className="fa-solid fa-arrow-right" />
                      </button>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => rotatePage(idx, 90)}
                        className="rounded border border-slate-700 bg-slate-900 hover:border-sky-500/50 px-1.5 py-0.5 text-[10px] text-slate-300"
                        title="Rotate 90° clockwise"
                      >
                        <i className="fa-solid fa-rotate-right" />
                      </button>
                      <button
                        type="button"
                        disabled={pages.length <= 1}
                        onClick={() => removePage(idx)}
                        className="rounded border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-30 px-1.5 py-0.5 text-[10px] text-rose-300"
                        title="Delete page"
                      >
                        <i className="fa-solid fa-trash-can" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Download Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3 border-t border-slate-800 pt-3">
        <label className="flex-1 flex flex-col gap-1 text-xs font-medium text-slate-400">
          <span>Output PDF Name</span>
          <div className="flex items-center rounded-xl border border-slate-700 bg-slate-950 focus-within:border-emerald-400 transition overflow-hidden">
            <input
              type="text"
              maxLength={120}
              disabled={saving}
              value={filename}
              placeholder="scan"
              onChange={(e) => setFilename(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !saving) void handleDownload();
              }}
              className="w-full bg-transparent px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none"
            />
            <span className="shrink-0 border-l border-slate-800 bg-slate-900/80 px-2.5 py-2 font-mono text-xs text-slate-400">
              .pdf
            </span>
          </div>
        </label>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {docForgeStatus?.configured && (
            <button
              type="button"
              disabled={saving || pages.length === 0}
              onClick={() => setShowDocForgeSave((prev) => !prev)}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl border border-indigo-500/50 bg-indigo-500/15 hover:bg-indigo-500/25 disabled:opacity-40 px-4 py-2.5 text-sm font-semibold text-indigo-100 transition shrink-0"
            >
              <i className="fa-solid fa-file-export text-indigo-300" />
              <span>Save to DocForge</span>
            </button>
          )}

          <button
            type="button"
            disabled={saving || pages.length === 0}
            onClick={() => void handleDownload()}
            className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-40 px-5 py-2.5 text-sm font-semibold text-slate-950 transition shrink-0"
          >
            <i className={`fa-solid ${saving ? "fa-spinner fa-spin" : "fa-download"}`} />
            <span>
              {saving
                ? "Applying Changes..."
                : isModified
                  ? `Save & Download PDF (${pages.length}p)`
                  : `Download PDF (${pages.length}p)`}
            </span>
          </button>
        </div>
      </div>

      {showDocForgeSave && docForgeStatus?.configured && (
        <DocForgeSavePanel
          api={api}
          defaultTitle={filename.trim() || "Scanned Document"}
          pageCount={pages.length}
          source={scanSource}
          onBuildFinalBlob={buildFinalPdf}
          onClose={() => setShowDocForgeSave(false)}
        />
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 font-mono text-xs text-rose-300 break-words">
          {error}
        </div>
      )}
    </div>
  );
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
