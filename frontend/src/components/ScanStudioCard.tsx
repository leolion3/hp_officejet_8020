"use client";

import { useEffect, useState } from "react";
import { ScanBedVector } from "@/components/PrinterVectors";
import type { PrinterApiClient } from "@/lib/printerApi";
import type { ScanJobInfo, ScanJobOptions, ScannerCapabilities } from "@/types/printer";

const REGION_PRESETS = [
  { label: "A4 (210×297 mm)", w: 2480, h: 3508 },
  { label: "US Letter (8.5×11 in)", w: 2550, h: 3300 },
  { label: "A5 (148×210 mm)", w: 1748, h: 2480 },
  { label: "Photo 10×15 cm", w: 1181, h: 1772 },
  { label: "Max Hardware Area", w: 2550, h: 4200 },
];

interface ScanStudioCardProps {
  api: PrinterApiClient;
  capabilities: ScannerCapabilities;
  adfState: string;
  recentJobs: ScanJobInfo[];
}

export function ScanStudioCard({ api, capabilities, adfState, recentJobs }: ScanStudioCardProps) {
  const [options, setOptions] = useState<ScanJobOptions>({
    source: "Platen",
    colorMode: "RGB24",
    dpi: 300,
    docFormat: "application/pdf",
    intent: "Document",
    contentType: "TextAndPhoto",
    brightness: capabilities.brightness.normal,
    contrast: capabilities.contrast.normal,
    threshold: capabilities.threshold.normal,
    xOffset: 0,
    yOffset: 0,
    width: 2480,
    height: 3508,
    edgeDetection: false,
    multiPage: true,
    filename: "",
  });
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewMime, setPreviewMime] = useState("");

  const activeCaps = options.source === "Feeder" && capabilities.adf ? capabilities.adf : capabilities.platen;
  const separateAdf = options.source === "Feeder" && !options.multiPage;
  const extHint = separateAdf
    ? options.docFormat === "application/pdf"
      ? "-01.pdf"
      : "-01.jpg"
    : options.docFormat === "application/pdf"
      ? ".pdf"
      : options.source === "Feeder"
        ? ".zip"
        : ".jpg";

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  function patch<K extends keyof ScanJobOptions>(key: K, value: ScanJobOptions[K]) {
    setOptions((prev) => ({ ...prev, [key]: value }));
  }

  function switchSource(nextSource: "Platen" | "Feeder") {
    const nextCaps = nextSource === "Feeder" && capabilities.adf ? capabilities.adf : capabilities.platen;
    const maxDpi = Math.max(...nextCaps.resolutions);
    setOptions((prev) => ({
      ...prev,
      source: nextSource,
      dpi: Math.min(prev.dpi, maxDpi),
      width: Math.min(prev.width, nextCaps.max_width),
      height: Math.min(prev.height, nextCaps.max_height),
    }));
  }

  function applyRegionPreset(w: number, h: number) {
    setOptions((prev) => ({
      ...prev,
      xOffset: 0,
      yOffset: 0,
      width: Math.min(w, activeCaps.max_width),
      height: Math.min(h, activeCaps.max_height),
    }));
  }

  async function handleScan() {
    setBusy(true);
    setStatus(null);
    let count = 0;
    let totalBytes = 0;
    let firstName = "";
    let lastName = "";
    try {
      await api.runScan(options, (file) => {
        count += 1;
        totalBytes += file.blob.size;
        if (!firstName) firstName = file.filename;
        lastName = file.filename;
        triggerBlobDownload(file.blob, file.filename);
        if (file.contentType.startsWith("image/")) {
          setPreviewMime(file.contentType);
          setPreviewUrl(URL.createObjectURL(file.blob));
        }
        setStatus({
          ok: true,
          text:
            count === 1
              ? `Downloaded ${file.filename} (${(file.blob.size / 1024).toFixed(1)} KB)`
              : `Downloaded ${count} files (${firstName} … ${lastName}, ${(totalBytes / 1024).toFixed(1)} KB)`,
        });
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const prefix = count > 0 ? `Downloaded ${count} page(s) before error: ` : "";
      setStatus({ ok: false, text: `${prefix}${msg}` });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
        <h2 className="font-display text-base font-semibold text-white flex items-center gap-2.5">
          <i className="fa-solid fa-expand text-sky-400" />
          eSCL Scan Studio
        </h2>
        <span className="font-mono text-xs text-slate-400">
          ADF: {adfState.replace(/^ScannerAdf/i, "")} · eSCL v{capabilities.version || "2.63"}
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Source Switcher & Live Bed Footprint Vector */}
        <div className="lg:col-span-4 flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-2">
            {(["Platen", "Feeder"] as const).map((src) => {
              const disabled = src === "Feeder" && !capabilities.adf;
              return (
                <button
                  key={src}
                  type="button"
                  disabled={disabled}
                  onClick={() => switchSource(src)}
                  className={`rounded-xl border p-3 text-left transition ${
                    options.source === src
                      ? "border-sky-500 bg-sky-500/15 text-sky-200"
                      : "border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-600"
                  }`}
                >
                  <i className={`fa-solid ${src === "Platen" ? "fa-square" : "fa-layer-group"} text-sm mb-1.5`} />
                  <div className="text-xs font-semibold">{src === "Platen" ? "Flatbed" : "ADF Feeder"}</div>
                  <div className="font-mono text-[10px] text-slate-500">
                    {src === "Platen" ? "Up to 1200 PPI" : `Up to 300 PPI · ${capabilities.adf?.feeder_capacity ?? 35}p`}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 flex flex-col items-center">
            <ScanBedVector
              source={options.source}
              maxWidth={activeCaps.max_width}
              maxHeight={activeCaps.max_height}
              xOffset={options.xOffset}
              yOffset={options.yOffset}
              width={options.width}
              height={options.height}
              edgeDetection={options.edgeDetection}
            />
            <div className="mt-2.5 flex flex-wrap justify-center gap-1.5">
              {REGION_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => applyRegionPreset(p.w, p.h)}
                  className="rounded-lg border border-slate-700 bg-slate-900 hover:border-sky-500/50 px-2 py-1 text-[10px] text-slate-300"
                >
                  {p.label.split(" ")[0]}
                </button>
              ))}
            </div>
          </div>

          {previewUrl && previewMime.startsWith("image/") && (
            <div className="rounded-xl border border-slate-800 bg-black overflow-hidden">
              <img src={previewUrl} alt="Latest scan preview" className="w-full max-h-[240px] object-contain" />
            </div>
          )}
        </div>

        {/* Right: PPI, Color, Intent, Sliders, Edge Detection, Multi-page */}
        <div className="lg:col-span-8 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            <Field label="Resolution (PPI)">
              <select
                value={options.dpi}
                onChange={(e) => patch("dpi", Number(e.target.value))}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-slate-100"
              >
                {activeCaps.resolutions.map((res) => (
                  <option key={res} value={res}>
                    {res} PPI
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Color Mode">
              <select
                value={options.colorMode}
                onChange={(e) => patch("colorMode", e.target.value as ScanJobOptions["colorMode"])}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              >
                <option value="RGB24">Color (24-bit RGB)</option>
                <option value="Grayscale8">Grayscale (8-bit)</option>
                <option value="BlackAndWhite1">Black &amp; White (1-bit)</option>
              </select>
            </Field>

            <Field label="Output Format">
              <select
                value={options.docFormat}
                onChange={(e) => patch("docFormat", e.target.value as ScanJobOptions["docFormat"])}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              >
                <option value="application/pdf">PDF (Multi-page ready)</option>
                <option value="image/jpeg">JPEG (ZIP if multi-page)</option>
              </select>
            </Field>

            <Field label="Scan Intent">
              <select
                value={options.intent}
                onChange={(e) => patch("intent", e.target.value as ScanJobOptions["intent"])}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              >
                {activeCaps.intents.map((i) => (
                  <option key={i} value={i}>
                    {i}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Content Type">
              <select
                value={options.contentType}
                onChange={(e) => patch("contentType", e.target.value as ScanJobOptions["contentType"])}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              >
                {activeCaps.content_types.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Region (1/300 in)">
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="number"
                  min={8}
                  max={activeCaps.max_width}
                  value={options.width}
                  onChange={(e) => patch("width", Math.min(activeCaps.max_width, Number(e.target.value) || 2480))}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs font-mono text-slate-100"
                  title="Width (1/300 in)"
                />
                <input
                  type="number"
                  min={8}
                  max={activeCaps.max_height}
                  value={options.height}
                  onChange={(e) => patch("height", Math.min(activeCaps.max_height, Number(e.target.value) || 3508))}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs font-mono text-slate-100"
                  title="Height (1/300 in)"
                />
              </div>
            </Field>
          </div>

          {/* Tone Sliders */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
            <SliderField
              label="Brightness"
              value={options.brightness}
              min={capabilities.brightness.min}
              max={capabilities.brightness.max}
              onChange={(v) => patch("brightness", v)}
            />
            <SliderField
              label="Contrast"
              value={options.contrast}
              min={capabilities.contrast.min}
              max={capabilities.contrast.max}
              onChange={(v) => patch("contrast", v)}
            />
            {options.colorMode === "BlackAndWhite1" && (
              <div className="sm:col-span-2">
                <SliderField
                  label="B&W Threshold"
                  value={options.threshold}
                  min={capabilities.threshold.min}
                  max={capabilities.threshold.max}
                  onChange={(v) => patch("threshold", v)}
                />
              </div>
            )}
          </div>

          {/* Toggles */}
          <div className="flex flex-wrap gap-3">
            <ToggleChip
              checked={options.edgeDetection}
              icon="fa-crop-simple"
              label="Edge Detection & Auto-Crop"
              onToggle={() => patch("edgeDetection", !options.edgeDetection)}
            />
            {options.source === "Feeder" && (
              <ToggleChip
                checked={options.multiPage}
                icon="fa-copy"
                label={options.multiPage ? "Combine ADF into Single File" : "Separate File per ADF Sheet"}
                onToggle={() => patch("multiPage", !options.multiPage)}
              />
            )}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
            <label className="flex-1 flex flex-col gap-1.5 text-xs font-medium text-slate-400">
              <span>File Name (optional)</span>
              <div className="flex items-center rounded-xl border border-slate-700 bg-slate-950 focus-within:border-sky-500 transition overflow-hidden">
                <input
                  type="text"
                  maxLength={120}
                  value={options.filename}
                  placeholder="scan"
                  onChange={(e) => patch("filename", e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !busy) void handleScan();
                  }}
                  className="w-full bg-transparent px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none"
                />
                <span className="shrink-0 border-l border-slate-800 bg-slate-900/80 px-2.5 py-2.5 font-mono text-xs text-slate-400">
                  {extHint}
                </span>
              </div>
            </label>

            <button
              type="button"
              onClick={handleScan}
              disabled={busy}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 px-5 py-2.5 text-sm font-semibold text-slate-950 transition shrink-0"
            >
              <i className={`fa-solid ${busy ? "fa-spinner fa-spin" : "fa-bolt"}`} />
              <span>{busy ? "Scanning..." : "Scan & Download"}</span>
            </button>
          </div>

          {status && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs font-mono ${
                status.ok
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                  : "border-rose-500/35 bg-rose-500/10 text-rose-300"
              }`}
            >
              {status.text}
            </div>
          )}

          {recentJobs.length > 0 && (
            <div className="border-t border-slate-800 pt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2.5">
                Recent Scanner History
              </h3>
              <div className="space-y-1.5">
                {recentJobs.slice(0, 5).map((job) => (
                  <div
                    key={job.job_uuid}
                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
                  >
                    <span className="font-mono text-slate-400">{job.job_uuid.slice(0, 8)}</span>
                    <span className="text-slate-300">{job.images_completed ?? 0} page(s)</span>
                    <span className="text-slate-500 hidden sm:inline">{job.reason || job.state}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        job.state === "Completed"
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      {job.state}
                    </span>
                  </div>
                ))}
              </div>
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

function SliderField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-xs text-slate-400">
      <div className="flex justify-between">
        <span>{label}</span>
        <span className="font-mono text-sky-300">{value}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="accent-sky-400"
      />
    </label>
  );
}

function ToggleChip({
  checked,
  icon,
  label,
  onToggle,
}: {
  checked: boolean;
  icon: string;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
        checked
          ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
          : "border-slate-700 bg-slate-950 text-slate-400"
      }`}
    >
      <i className={`fa-solid ${icon}`} />
      <span>{label}</span>
      <span className="font-mono text-[10px]">{checked ? "ON" : "OFF"}</span>
    </button>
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
