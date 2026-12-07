"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ScanBedVector } from "@/components/PrinterVectors";
import { DuplexMismatchError, type PrinterApiClient } from "@/lib/printerApi";
import type {
  DuplexSessionInfo,
  ScanJobInfo,
  ScanJobOptions,
  ScannerCapabilities,
} from "@/types/printer";

const REGION_PRESETS = [
  { label: "A4 (210×297 mm)", w: 2480, h: 3508 },
  { label: "US Letter (8.5×11 in)", w: 2550, h: 3300 },
  { label: "A5 (148×210 mm)", w: 1748, h: 2480 },
  { label: "Photo 10×15 cm", w: 1181, h: 1772 },
  { label: "Max Hardware Area", w: 2550, h: 4200 },
];

const DUPLEX_PREFS_KEY = "hp_webui_duplex_prefs_v1";
const AUTO_SCAN_DELAY_SEC = 3;

interface DuplexPrefs {
  reverseEven: boolean;
  rotateEven180: boolean;
  autoContinue: boolean;
}

interface DuplexMismatchState {
  oddCount: number;
  evenCount: number;
  message: string;
}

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
  const [duplexMode, setDuplexMode] = useState(false);
  const [duplexSession, setDuplexSession] = useState<DuplexSessionInfo | null>(null);
  const [mismatch, setMismatch] = useState<DuplexMismatchState | null>(null);
  const [reverseEven, setReverseEven] = useState(true);
  const [rotateEven180, setRotateEven180] = useState(false);
  const [autoContinue, setAutoContinue] = useState(false);
  const [autoCountdown, setAutoCountdown] = useState<number | null>(null);
  const [busyPhase, setBusyPhase] = useState<null | "scan" | "pass1" | "pass2" | "finalize">(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewMime, setPreviewMime] = useState("");
  const [widthDraft, setWidthDraft] = useState("2480");
  const [heightDraft, setHeightDraft] = useState("3508");

  const sawEmptyAfterPass1Ref = useRef(false);
  const autoSuppressedRef = useRef(false);
  const completePass2Ref = useRef<() => Promise<void>>(async () => undefined);

  const busy = busyPhase !== null;
  const settingsLocked = busy || duplexSession !== null;
  const isDuplexActive = options.source === "Feeder" && duplexMode;
  const activeCaps = options.source === "Feeder" && capabilities.adf ? capabilities.adf : capabilities.platen;
  const feederCapacity = capabilities.adf?.feeder_capacity ?? 35;
  const separateAdf = options.source === "Feeder" && !options.multiPage && !isDuplexActive;
  const adfCleanLabel = adfState.replace(/^ScannerAdf/i, "");
  const adfLoaded = isAdfLoaded(adfState);
  const adfEmpty = isAdfEmpty(adfState);

  const extHint = isDuplexActive
    ? ".pdf"
    : separateAdf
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

  useEffect(() => {
    setWidthDraft(String(options.width));
    setHeightDraft(String(options.height));
  }, [options.width, options.height]);

  // Keep selected DPI and scan bounds valid when live hardware capabilities load
  useEffect(() => {
    if (duplexSession) return;
    const caps = options.source === "Feeder" && capabilities.adf ? capabilities.adf : capabilities.platen;
    const validRes = caps.resolutions.length > 0 ? caps.resolutions : [300];
    const nextDpi = validRes.includes(options.dpi)
      ? options.dpi
      : validRes.reduce((best, cur) =>
          Math.abs(cur - options.dpi) < Math.abs(best - options.dpi) ? cur : best
        );
    const nextW = Math.min(options.width, caps.max_width);
    const nextH = Math.min(options.height, caps.max_height);
    if (nextDpi !== options.dpi || nextW !== options.width || nextH !== options.height) {
      setOptions((prev) => ({ ...prev, dpi: nextDpi, width: nextW, height: nextH }));
    }
  }, [capabilities, duplexSession, options.dpi, options.height, options.source, options.width]);

  // Load persisted duplex preferences (back-side order, 180° flip, auto-start)
  useEffect(() => {
    const saved = readDuplexPrefs();
    if (!saved) return;
    setReverseEven(saved.reverseEven);
    setRotateEven180(saved.rotateEven180);
    setAutoContinue(saved.autoContinue);
  }, []);

  // Restore any active backend duplex session (survives tab switches / reloads)
  useEffect(() => {
    let active = true;
    void api
      .getActiveDuplexSession()
      .then((session) => {
        if (!active || !session) return;
        setDuplexSession(session);
        setDuplexMode(true);
        sawEmptyAfterPass1Ref.current = isAdfEmpty(adfState);
        autoSuppressedRef.current = false;
        setOptions((prev) => ({
          ...prev,
          source: "Feeder",
          docFormat: "application/pdf",
          multiPage: true,
          dpi: session.dpi,
          colorMode: session.color_mode as ScanJobOptions["colorMode"],
          edgeDetection: session.edge_detection,
          filename: session.filename || prev.filename,
        }));
        if (session.even_page_count > 0 && session.even_page_count !== session.odd_page_count) {
          setMismatch({
            oddCount: session.odd_page_count,
            evenCount: session.even_page_count,
            message: `Front pass cached ${session.odd_page_count} page(s), but back pass scanned ${session.even_page_count} page(s). Reload back sides to retry, or combine anyway.`,
          });
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  function savePrefs(next: Partial<DuplexPrefs>) {
    const merged: DuplexPrefs = {
      reverseEven: next.reverseEven ?? reverseEven,
      rotateEven180: next.rotateEven180 ?? rotateEven180,
      autoContinue: next.autoContinue ?? autoContinue,
    };
    setReverseEven(merged.reverseEven);
    setRotateEven180(merged.rotateEven180);
    setAutoContinue(merged.autoContinue);
    writeDuplexPrefs(merged);
  }

  function patch<K extends keyof ScanJobOptions>(key: K, value: ScanJobOptions[K]) {
    setOptions((prev) => ({ ...prev, [key]: value }));
  }

  function switchSource(nextSource: "Platen" | "Feeder") {
    if (duplexSession) return;
    const nextCaps = nextSource === "Feeder" && capabilities.adf ? capabilities.adf : capabilities.platen;
    const maxDpi = Math.max(...nextCaps.resolutions);
    if (nextSource === "Platen") {
      setDuplexMode(false);
    }
    setOptions((prev) => ({
      ...prev,
      source: nextSource,
      dpi: Math.min(prev.dpi, maxDpi),
      width: Math.min(prev.width, nextCaps.max_width),
      height: Math.min(prev.height, nextCaps.max_height),
    }));
  }

  function toggleDuplexMode() {
    if (settingsLocked) return;
    const next = !duplexMode;
    setDuplexMode(next);
    if (next) {
      setOptions((prev) => ({
        ...prev,
        source: "Feeder",
        docFormat: "application/pdf",
        multiPage: true,
      }));
    }
  }

  function applyRegionPreset(w: number, h: number) {
    if (settingsLocked) return;
    setOptions((prev) => ({
      ...prev,
      xOffset: 0,
      yOffset: 0,
      width: Math.min(w, activeCaps.max_width),
      height: Math.min(h, activeCaps.max_height),
    }));
  }

  async function handleStartDuplexPass1() {
    setBusyPhase("pass1");
    setStatus(null);
    setMismatch(null);
    setAutoCountdown(null);
    try {
      const session = await api.startDuplexScan({
        ...options,
        source: "Feeder",
        docFormat: "application/pdf",
        multiPage: true,
      });
      setDuplexSession(session);
      sawEmptyAfterPass1Ref.current = isAdfEmpty(adfState);
      autoSuppressedRef.current = false;
      setStatus({
        ok: true,
        text: `Pass 1 complete: cached ${session.odd_page_count} front page(s) (${formatPageList(session.odd_page_numbers)}). Reinsert stack for back sides.`,
      });
    } catch (error) {
      setStatus({
        ok: false,
        text: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusyPhase(null);
    }
  }

  const handleCompleteDuplexPass2 = useCallback(
    async (opts?: { allowMismatch?: boolean; useCachedEven?: boolean }) => {
      if (!duplexSession) return;
      setAutoCountdown(null);
      setBusyPhase(opts?.useCachedEven ? "finalize" : "pass2");
      setStatus(null);
      try {
        const file = await api.completeDuplexScan(duplexSession.session_id, {
          reverseEven,
          rotateEven180,
          allowMismatch: opts?.allowMismatch,
          useCachedEven: opts?.useCachedEven,
          filename: options.filename,
        });
        triggerBlobDownload(file.blob, file.filename);
        const pageSummary = file.totalPages ? `${file.totalPages} pages combined in order · ` : "";
        setDuplexSession(null);
        setMismatch(null);
        setStatus({
          ok: true,
          text: `Downloaded ${file.filename} (${pageSummary}${(file.blob.size / 1024).toFixed(1)} KB)`,
        });
      } catch (error) {
        if (error instanceof DuplexMismatchError) {
          setMismatch({
            oddCount: error.oddPageCount,
            evenCount: error.evenPageCount,
            message: error.message,
          });
          setDuplexSession((prev) =>
            prev ? { ...prev, even_page_count: error.evenPageCount } : prev
          );
          autoSuppressedRef.current = true;
          setStatus({ ok: false, text: error.message });
        } else {
          autoSuppressedRef.current = true;
          setStatus({
            ok: false,
            text: error instanceof Error ? error.message : String(error),
          });
        }
      } finally {
        setBusyPhase(null);
      }
    },
    [api, duplexSession, options.filename, reverseEven, rotateEven180]
  );

  useEffect(() => {
    completePass2Ref.current = () => handleCompleteDuplexPass2();
  }, [handleCompleteDuplexPass2]);

  // Track ADF empty -> loaded transition for optional hands-free Pass 2 auto-start
  useEffect(() => {
    if (!duplexSession || busy || mismatch) {
      setAutoCountdown(null);
      return;
    }
    if (adfEmpty) {
      sawEmptyAfterPass1Ref.current = true;
      autoSuppressedRef.current = false;
      setAutoCountdown(null);
      return;
    }
    if (!autoContinue || !adfLoaded || !sawEmptyAfterPass1Ref.current || autoSuppressedRef.current) {
      setAutoCountdown(null);
      return;
    }
    setAutoCountdown(AUTO_SCAN_DELAY_SEC);
    const interval = window.setInterval(() => {
      setAutoCountdown((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          window.clearInterval(interval);
          void completePass2Ref.current();
          return null;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [adfEmpty, adfLoaded, autoContinue, busy, duplexSession, mismatch]);

  async function handleDownloadOddOnly() {
    if (!duplexSession) return;
    setAutoCountdown(null);
    setBusyPhase("finalize");
    setStatus(null);
    try {
      const file = await api.downloadDuplexOddOnly(duplexSession.session_id, options.filename);
      triggerBlobDownload(file.blob, file.filename);
      const pageSummary = file.totalPages ? `${file.totalPages} front page(s) · ` : "";
      setDuplexSession(null);
      setMismatch(null);
      setStatus({
        ok: true,
        text: `Downloaded ${file.filename} (${pageSummary}${(file.blob.size / 1024).toFixed(1)} KB)`,
      });
    } catch (error) {
      setStatus({ ok: false, text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusyPhase(null);
    }
  }

  async function handleCancelDuplex() {
    if (!duplexSession) return;
    setAutoCountdown(null);
    const sid = duplexSession.session_id;
    setDuplexSession(null);
    setMismatch(null);
    setStatus({ ok: true, text: "Discarded cached Pass 1 pages." });
    try {
      await api.cancelDuplexScan(sid);
    } catch {
      // Ignore already-expired session on discard
    }
  }

  async function handleStandardScan() {
    setBusyPhase("scan");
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
      setBusyPhase(null);
    }
  }

  function handlePrimaryAction() {
    if (busy) return;
    if (duplexSession) {
      void handleCompleteDuplexPass2();
      return;
    }
    if (isDuplexActive) {
      void handleStartDuplexPass1();
      return;
    }
    void handleStandardScan();
  }

  const oddCount = duplexSession?.odd_page_count ?? 0;
  const expectedEvenPages = duplexSession ? buildEvenPageNumbers(oddCount, reverseEven) : [];

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
        <h2 className="font-display text-base font-semibold text-white flex items-center gap-2.5">
          <i className="fa-solid fa-expand text-sky-400" />
          eSCL Scan Studio
        </h2>
        <span className="font-mono text-xs text-slate-400">
          ADF: {adfCleanLabel} · eSCL v{capabilities.version || "2.63"}
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Source Switcher & Live Bed Footprint Vector */}
        <div className="lg:col-span-4 flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-2">
            {(["Platen", "Feeder"] as const).map((src) => {
              const disabled = settingsLocked || (src === "Feeder" && !capabilities.adf);
              return (
                <button
                  key={src}
                  type="button"
                  disabled={disabled}
                  onClick={() => switchSource(src)}
                  className={`rounded-xl border p-3 text-left transition disabled:opacity-50 ${
                    options.source === src
                      ? "border-sky-500 bg-sky-500/15 text-sky-200"
                      : "border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-600"
                  }`}
                >
                  <i className={`fa-solid ${src === "Platen" ? "fa-square" : "fa-layer-group"} text-sm mb-1.5`} />
                  <div className="text-xs font-semibold">{src === "Platen" ? "Flatbed" : "ADF Feeder"}</div>
                  <div className="font-mono text-[10px] text-slate-500">
                    {src === "Platen" ? "Up to 1200 PPI" : `Up to 300 PPI · ${feederCapacity}p`}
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
              feederCapacity={feederCapacity}
              duplex={isDuplexActive}
            />
            <div className="mt-2.5 flex flex-wrap justify-center gap-1.5">
              {REGION_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  disabled={settingsLocked}
                  onClick={() => applyRegionPreset(p.w, p.h)}
                  className="rounded-lg border border-slate-700 bg-slate-900 hover:border-sky-500/50 disabled:opacity-40 px-2 py-1 text-[10px] text-slate-300"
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

        {/* Right: PPI, Color, Intent, Sliders, Edge Detection, Multi-page, Manual Duplex */}
        <div className="lg:col-span-8 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            <Field label="Resolution (PPI)">
              <select
                value={options.dpi}
                disabled={settingsLocked}
                onChange={(e) => patch("dpi", Number(e.target.value))}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-slate-100 disabled:opacity-50"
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
                disabled={settingsLocked}
                onChange={(e) => patch("colorMode", e.target.value as ScanJobOptions["colorMode"])}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 disabled:opacity-50"
              >
                <option value="RGB24">Color (24-bit RGB)</option>
                <option value="Grayscale8">Grayscale (8-bit)</option>
                <option value="BlackAndWhite1">Black &amp; White (1-bit)</option>
              </select>
            </Field>

            <Field label="Output Format">
              <select
                value={isDuplexActive ? "application/pdf" : options.docFormat}
                disabled={settingsLocked || isDuplexActive}
                onChange={(e) => patch("docFormat", e.target.value as ScanJobOptions["docFormat"])}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 disabled:opacity-50"
              >
                <option value="application/pdf">
                  {isDuplexActive ? "PDF (Single Duplex PDF)" : "PDF (Multi-page ready)"}
                </option>
                <option value="image/jpeg">JPEG (ZIP if multi-page)</option>
              </select>
            </Field>

            <Field label="Scan Intent">
              <select
                value={options.intent}
                disabled={settingsLocked}
                onChange={(e) => patch("intent", e.target.value as ScanJobOptions["intent"])}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 disabled:opacity-50"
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
                disabled={settingsLocked}
                onChange={(e) => patch("contentType", e.target.value as ScanJobOptions["contentType"])}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 disabled:opacity-50"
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
                  disabled={settingsLocked}
                  value={widthDraft}
                  onChange={(e) => {
                    setWidthDraft(e.target.value);
                    const n = Number(e.target.value);
                    if (Number.isFinite(n) && n >= 8 && n <= activeCaps.max_width) {
                      patch("width", Math.round(n));
                    }
                  }}
                  onBlur={() => {
                    const clamped = clampDim(Number(widthDraft), 8, activeCaps.max_width, options.width);
                    patch("width", clamped);
                    setWidthDraft(String(clamped));
                  }}
                  className="w-full min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs font-mono text-slate-100 disabled:opacity-50"
                  title="Width (1/300 in)"
                />
                <input
                  type="number"
                  min={8}
                  max={activeCaps.max_height}
                  disabled={settingsLocked}
                  value={heightDraft}
                  onChange={(e) => {
                    setHeightDraft(e.target.value);
                    const n = Number(e.target.value);
                    if (Number.isFinite(n) && n >= 8 && n <= activeCaps.max_height) {
                      patch("height", Math.round(n));
                    }
                  }}
                  onBlur={() => {
                    const clamped = clampDim(Number(heightDraft), 8, activeCaps.max_height, options.height);
                    patch("height", clamped);
                    setHeightDraft(String(clamped));
                  }}
                  className="w-full min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs font-mono text-slate-100 disabled:opacity-50"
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
              disabled={settingsLocked}
              onChange={(v) => patch("brightness", v)}
            />
            <SliderField
              label="Contrast"
              value={options.contrast}
              min={capabilities.contrast.min}
              max={capabilities.contrast.max}
              disabled={settingsLocked}
              onChange={(v) => patch("contrast", v)}
            />
            {options.colorMode === "BlackAndWhite1" && (
              <div className="sm:col-span-2">
                <SliderField
                  label="B&W Threshold"
                  value={options.threshold}
                  min={capabilities.threshold.min}
                  max={capabilities.threshold.max}
                  disabled={settingsLocked}
                  onChange={(v) => patch("threshold", v)}
                />
              </div>
            )}
          </div>

          {/* Toggles */}
          <div className="flex flex-wrap gap-3">
            <ToggleChip
              checked={options.edgeDetection}
              disabled={settingsLocked}
              icon="fa-crop-simple"
              label="Edge Detection & Auto-Crop"
              onToggle={() => patch("edgeDetection", !options.edgeDetection)}
            />
            {options.source === "Feeder" && (
              <>
                <ToggleChip
                  checked={duplexMode}
                  disabled={settingsLocked}
                  icon="fa-book-open"
                  label="Double-Sided (Manual Duplex)"
                  accent="sky"
                  onToggle={toggleDuplexMode}
                />
                {!duplexMode && (
                  <ToggleChip
                    checked={options.multiPage}
                    disabled={settingsLocked}
                    icon="fa-copy"
                    label={options.multiPage ? "Combine ADF into Single File" : "Separate File per ADF Sheet"}
                    onToggle={() => patch("multiPage", !options.multiPage)}
                  />
                )}
              </>
            )}
          </div>

          {/* Pre-scan hint when Double-Sided is enabled before Pass 1 */}
          {isDuplexActive && !duplexSession && (
            <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-xs text-sky-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <i className="fa-solid fa-circle-info text-sky-400 mt-0.5 shrink-0" />
                <div>
                  <span className="font-semibold">Two-Pass ADF Duplex:</span> Pass 1 scans and caches
                  all front sides (<span className="font-mono">1, 3, 5…</span>) until the feeder is
                  empty, then pauses for you to reinsert the stack for back sides before combining into
                  one ordered PDF.
                </div>
              </div>
            </div>
          )}

          {/* Active Pass 2 Waiting Card */}
          {duplexSession && (
            <div className="rounded-2xl border border-sky-500/45 bg-sky-500/10 p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-500/20 text-sky-300">
                    <i className="fa-solid fa-rotate" />
                  </span>
                  <div>
                    <h3 className="font-display text-sm font-semibold text-white">
                      Step 2 of 2 · Reinsert Stack for Back Sides
                    </h3>
                    <p className="text-[11px] text-sky-200/80">
                      Pass 1 cached <span className="font-mono font-semibold">{oddCount}</span> odd{" "}
                      {oddCount === 1 ? "page" : "pages"} (
                      <span className="font-mono">{formatPageList(duplexSession.odd_page_numbers)}</span>)
                    </p>
                  </div>
                </div>

                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] font-medium ${
                    adfLoaded
                      ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-300"
                      : adfEmpty
                        ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                        : "border-slate-700 bg-slate-900/80 text-slate-300"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      adfLoaded ? "bg-emerald-400 animate-pulse" : adfEmpty ? "bg-amber-400" : "bg-slate-400"
                    }`}
                  />
                  {adfLoaded
                    ? "ADF Paper Detected"
                    : adfEmpty
                      ? "ADF Empty · Insert Stack"
                      : `ADF: ${adfCleanLabel}`}
                </span>
              </div>

              {/* Back-side order & orientation controls */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {oddCount > 1 && (
                  <div className="rounded-xl border border-slate-800 bg-slate-950/75 p-3 space-y-2">
                    <div className="text-[11px] font-medium text-slate-400">
                      Back-Side Feed Order
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => savePrefs({ reverseEven: true })}
                        className={`rounded-lg border px-2.5 py-1.5 text-left text-xs transition ${
                          reverseEven
                            ? "border-sky-500 bg-sky-500/20 text-sky-200 font-semibold"
                            : "border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        <div className="font-mono text-[11px]">
                          Reverse ({formatPageList(buildEvenPageNumbers(oddCount, true))})
                        </div>
                        <div className="text-[10px] text-slate-400 font-normal">
                          Direct from output tray
                        </div>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => savePrefs({ reverseEven: false })}
                        className={`rounded-lg border px-2.5 py-1.5 text-left text-xs transition ${
                          !reverseEven
                            ? "border-sky-500 bg-sky-500/20 text-sky-200 font-semibold"
                            : "border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        <div className="font-mono text-[11px]">
                          Forward ({formatPageList(buildEvenPageNumbers(oddCount, false))})
                        </div>
                        <div className="text-[10px] text-slate-400 font-normal">
                          Page 2 placed on top
                        </div>
                      </button>
                    </div>
                  </div>
                )}

                <div
                  className={`rounded-xl border border-slate-800 bg-slate-950/75 p-3 space-y-2 ${
                    oddCount === 1 ? "sm:col-span-2" : ""
                  }`}
                >
                  <div className="text-[11px] font-medium text-slate-400">
                    Back-Side Options
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => savePrefs({ rotateEven180: !rotateEven180 })}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                        rotateEven180
                          ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                          : "border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
                      }`}
                      title="Rotate every Pass 2 page 180° (use when flipping pages top-to-bottom)"
                    >
                      <i className="fa-solid fa-arrows-up-down text-[11px]" />
                      <span>Rotate Backs 180°</span>
                      <span className="font-mono text-[10px]">{rotateEven180 ? "ON" : "OFF"}</span>
                    </button>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        autoSuppressedRef.current = false;
                        savePrefs({ autoContinue: !autoContinue });
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                        autoContinue
                          ? "border-sky-500/50 bg-sky-500/15 text-sky-200"
                          : "border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
                      }`}
                      title="Automatically start Pass 2 after paper is reinserted into the ADF"
                    >
                      <i className="fa-solid fa-wand-magic-sparkles text-[11px]" />
                      <span>Auto-Start on Reinsert</span>
                      <span className="font-mono text-[10px]">{autoContinue ? "ON" : "OFF"}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Exact page assembly preview */}
              <div className="rounded-xl border border-slate-800/80 bg-slate-950/70 px-3 py-2 font-mono text-[11px] text-slate-300 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>
                  Pass 1: <strong className="text-emerald-300">[{formatPageList(duplexSession.odd_page_numbers)}]</strong>
                </span>
                <span className="text-slate-600">+</span>
                <span>
                  Pass 2: <strong className="text-sky-300">[{formatPageList(expectedEvenPages)}]</strong>
                  {rotateEven180 ? " (↻180°)" : ""}
                </span>
                <span className="text-slate-600">→</span>
                <span>
                  PDF: <strong className="text-white">1 … {oddCount * 2}</strong> ({oddCount * 2}p)
                </span>
              </div>

              {/* Auto-start countdown banner */}
              {autoCountdown !== null && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs text-emerald-200 flex items-center justify-between gap-2">
                  <span>
                    <i className="fa-solid fa-stopwatch mr-1.5" />
                    Paper detected — starting Pass 2 in <strong className="font-mono">{autoCountdown}s</strong>…
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      autoSuppressedRef.current = true;
                      setAutoCountdown(null);
                    }}
                    className="rounded-lg border border-emerald-400/40 bg-slate-950/60 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-slate-950"
                  >
                    Pause
                  </button>
                </div>
              )}

              {/* Page-count mismatch recovery banner */}
              {mismatch && (
                <div className="rounded-xl border border-amber-500/45 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-2.5">
                  <div className="flex items-start gap-2">
                    <i className="fa-solid fa-triangle-exclamation text-amber-400 mt-0.5 shrink-0" />
                    <span>
                      <strong>Page count mismatch:</strong> Pass 1 cached{" "}
                      <span className="font-mono">{mismatch.oddCount}</span> front page(s), while Pass 2
                      scanned <span className="font-mono">{mismatch.evenCount}</span> back page(s). Pass 1
                      is still safely cached.
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void handleCompleteDuplexPass2({ allowMismatch: true, useCachedEven: true })
                      }
                      className="rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-40 px-3 py-1.5 text-xs font-semibold text-slate-950 transition"
                    >
                      Combine Anyway ({mismatch.oddCount + mismatch.evenCount} pages)
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setMismatch(null);
                        void handleCompleteDuplexPass2();
                      }}
                      className="rounded-lg border border-amber-400/45 bg-slate-950/70 hover:bg-slate-950 disabled:opacity-40 px-3 py-1.5 text-xs font-medium text-amber-200 transition"
                    >
                      Re-scan Back Sides
                    </button>
                  </div>
                </div>
              )}

              {/* Secondary escape hatches */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-sky-500/20 text-xs">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDownloadOddOnly()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950/80 hover:border-slate-500 disabled:opacity-40 px-3 py-1.5 text-slate-300 transition"
                >
                  <i className="fa-solid fa-file-arrow-down text-[11px]" />
                  <span>Download Front Pages Only</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleCancelDuplex()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-40 px-3 py-1.5 text-rose-300 transition"
                >
                  <i className="fa-solid fa-trash-can text-[11px]" />
                  <span>Discard Session</span>
                </button>
              </div>
            </div>
          )}

          {/* Filename & Primary Action Button */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
            <label className="flex-1 flex flex-col gap-1.5 text-xs font-medium text-slate-400">
              <span>File Name (optional)</span>
              <div className="flex items-center rounded-xl border border-slate-700 bg-slate-950 focus-within:border-sky-500 transition overflow-hidden">
                <input
                  type="text"
                  maxLength={120}
                  disabled={busy}
                  value={options.filename}
                  placeholder="scan"
                  onChange={(e) => patch("filename", e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !busy) handlePrimaryAction();
                  }}
                  className="w-full bg-transparent px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none disabled:opacity-50"
                />
                <span className="shrink-0 border-l border-slate-800 bg-slate-900/80 px-2.5 py-2.5 font-mono text-xs text-slate-400">
                  {extHint}
                </span>
              </div>
            </label>

            <button
              type="button"
              onClick={handlePrimaryAction}
              disabled={busy}
              className={`inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl disabled:opacity-40 px-5 py-2.5 text-sm font-semibold text-slate-950 transition shrink-0 ${
                duplexSession
                  ? "bg-emerald-400 hover:bg-emerald-300"
                  : "bg-sky-500 hover:bg-sky-400"
              }`}
            >
              <i
                className={`fa-solid ${
                  busy
                    ? "fa-spinner fa-spin"
                    : duplexSession
                      ? "fa-file-pdf"
                      : isDuplexActive
                        ? "fa-layer-group"
                        : "fa-bolt"
                }`}
              />
              <span>
                {busyPhase === "pass1"
                  ? "Scanning Fronts (1, 3, 5…)..."
                  : busyPhase === "pass2"
                    ? "Scanning Backs & Merging PDF..."
                    : busyPhase === "finalize"
                      ? "Building Combined PDF..."
                      : busy
                        ? "Scanning..."
                        : duplexSession
                          ? "Scan Back Sides & Download PDF"
                          : isDuplexActive
                            ? "Scan Front Sides (Pass 1)"
                            : "Scan & Download"}
              </span>
            </button>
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

          {recentJobs.length > 0 && (
            <div className="border-t border-slate-800 pt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2.5">
                Recent Scanner History
              </h3>
              <div className="space-y-1.5">
                {recentJobs.slice(0, 5).map((job) => (
                  <div
                    key={job.job_uuid}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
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
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <label className={`flex flex-col gap-1.5 text-xs text-slate-400 ${disabled ? "opacity-50" : ""}`}>
      <div className="flex justify-between">
        <span>{label}</span>
        <span className="font-mono text-sky-300">{value}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="accent-sky-400"
      />
    </label>
  );
}

function ToggleChip({
  checked,
  disabled,
  icon,
  label,
  accent = "emerald",
  onToggle,
}: {
  checked: boolean;
  disabled?: boolean;
  icon: string;
  label: string;
  accent?: "emerald" | "sky";
  onToggle: () => void;
}) {
  const activeStyle =
    accent === "sky"
      ? "border-sky-500/50 bg-sky-500/15 text-sky-200"
      : "border-emerald-500/50 bg-emerald-500/15 text-emerald-300";

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onToggle}
      className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-left text-xs font-semibold transition disabled:opacity-45 ${
        checked ? activeStyle : "border-slate-700 bg-slate-950 text-slate-400"
      }`}
    >
      <i className={`fa-solid ${icon}`} />
      <span>{label}</span>
      <span className="font-mono text-[10px]">{checked ? "ON" : "OFF"}</span>
    </button>
  );
}

function isAdfLoaded(state: string): boolean {
  return state.toLowerCase().includes("loaded");
}

function isAdfEmpty(state: string): boolean {
  return state.toLowerCase().includes("empty");
}

function buildEvenPageNumbers(oddCount: number, reverseEven: boolean): number[] {
  const forward = Array.from({ length: oddCount }, (_, idx) => (idx + 1) * 2);
  return reverseEven ? forward.reverse() : forward;
}

function formatPageList(nums: number[]): string {
  if (nums.length <= 6) return nums.join(", ");
  return `${nums[0]}, ${nums[1]}, ${nums[2]}, …, ${nums[nums.length - 1]}`;
}

function clampDim(val: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(val) || val <= 0) return fallback;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function readDuplexPrefs(): DuplexPrefs | null {
  try {
    const raw = window.localStorage.getItem(DUPLEX_PREFS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DuplexPrefs>;
    return {
      reverseEven: typeof parsed.reverseEven === "boolean" ? parsed.reverseEven : true,
      rotateEven180: typeof parsed.rotateEven180 === "boolean" ? parsed.rotateEven180 : false,
      autoContinue: typeof parsed.autoContinue === "boolean" ? parsed.autoContinue : false,
    };
  } catch {
    return null;
  }
}

function writeDuplexPrefs(prefs: DuplexPrefs): void {
  try {
    window.localStorage.setItem(DUPLEX_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
