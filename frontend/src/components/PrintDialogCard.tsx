"use client";

import { useEffect, useRef, useState } from "react";
import { DocForgePicker } from "@/components/DocForgePicker";
import { PdfPreviewPane } from "@/components/PdfPreviewPane";
import { PrintSheetVector } from "@/components/PrinterVectors";
import type { PrinterApiClient } from "@/lib/printerApi";
import type { DocForgeStatus, PrintJobOptions } from "@/types/printer";

const MEDIA_SIZES = [
  { label: "A4 (210 × 297 mm)", value: "iso_a4_210x297mm" },
  { label: "A5 (148 × 210 mm)", value: "iso_a5_148x210mm" },
  { label: "A6 (105 × 148 mm)", value: "iso_a6_105x148mm" },
  { label: "B5 (176 × 250 mm)", value: "iso_b5_176x250mm" },
  { label: "US Letter (8.5 × 11 in)", value: "na_letter_8.5x11in" },
  { label: "US Legal (8.5 × 14 in)", value: "na_legal_8.5x14in" },
  { label: "Photo 10 × 15 cm", value: "om_small-photo_100x150mm" },
  { label: "Photo 4 × 6 in", value: "na_index-4x6_4x6in" },
  { label: "Photo 5 × 7 in", value: "na_5x7_5x7in" },
  { label: "Envelope DL (110 × 220 mm)", value: "iso_dl_110x220mm" },
  { label: "Envelope C5 (162 × 229 mm)", value: "iso_c5_162x229mm" },
  { label: "Envelope C6 (114 × 162 mm)", value: "iso_c6_114x162mm" },
  { label: "Envelope #10", value: "na_number-10_4.125x9.5in" },
];

const MEDIA_TYPES = [
  { label: "Plain Paper", value: "stationery" },
  { label: "Heavyweight / Thick", value: "stationery-heavyweight" },
  { label: "Matte Photo / Brochure", value: "photographic-matte" },
  { label: "Glossy Photo Paper", value: "photographic-glossy" },
  { label: "Semi-Gloss / Satin Photo", value: "photographic-semi-gloss" },
  { label: "Cardstock", value: "cardstock" },
  { label: "Envelope", value: "envelope" },
];

const DEFAULT_OPTIONS: PrintJobOptions = {
  copies: 1,
  mediaSize: "iso_a4_210x297mm",
  mediaType: "stationery",
  sides: "one-sided",
  colorMode: "color",
  quality: 4,
  orientation: 3,
  scaling: "auto",
  pageRange: "",
};

interface PrintDialogCardProps {
  api: PrinterApiClient;
  duplexInstalled: boolean;
  docForgeStatus?: DocForgeStatus | null;
}

export function PrintDialogCard({ api, duplexInstalled, docForgeStatus }: PrintDialogCardProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileOrigin, setFileOrigin] = useState("");
  const [showDocForge, setShowDocForge] = useState(false);
  const [pdfPageCount, setPdfPageCount] = useState<number | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState("");
  const [options, setOptions] = useState<PrintJobOptions>(DEFAULT_OPTIONS);
  const [copiesDraft, setCopiesDraft] = useState("1");
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const isPdfFile = Boolean(
    file && (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf"))
  );
  const isImageFile = Boolean(
    file &&
      !isPdfFile &&
      (file.type.startsWith("image/") || /\.(jpe?g|png|webp|bmp|gif)$/i.test(file.name))
  );

  useEffect(() => {
    if (!file || !isImageFile) {
      setImagePreviewUrl("");
      return;
    }
    const url = URL.createObjectURL(file);
    setImagePreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file, isImageFile]);

  useEffect(() => {
    if (!isPdfFile) setPdfPageCount(null);
  }, [isPdfFile]);

  useEffect(() => {
    if (!duplexInstalled && options.sides !== "one-sided") {
      setOptions((prev) => ({ ...prev, sides: "one-sided" }));
    }
  }, [duplexInstalled, options.sides]);

  function patch<K extends keyof PrintJobOptions>(key: K, value: PrintJobOptions[K]) {
    setOptions((prev) => ({ ...prev, [key]: value }));
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    const dropped = event.dataTransfer.files?.[0];
    if (dropped) {
      setFile(dropped);
      setFileOrigin("");
      setStatus(null);
    }
  }

  async function handlePrint() {
    if (!file) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await api.submitPrint(file, options);
      setStatus({
        ok: res.accepted,
        text: res.accepted
          ? `Sent as ${res.normalized_format} (${(res.bytes_sent / 1024).toFixed(1)} KB) · ${res.ipp_status_name}`
          : `Rejected (${res.ipp_status_hex}: ${res.ipp_status_name})`,
      });
    } catch (error) {
      setStatus({ ok: false, text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
        <h2 className="font-display text-base font-semibold text-white flex items-center gap-2.5">
          <i className="fa-solid fa-print text-sky-400" />
          IPP 2.0 Print Dialog
        </h2>
        <span className="font-mono text-xs text-slate-400">
          Auto-converts PNG / WebP / BMP → Native JPEG
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Dropzone + Live PDF.js / Image / Sheet Preview */}
        <div className="lg:col-span-5 flex flex-col gap-4 min-w-0">
          <div
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={`cursor-pointer overflow-hidden rounded-xl border-2 border-dashed p-4 text-center transition ${
              dragging
                ? "border-sky-400 bg-sky-500/10"
                : "border-slate-700 bg-slate-950/70 hover:border-sky-500/60"
            }`}
          >
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.webp,.bmp,.tif,.tiff"
              hidden
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setFileOrigin("");
              }}
            />
            <i className="fa-solid fa-cloud-arrow-up text-xl text-sky-400 mb-1.5" />
            {file ? (
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white break-words">{file.name}</p>
                <p className="font-mono text-xs text-slate-400 mt-0.5 break-words">
                  {(file.size / 1024).toFixed(1)} KB
                  {pdfPageCount ? ` · ${pdfPageCount} page(s)` : ""}
                  {fileOrigin ? ` · ${fileOrigin}` : ""} · Click to change
                </p>
              </div>
            ) : (
              <div>
                <p className="text-sm font-semibold text-slate-200">Drop document or click</p>
                <p className="text-xs text-slate-400 mt-1">PDF, JPEG, PNG, WebP, BMP, TIFF</p>
              </div>
            )}
          </div>

          {docForgeStatus?.configured && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowDocForge((prev) => !prev)}
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                  showDocForge
                    ? "border-indigo-400 bg-indigo-500/20 text-indigo-100"
                    : "border-indigo-500/40 bg-indigo-500/10 text-indigo-200 hover:bg-indigo-500/20"
                }`}
              >
                <i className="fa-solid fa-file-signature text-indigo-400" />
                <span>{showDocForge ? "Hide DocForge Browser" : "Print from DocForge"}</span>
                {!docForgeStatus.reachable && (
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                    Offline
                  </span>
                )}
              </button>
            </div>
          )}

          {showDocForge && docForgeStatus?.configured && (
            <DocForgePicker
              api={api}
              status={docForgeStatus}
              onSelectFile={(nextFile, sourceLabel) => {
                setFile(nextFile);
                setFileOrigin(sourceLabel);
                setStatus(null);
              }}
              onClose={() => setShowDocForge(false)}
            />
          )}

          {file && isPdfFile ? (
            <PdfPreviewPane
              file={file}
              title="PDF Print Preview"
              monochrome={options.colorMode === "monochrome"}
              pageRange={options.pageRange}
              onPageCount={setPdfPageCount}
            />
          ) : file && isImageFile && imagePreviewUrl ? (
            <div className="rounded-xl border border-slate-800 bg-slate-950/80 overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2 text-xs text-slate-300">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <i className="fa-solid fa-image text-sky-400" />
                  Image Print Preview
                </span>
                <span className="font-mono text-[10px] text-slate-500">
                  {options.colorMode === "monochrome" ? "Monochrome" : "Color"}
                </span>
              </div>
              <div className="flex min-h-[220px] max-h-[380px] items-center justify-center bg-[#05070c] p-3">
                <img
                  src={imagePreviewUrl}
                  alt={file.name}
                  className={`max-h-[350px] max-w-full object-contain rounded-sm shadow-xl transition ${
                    options.colorMode === "monochrome" ? "grayscale" : ""
                  }`}
                />
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 flex flex-col items-center">
              <span className="text-[10px] uppercase tracking-widest text-slate-500 mb-2">
                Live Layout Preview
              </span>
              <PrintSheetVector options={options} />
              <p className="mt-2 font-mono text-[11px] text-slate-400 text-center">
                {options.copies}× · {options.orientation === 4 ? "Landscape" : "Portrait"} ·{" "}
                {options.colorMode === "color" ? "Color" : "Mono"}
              </p>
            </div>
          )}
        </div>

        {/* Right: Full Print Formatting Controls */}
        <div className="lg:col-span-7 space-y-4 min-w-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <Field label="Paper Size">
              <select
                value={options.mediaSize}
                onChange={(e) => patch("mediaSize", e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              >
                {MEDIA_SIZES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Paper Type">
              <select
                value={options.mediaType}
                onChange={(e) => patch("mediaType", e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              >
                {MEDIA_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Duplex / Sides">
              <select
                value={options.sides}
                disabled={!duplexInstalled}
                onChange={(e) => patch("sides", e.target.value as PrintJobOptions["sides"])}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 disabled:opacity-50"
              >
                <option value="one-sided">One-Sided (Simplex)</option>
                <option value="two-sided-long-edge">Two-Sided (Flip Long Edge)</option>
                <option value="two-sided-short-edge">Two-Sided (Flip Short Edge)</option>
              </select>
            </Field>

            <Field label="Print Quality">
              <select
                value={options.quality}
                onChange={(e) => patch("quality", Number(e.target.value) as PrintJobOptions["quality"])}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              >
                <option value={3}>Draft (Fast)</option>
                <option value={4}>Normal (Balanced)</option>
                <option value={5}>High / Best Photo</option>
              </select>
            </Field>

            <Field label="Color Mode">
              <div className="grid grid-cols-2 gap-2">
                {(["color", "monochrome"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => patch("colorMode", mode)}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                      options.colorMode === mode
                        ? "border-sky-500 bg-sky-500/20 text-sky-300"
                        : "border-slate-700 bg-slate-950 text-slate-400"
                    }`}
                  >
                    {mode === "color" ? "Full Color" : "Monochrome"}
                  </button>
                ))}
              </div>
            </Field>

            <Field label="Orientation">
              <div className="grid grid-cols-2 gap-2">
                {([
                  { label: "Portrait", val: 3 },
                  { label: "Landscape", val: 4 },
                ] as const).map((item) => (
                  <button
                    key={item.val}
                    type="button"
                    onClick={() => patch("orientation", item.val)}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                      options.orientation === item.val
                        ? "border-sky-500 bg-sky-500/20 text-sky-300"
                        : "border-slate-700 bg-slate-950 text-slate-400"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </Field>

            <Field label="Copies">
              <input
                type="number"
                min={1}
                max={99}
                value={copiesDraft}
                onChange={(e) => {
                  setCopiesDraft(e.target.value);
                  const n = Number(e.target.value);
                  if (Number.isFinite(n) && n >= 1 && n <= 99) {
                    patch("copies", Math.round(n));
                  }
                }}
                onBlur={() => {
                  const n = Number(copiesDraft);
                  const clamped = Number.isFinite(n) && n >= 1 ? Math.min(99, Math.round(n)) : 1;
                  patch("copies", clamped);
                  setCopiesDraft(String(clamped));
                }}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-slate-100"
              />
            </Field>

            <Field label="Scaling">
              <select
                value={options.scaling}
                onChange={(e) => patch("scaling", e.target.value as PrintJobOptions["scaling"])}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              >
                <option value="auto">Auto</option>
                <option value="fit">Fit to Printable Area</option>
                <option value="fill">Fill Page (Borderless)</option>
                <option value="none">Actual Size (100%)</option>
              </select>
            </Field>
          </div>

          <Field
            label={
              pdfPageCount
                ? `PDF Page Range (optional, 1–${pdfPageCount}, e.g. 1-3,5)`
                : "PDF Page Range (optional, e.g. 1-3,5)"
            }
          >
            <input
              type="text"
              placeholder="All pages"
              value={options.pageRange}
              onChange={(e) => patch("pageRange", e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-slate-100"
            />
          </Field>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={handlePrint}
              disabled={busy || !file}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 px-5 py-2.5 text-sm font-semibold text-slate-950 transition"
            >
              <i className={`fa-solid ${busy ? "fa-spinner fa-spin" : "fa-paper-plane"}`} />
              <span>{busy ? "Sending IPP Job..." : "Print Now"}</span>
            </button>

            {file && (
              <button
                type="button"
                onClick={() => {
                  setFile(null);
                  setStatus(null);
                  if (fileRef.current) fileRef.current.value = "";
                }}
                className="rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3.5 py-2.5 text-xs font-medium text-slate-200"
              >
                Clear File
              </button>
            )}
          </div>

          {status && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs font-mono break-words ${
                status.ok
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                  : "border-rose-500/35 bg-rose-500/10 text-rose-300"
              }`}
            >
              {status.text}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5 text-xs font-medium text-slate-400">
      <span>{label}</span>
      {children}
    </label>
  );
}
