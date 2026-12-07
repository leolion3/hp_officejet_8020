"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ScanBedVector } from "@/components/PrinterVectors";
import { ScanPdfOrganizer } from "@/components/ScanPdfOrganizer";
import { DuplexMismatchError, type PrinterApiClient } from "@/lib/printerApi";
import type {
  DocForgeStatus,
  DuplexSessionInfo,
  FlatbedSessionInfo,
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

const SCAN_PREFS_KEY = "hp_webui_scan_studio_prefs_v2";
const LEGACY_DUPLEX_PREFS_KEY = "hp_webui_duplex_prefs_v1";
const AUTO_SCAN_DELAY_SEC = 2;

interface PersistedScanPrefs {
  source: "Platen" | "Feeder";
  colorMode: ScanJobOptions["colorMode"];
  dpi: number;
  docFormat: ScanJobOptions["docFormat"];
  intent: ScanJobOptions["intent"];
  contentType: ScanJobOptions["contentType"];
  brightness: number;
  contrast: number;
  threshold: number;
  width: number;
  height: number;
  edgeDetection: boolean;
  multiPage: boolean;
  duplexMode: boolean;
  flatbedMultiPage: boolean;
  autoScanOnInsert: boolean;
  autoScanOnLidClose: boolean;
  reverseEven: boolean;
  rotateEven180: boolean;
}

interface DuplexMismatchState {
  oddCount: number;
  evenCount: number;
  message: string;
}

type BusyPhase =
  | null
  | "scan"
  | "pass1"
  | "pass2"
  | "finalize"
  | "flatbedStart"
  | "flatbedNext"
  | "flatbedFinish";

interface ScanStudioCardProps {
  api: PrinterApiClient;
  capabilities: ScannerCapabilities;
  adfState: string;
  scannerLidOpen: boolean;
  recentJobs: ScanJobInfo[];
  docForgeStatus?: DocForgeStatus | null;
}

export function ScanStudioCard({
  api,
  capabilities,
  adfState,
  scannerLidOpen,
  recentJobs,
  docForgeStatus,
}: ScanStudioCardProps) {
  const [options, setOptions] = useState<ScanJobOptions>({
    source: capabilities.adf ? "Feeder" : "Platen",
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
  const [flatbedMultiPage, setFlatbedMultiPage] = useState(false);
  const [reverseEven, setReverseEven] = useState(true);
  const [rotateEven180, setRotateEven180] = useState(false);
  const [autoScanOnInsert, setAutoScanOnInsert] = useState(true);
  const [autoScanOnLidClose, setAutoScanOnLidClose] = useState(true);

  const [duplexSession, setDuplexSession] = useState<DuplexSessionInfo | null>(null);
  const [flatbedSession, setFlatbedSession] = useState<FlatbedSessionInfo | null>(null);
  const [mismatch, setMismatch] = useState<DuplexMismatchState | null>(null);
  const [autoCountdown, setAutoCountdown] = useState<{
    seconds: number;
    kind: "adfStart" | "adfPass2" | "flatbedNext";
  } | null>(null);

  const [busyPhase, setBusyPhase] = useState<BusyPhase>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [reviewPdf, setReviewPdf] = useState<{ blob: Blob; filename: string } | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewMime, setPreviewMime] = useState("");
  const [widthDraft, setWidthDraft] = useState("2480");
  const [heightDraft, setHeightDraft] = useState("3508");

  const organizerRef = useRef<HTMLDivElement | null>(null);

  const prefsHydratedRef = useRef(false);
  const adfStateRef = useRef(adfState);
  const sawAdfEmptyRef = useRef(false);
  const adfAutoSuppressedRef = useRef(false);
  const sawLidOpenRef = useRef(false);
  const lidAutoSuppressedRef = useRef(false);
  const triggerAutoActionRef = useRef<(kind: "adfStart" | "adfPass2" | "flatbedNext") => void>(
    () => undefined
  );

  useEffect(() => {
    adfStateRef.current = adfState;
  }, [adfState]);

  const busy = busyPhase !== null;
  const activeSession = duplexSession !== null || flatbedSession !== null;
  const settingsLocked = busy || activeSession;
  const isDuplexActive = options.source === "Feeder" && duplexMode;
  const isFlatbedMultiActive = options.source === "Platen" && flatbedMultiPage;
  const activeCaps =
    options.source === "Feeder" && capabilities.adf ? capabilities.adf : capabilities.platen;
  const feederCapacity = capabilities.adf?.feeder_capacity ?? 35;
  const separateAdf = options.source === "Feeder" && !options.multiPage && !isDuplexActive;
  const adfCleanLabel = adfState.replace(/^ScannerAdf/i, "");
  const adfLoaded = isAdfLoaded(adfState);
  const adfEmpty = isAdfEmpty(adfState);

  const extHint = isDuplexActive
    ? ".pdf"
    : isFlatbedMultiActive
      ? options.docFormat === "application/pdf"
        ? ".pdf"
        : ".zip"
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
    if (reviewPdf) {
      organizerRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [reviewPdf]);

  useEffect(() => {
    setWidthDraft(String(options.width));
    setHeightDraft(String(options.height));
  }, [options.width, options.height]);

  // Hydrate all last-used scan settings from localStorage on mount
  useEffect(() => {
    const saved = readScanPrefs();
    if (saved) {
      const nextSource = saved.source === "Feeder" && !capabilities.adf ? "Platen" : saved.source;
      setDuplexMode(saved.duplexMode);
      setFlatbedMultiPage(saved.flatbedMultiPage);
      setReverseEven(saved.reverseEven);
      setRotateEven180(saved.rotateEven180);
      setAutoScanOnInsert(saved.autoScanOnInsert);
      setAutoScanOnLidClose(saved.autoScanOnLidClose);
      setOptions((prev) => ({
        ...prev,
        source: nextSource,
        colorMode: saved.colorMode,
        dpi: saved.dpi,
        docFormat: nextSource === "Feeder" && saved.duplexMode ? "application/pdf" : saved.docFormat,
        intent: saved.intent,
        contentType: saved.contentType,
        brightness: saved.brightness,
        contrast: saved.contrast,
        threshold: saved.threshold,
        width: saved.width,
        height: saved.height,
        edgeDetection: saved.edgeDetection,
        multiPage: nextSource === "Feeder" && saved.duplexMode ? true : saved.multiPage,
      }));
    }
    prefsHydratedRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist scan preferences automatically whenever the user adjusts any setting
  useEffect(() => {
    if (!prefsHydratedRef.current) return;
    writeScanPrefs({
      source: options.source,
      colorMode: options.colorMode,
      dpi: options.dpi,
      docFormat: options.docFormat,
      intent: options.intent,
      contentType: options.contentType,
      brightness: options.brightness,
      contrast: options.contrast,
      threshold: options.threshold,
      width: options.width,
      height: options.height,
      edgeDetection: options.edgeDetection,
      multiPage: options.multiPage,
      duplexMode,
      flatbedMultiPage,
      autoScanOnInsert,
      autoScanOnLidClose,
      reverseEven,
      rotateEven180,
    });
  }, [
    options.source,
    options.colorMode,
    options.dpi,
    options.docFormat,
    options.intent,
    options.contentType,
    options.brightness,
    options.contrast,
    options.threshold,
    options.width,
    options.height,
    options.edgeDetection,
    options.multiPage,
    duplexMode,
    flatbedMultiPage,
    autoScanOnInsert,
    autoScanOnLidClose,
    reverseEven,
    rotateEven180,
  ]);

  // Keep selected DPI and scan bounds valid when live hardware capabilities load
  useEffect(() => {
    if (activeSession) return;
    const caps =
      options.source === "Feeder" && capabilities.adf ? capabilities.adf : capabilities.platen;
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
  }, [capabilities, activeSession, options.dpi, options.height, options.source, options.width]);

  // Restore any active backend duplex or flatbed session (survives tab switches / reloads)
  useEffect(() => {
    let mounted = true;
    void Promise.all([
      api.getActiveDuplexSession().catch(() => null),
      api.getActiveFlatbedSession().catch(() => null),
    ]).then(([dup, fb]) => {
      if (!mounted) return;
      if (dup) {
        setDuplexSession(dup);
        setDuplexMode(true);
        sawAdfEmptyRef.current = isAdfEmpty(adfStateRef.current);
        adfAutoSuppressedRef.current = false;
        setOptions((prev) => ({
          ...prev,
          source: "Feeder",
          docFormat: "application/pdf",
          multiPage: true,
          dpi: dup.dpi,
          colorMode: dup.color_mode as ScanJobOptions["colorMode"],
          edgeDetection: dup.edge_detection,
          filename: dup.filename || prev.filename,
        }));
        if (dup.even_page_count > 0 && dup.even_page_count !== dup.odd_page_count) {
          setMismatch({
            oddCount: dup.odd_page_count,
            evenCount: dup.even_page_count,
            message: `Front pass cached ${dup.odd_page_count} page(s), but back pass scanned ${dup.even_page_count} page(s). Reload back sides to retry, or combine anyway.`,
          });
        }
        return;
      }
      if (fb) {
        setFlatbedSession(fb);
        setFlatbedMultiPage(true);
        sawLidOpenRef.current = false;
        lidAutoSuppressedRef.current = false;
        setOptions((prev) => ({
          ...prev,
          source: "Platen",
          docFormat: fb.doc_format,
          multiPage: true,
          dpi: fb.dpi,
          colorMode: fb.color_mode as ScanJobOptions["colorMode"],
          edgeDetection: fb.edge_detection,
          filename: fb.filename || prev.filename,
        }));
      }
    });
    return () => {
      mounted = false;
    };
  }, [api]);

  function patch<K extends keyof ScanJobOptions>(key: K, value: ScanJobOptions[K]) {
    setOptions((prev) => ({ ...prev, [key]: value }));
  }

  function switchSource(nextSource: "Platen" | "Feeder") {
    if (activeSession) return;
    const nextCaps =
      nextSource === "Feeder" && capabilities.adf ? capabilities.adf : capabilities.platen;
    const maxDpi = Math.max(...nextCaps.resolutions);
    setAutoCountdown(null);
    sawAdfEmptyRef.current = isAdfEmpty(adfStateRef.current);
    adfAutoSuppressedRef.current = false;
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

  const handleStartDuplexPass1 = useCallback(async () => {
    setAutoCountdown(null);
    setBusyPhase("pass1");
    setStatus(null);
    setMismatch(null);
    try {
      const session = await api.startDuplexScan({
        ...options,
        source: "Feeder",
        docFormat: "application/pdf",
        multiPage: true,
      });
      setDuplexSession(session);
      sawAdfEmptyRef.current = isAdfEmpty(adfStateRef.current);
      adfAutoSuppressedRef.current = false;
      setStatus({
        ok: true,
        text: `Pass 1 complete: cached ${session.odd_page_count} front page(s) (${formatPageList(session.odd_page_numbers)}). Reinsert stack for back sides.`,
      });
    } catch (error) {
      adfAutoSuppressedRef.current = true;
      setStatus({
        ok: false,
        text: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusyPhase(null);
    }
  }, [api, options]);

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
        const pageSummary = file.totalPages ? `${file.totalPages} pages combined in order · ` : "";
        setDuplexSession(null);
        setMismatch(null);
        sawAdfEmptyRef.current = isAdfEmpty(adfStateRef.current);
        adfAutoSuppressedRef.current = false;
        setReviewPdf({ blob: file.blob, filename: file.filename });
        setStatus({
          ok: true,
          text: `Ready to review ${file.filename} (${pageSummary}${(file.blob.size / 1024).toFixed(1)} KB). Reorder pages below or click Download PDF.`,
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
          adfAutoSuppressedRef.current = true;
          setStatus({ ok: false, text: error.message });
        } else {
          adfAutoSuppressedRef.current = true;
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

  const handleStandardScan = useCallback(async () => {
    setAutoCountdown(null);
    setBusyPhase("scan");
    setStatus(null);
    let count = 0;
    let totalBytes = 0;
    let firstName = "";
    let lastName = "";
    try {
      const isSeparate = options.source === "Feeder" && !options.multiPage;
      await api.runScan(options, (file) => {
        count += 1;
        totalBytes += file.blob.size;
        if (!firstName) firstName = file.filename;
        lastName = file.filename;
        if (!isSeparate && file.contentType.includes("pdf")) {
          setReviewPdf({ blob: file.blob, filename: file.filename });
          setStatus({
            ok: true,
            text: `Ready to review ${file.filename} (${(file.blob.size / 1024).toFixed(1)} KB). Reorder pages below or click Download PDF.`,
          });
          return;
        }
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
      sawAdfEmptyRef.current = isAdfEmpty(adfStateRef.current);
      adfAutoSuppressedRef.current = false;
    } catch (error) {
      adfAutoSuppressedRef.current = true;
      const msg = error instanceof Error ? error.message : String(error);
      const prefix = count > 0 ? `Downloaded ${count} page(s) before error: ` : "";
      setStatus({ ok: false, text: `${prefix}${msg}` });
    } finally {
      setBusyPhase(null);
    }
  }, [api, options]);

  const handleStartFlatbedMulti = useCallback(async () => {
    setAutoCountdown(null);
    setBusyPhase("flatbedStart");
    setStatus(null);
    try {
      const session = await api.startFlatbedSession({
        ...options,
        source: "Platen",
        multiPage: true,
      });
      setFlatbedSession(session);
      sawLidOpenRef.current = false;
      lidAutoSuppressedRef.current = false;
      setStatus({
        ok: true,
        text: "Scanned Page 1. Swap the sheet and close the scanner lid to auto-scan Page 2, or click Scan Page 2.",
      });
    } catch (error) {
      setStatus({
        ok: false,
        text: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusyPhase(null);
    }
  }, [api, options]);

  const handleAddFlatbedPage = useCallback(async () => {
    if (!flatbedSession) return;
    setAutoCountdown(null);
    setBusyPhase("flatbedNext");
    setStatus(null);
    try {
      const updated = await api.addFlatbedPage(flatbedSession.session_id);
      setFlatbedSession(updated);
      sawLidOpenRef.current = false;
      lidAutoSuppressedRef.current = false;
      setStatus({
        ok: true,
        text: `Scanned Page ${updated.page_count} (${updated.page_count} pages cached). Place next sheet & close lid, or click Done.`,
      });
    } catch (error) {
      lidAutoSuppressedRef.current = true;
      setStatus({
        ok: false,
        text: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusyPhase(null);
    }
  }, [api, flatbedSession]);

  async function handleUndoFlatbedPage() {
    if (!flatbedSession) return;
    setAutoCountdown(null);
    setBusyPhase("flatbedFinish");
    setStatus(null);
    try {
      const updated = await api.removeLastFlatbedPage(flatbedSession.session_id);
      setFlatbedSession(updated);
      sawLidOpenRef.current = false;
      setStatus({
        ok: true,
        text: updated
          ? `Removed last page (${updated.page_count} page(s) remaining).`
          : "Removed last page and closed flatbed session.",
      });
    } catch (error) {
      setStatus({ ok: false, text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusyPhase(null);
    }
  }

  async function handleFinishFlatbedMulti() {
    if (!flatbedSession) return;
    setAutoCountdown(null);
    setBusyPhase("flatbedFinish");
    setStatus(null);
    try {
      const file = await api.finishFlatbedSession(flatbedSession.session_id, options.filename);
      const pageSummary = file.totalPages ? `${file.totalPages} page(s) combined · ` : "";
      setFlatbedSession(null);
      if (file.contentType.includes("pdf")) {
        setReviewPdf({ blob: file.blob, filename: file.filename });
        setStatus({
          ok: true,
          text: `Ready to review ${file.filename} (${pageSummary}${(file.blob.size / 1024).toFixed(1)} KB). Reorder pages below or click Download PDF.`,
        });
      } else {
        triggerBlobDownload(file.blob, file.filename);
        setStatus({
          ok: true,
          text: `Downloaded ${file.filename} (${pageSummary}${(file.blob.size / 1024).toFixed(1)} KB)`,
        });
      }
    } catch (error) {
      setStatus({ ok: false, text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusyPhase(null);
    }
  }

  async function handleCancelFlatbedMulti() {
    if (!flatbedSession) return;
    setAutoCountdown(null);
    const sid = flatbedSession.session_id;
    setFlatbedSession(null);
    setStatus({ ok: true, text: "Discarded cached flatbed pages." });
    try {
      await api.cancelFlatbedSession(sid);
    } catch {
      // Ignore already-expired session
    }
  }

  async function handleDownloadOddOnly() {
    if (!duplexSession) return;
    setAutoCountdown(null);
    setBusyPhase("finalize");
    setStatus(null);
    try {
      const file = await api.downloadDuplexOddOnly(duplexSession.session_id, options.filename);
      const pageSummary = file.totalPages ? `${file.totalPages} front page(s) · ` : "";
      setDuplexSession(null);
      setMismatch(null);
      sawAdfEmptyRef.current = isAdfEmpty(adfStateRef.current);
      setReviewPdf({ blob: file.blob, filename: file.filename });
      setStatus({
        ok: true,
        text: `Ready to review ${file.filename} (${pageSummary}${(file.blob.size / 1024).toFixed(1)} KB). Reorder pages below or click Download PDF.`,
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
    sawAdfEmptyRef.current = isAdfEmpty(adfStateRef.current);
    setStatus({ ok: true, text: "Discarded cached Pass 1 pages." });
    try {
      await api.cancelDuplexScan(sid);
    } catch {
      // Ignore already-expired session
    }
  }

  // Keep imperative trigger ref fresh for countdown intervals
  useEffect(() => {
    triggerAutoActionRef.current = (kind) => {
      if (kind === "adfPass2") {
        void handleCompleteDuplexPass2();
      } else if (kind === "adfStart") {
        if (duplexMode) {
          void handleStartDuplexPass1();
        } else {
          void handleStandardScan();
        }
      } else if (kind === "flatbedNext") {
        void handleAddFlatbedPage();
      }
    };
  }, [
    duplexMode,
    handleAddFlatbedPage,
    handleCompleteDuplexPass2,
    handleStandardScan,
    handleStartDuplexPass1,
  ]);

  // Unified ADF auto-scan on paper insert (works for Pass 1 / Simplex AND Duplex Pass 2!)
  useEffect(() => {
    if (options.source !== "Feeder" || flatbedSession || busy || mismatch) {
      if (autoCountdown && autoCountdown.kind !== "flatbedNext") {
        setAutoCountdown(null);
      }
      return;
    }
    if (adfEmpty) {
      sawAdfEmptyRef.current = true;
      adfAutoSuppressedRef.current = false;
      setAutoCountdown((cur) => (cur && cur.kind !== "flatbedNext" ? null : cur));
      return;
    }
    if (
      !autoScanOnInsert ||
      !adfLoaded ||
      !sawAdfEmptyRef.current ||
      adfAutoSuppressedRef.current
    ) {
      setAutoCountdown((cur) => (cur && cur.kind !== "flatbedNext" ? null : cur));
      return;
    }
    const kind: "adfStart" | "adfPass2" = duplexSession ? "adfPass2" : "adfStart";
    setAutoCountdown({ seconds: AUTO_SCAN_DELAY_SEC, kind });
    const interval = window.setInterval(() => {
      setAutoCountdown((prev) => {
        if (!prev || prev.kind !== kind) return prev;
        if (prev.seconds <= 1) {
          window.clearInterval(interval);
          triggerAutoActionRef.current(kind);
          return null;
        }
        return { ...prev, seconds: prev.seconds - 1 };
      });
    }, 1000);
    return () => window.clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adfEmpty, adfLoaded, autoScanOnInsert, busy, duplexSession, flatbedSession, mismatch, options.source]);

  // Flatbed multi-page auto-scan on lid open -> lid close transition
  useEffect(() => {
    if (!flatbedSession || busy) {
      if (autoCountdown?.kind === "flatbedNext") setAutoCountdown(null);
      return;
    }
    if (scannerLidOpen) {
      sawLidOpenRef.current = true;
      lidAutoSuppressedRef.current = false;
      setAutoCountdown((cur) => (cur?.kind === "flatbedNext" ? null : cur));
      return;
    }
    if (!autoScanOnLidClose || !sawLidOpenRef.current || lidAutoSuppressedRef.current) {
      setAutoCountdown((cur) => (cur?.kind === "flatbedNext" ? null : cur));
      return;
    }
    setAutoCountdown({ seconds: AUTO_SCAN_DELAY_SEC, kind: "flatbedNext" });
    const interval = window.setInterval(() => {
      setAutoCountdown((prev) => {
        if (!prev || prev.kind !== "flatbedNext") return prev;
        if (prev.seconds <= 1) {
          window.clearInterval(interval);
          triggerAutoActionRef.current("flatbedNext");
          return null;
        }
        return { ...prev, seconds: prev.seconds - 1 };
      });
    }, 1000);
    return () => window.clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoScanOnLidClose, busy, flatbedSession, scannerLidOpen]);

  function handlePrimaryAction() {
    if (busy) return;
    if (duplexSession) {
      void handleCompleteDuplexPass2();
      return;
    }
    if (flatbedSession) {
      void handleFinishFlatbedMulti();
      return;
    }
    if (isDuplexActive) {
      void handleStartDuplexPass1();
      return;
    }
    if (isFlatbedMultiActive) {
      void handleStartFlatbedMulti();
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
                  <i
                    className={`fa-solid ${src === "Platen" ? "fa-square" : "fa-layer-group"} text-sm mb-1.5`}
                  />
                  <div className="text-xs font-semibold">
                    {src === "Platen" ? "Flatbed" : "ADF Feeder"}
                  </div>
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
              <img
                src={previewUrl}
                alt="Latest scan preview"
                className="w-full max-h-[240px] object-contain"
              />
            </div>
          )}
        </div>

        {/* Right: Settings, Walk-Up Auto-Scan, Manual Duplex & Flatbed Multi-Page */}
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
                onChange={(e) =>
                  patch("contentType", e.target.value as ScanJobOptions["contentType"])
                }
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
                    const clamped = clampDim(
                      Number(widthDraft),
                      8,
                      activeCaps.max_width,
                      options.width
                    );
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
                    const clamped = clampDim(
                      Number(heightDraft),
                      8,
                      activeCaps.max_height,
                      options.height
                    );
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

          {/* Mode & Automation Toggles (all persisted automatically) */}
          <div className="flex flex-wrap gap-2.5">
            {options.source === "Feeder" ? (
              <>
                <ToggleChip
                  checked={duplexMode}
                  disabled={settingsLocked}
                  icon="fa-book-open"
                  label={duplexMode ? "Double-Sided (Manual Duplex)" : "Single-Sided ADF"}
                  accent="sky"
                  onToggle={toggleDuplexMode}
                />
                <ToggleChip
                  checked={autoScanOnInsert}
                  disabled={busy}
                  icon="fa-wand-magic-sparkles"
                  label="Auto-Scan on Insert"
                  accent="emerald"
                  onToggle={() => {
                    adfAutoSuppressedRef.current = false;
                    setAutoScanOnInsert((v) => !v);
                  }}
                />
                {!duplexMode && (
                  <ToggleChip
                    checked={options.multiPage}
                    disabled={settingsLocked}
                    icon="fa-copy"
                    label={options.multiPage ? "Single Combined File" : "Separate File per Sheet"}
                    onToggle={() => patch("multiPage", !options.multiPage)}
                  />
                )}
              </>
            ) : (
              <>
                <ToggleChip
                  checked={flatbedMultiPage}
                  disabled={settingsLocked}
                  icon="fa-clone"
                  label="Multi-Page Flatbed"
                  accent="sky"
                  onToggle={() => setFlatbedMultiPage((v) => !v)}
                />
                {flatbedMultiPage && (
                  <ToggleChip
                    checked={autoScanOnLidClose}
                    disabled={busy}
                    icon="fa-wand-magic-sparkles"
                    label="Auto-Scan on Lid Close"
                    accent="emerald"
                    onToggle={() => {
                      lidAutoSuppressedRef.current = false;
                      setAutoScanOnLidClose((v) => !v);
                    }}
                  />
                )}
              </>
            )}
            <ToggleChip
              checked={options.edgeDetection}
              disabled={settingsLocked}
              icon="fa-crop-simple"
              label="Edge Detection & Auto-Crop"
              onToggle={() => patch("edgeDetection", !options.edgeDetection)}
            />
          </div>

          {/* Walk-Up ADF Status & Pre-Scan Duplex Quick Options */}
          {options.source === "Feeder" && !duplexSession && !flatbedSession && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-3 text-xs space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-slate-300">
                  <span
                    className={`h-2 w-2 rounded-full shrink-0 ${
                      autoScanOnInsert
                        ? adfLoaded
                          ? "bg-emerald-400 animate-pulse"
                          : "bg-sky-400 animate-pulse"
                        : "bg-slate-600"
                    }`}
                  />
                  <span>
                    {autoScanOnInsert
                      ? adfEmpty
                        ? `Walk-up ready · Drop stack into ADF to start ${duplexMode ? "Double-Sided" : "Single-Sided"} scan`
                        : adfLoaded
                          ? sawAdfEmptyRef.current
                            ? "Paper detected in ADF"
                            : "Paper already in ADF · Click Scan or reinsert stack to auto-start"
                          : `ADF ${adfCleanLabel}`
                      : `Manual start · ${duplexMode ? "Two-pass double-sided PDF" : "Single-sided ADF scan"}`}
                  </span>
                </div>

                {duplexMode && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setReverseEven((v) => !v)}
                      className="rounded-lg border border-sky-500/35 bg-sky-500/10 hover:bg-sky-500/20 px-2.5 py-1 font-mono text-[11px] text-sky-200 transition"
                      title="Back-side feed order when reinserting the stack for Pass 2"
                    >
                      Backs: {reverseEven ? "Reverse (…,4,2)" : "Forward (2,4,…)"}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setRotateEven180((v) => !v)}
                      className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] transition ${
                        rotateEven180
                          ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-300"
                          : "border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200"
                      }`}
                      title="Rotate back pages 180° (use if flipping pages top-to-bottom)"
                    >
                      ↻180°: {rotateEven180 ? "ON" : "OFF"}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Auto-Scan Countdown Banner (shared across ADF Pass 1, ADF Pass 2, and Flatbed Lid Close) */}
          {autoCountdown && (
            <div className="rounded-xl border border-emerald-500/45 bg-emerald-500/15 px-3.5 py-2.5 text-xs text-emerald-200 flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <i className="fa-solid fa-stopwatch text-emerald-300" />
                <span>
                  {autoCountdown.kind === "adfPass2"
                    ? "Paper reinserted — scanning Back Sides & building PDF in "
                    : autoCountdown.kind === "flatbedNext"
                      ? `Lid closed — scanning Page ${(flatbedSession?.page_count ?? 1) + 1} in `
                      : `Paper detected — starting ${duplexMode ? "Pass 1 (Double-Sided)" : "ADF Scan"} in `}
                  <strong className="font-mono">{autoCountdown.seconds}s</strong>…
                </span>
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const kind = autoCountdown.kind;
                    setAutoCountdown(null);
                    triggerAutoActionRef.current(kind);
                  }}
                  className="rounded-lg bg-emerald-400 hover:bg-emerald-300 px-2.5 py-1 text-[11px] font-semibold text-slate-950 transition"
                >
                  Scan Now
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (autoCountdown.kind === "flatbedNext") {
                      lidAutoSuppressedRef.current = true;
                    } else {
                      adfAutoSuppressedRef.current = true;
                    }
                    setAutoCountdown(null);
                  }}
                  className="rounded-lg border border-emerald-400/40 bg-slate-950/60 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-slate-950 transition"
                >
                  Pause
                </button>
              </div>
            </div>
          )}

          {/* Active Duplex Pass 2 Waiting Card */}
          {duplexSession && (
            <div className="rounded-2xl border border-sky-500/45 bg-sky-500/10 p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-500/20 text-sky-300">
                    <i className="fa-solid fa-rotate" />
                  </span>
                  <div>
                    <h3 className="font-display text-sm font-semibold text-white">
                      Step 2 of 2 · Reinsert Stack for Back Sides
                    </h3>
                    <p className="text-[11px] text-sky-200/80">
                      Pass 1 cached <span className="font-mono font-semibold">{oddCount}</span> odd{" "}
                      {oddCount === 1 ? "page" : "pages"} (
                      <span className="font-mono">
                        {formatPageList(duplexSession.odd_page_numbers)}
                      </span>
                      )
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
                      adfLoaded
                        ? "bg-emerald-400 animate-pulse"
                        : adfEmpty
                          ? "bg-amber-400"
                          : "bg-slate-400"
                    }`}
                  />
                  {adfLoaded
                    ? "ADF Paper Detected"
                    : adfEmpty
                      ? autoScanOnInsert
                        ? "Insert Stack · Auto-Starts"
                        : "ADF Empty · Insert Stack"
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
                        onClick={() => setReverseEven(true)}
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
                        onClick={() => setReverseEven(false)}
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
                  <div className="text-[11px] font-medium text-slate-400">Back-Side Options</div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setRotateEven180((v) => !v)}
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
                        adfAutoSuppressedRef.current = false;
                        setAutoScanOnInsert((v) => !v);
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                        autoScanOnInsert
                          ? "border-sky-500/50 bg-sky-500/15 text-sky-200"
                          : "border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      <i className="fa-solid fa-wand-magic-sparkles text-[11px]" />
                      <span>Auto-Scan on Insert</span>
                      <span className="font-mono text-[10px]">
                        {autoScanOnInsert ? "ON" : "OFF"}
                      </span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Exact page assembly preview */}
              <div className="rounded-xl border border-slate-800/80 bg-slate-950/70 px-3 py-2 font-mono text-[11px] text-slate-300 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>
                  Pass 1:{" "}
                  <strong className="text-emerald-300">
                    [{formatPageList(duplexSession.odd_page_numbers)}]
                  </strong>
                </span>
                <span className="text-slate-600">+</span>
                <span>
                  Pass 2:{" "}
                  <strong className="text-sky-300">[{formatPageList(expectedEvenPages)}]</strong>
                  {rotateEven180 ? " (↻180°)" : ""}
                </span>
                <span className="text-slate-600">→</span>
                <span>
                  PDF: <strong className="text-white">1 … {oddCount * 2}</strong> ({oddCount * 2}p)
                </span>
              </div>

              {/* Page-count mismatch recovery banner */}
              {mismatch && (
                <div className="rounded-xl border border-amber-500/45 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-2.5">
                  <div className="flex items-start gap-2">
                    <i className="fa-solid fa-triangle-exclamation text-amber-400 mt-0.5 shrink-0" />
                    <span>
                      <strong>Page count mismatch:</strong> Pass 1 cached{" "}
                      <span className="font-mono">{mismatch.oddCount}</span> front page(s), while
                      Pass 2 scanned <span className="font-mono">{mismatch.evenCount}</span> back
                      page(s). Pass 1 is still safely cached.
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

          {/* Active Multi-Page Flatbed Session Card */}
          {flatbedSession && (
            <div className="rounded-2xl border border-sky-500/45 bg-sky-500/10 p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-500/20 text-sky-300">
                    <i className="fa-solid fa-clone" />
                  </span>
                  <div>
                    <h3 className="font-display text-sm font-semibold text-white">
                      Flatbed Multi-Page · {flatbedSession.page_count}{" "}
                      {flatbedSession.page_count === 1 ? "Page" : "Pages"} Captured
                    </h3>
                    <p className="text-[11px] text-sky-200/80">
                      {autoScanOnLidClose
                        ? "Swap page & close scanner lid to auto-scan the next page, or click Scan Next Page."
                        : "Swap the sheet on the glass and click Scan Next Page, or click Done to download."}
                    </p>
                  </div>
                </div>

                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] font-medium ${
                    scannerLidOpen
                      ? "border-amber-500/45 bg-amber-500/15 text-amber-200"
                      : "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      scannerLidOpen ? "bg-amber-400 animate-pulse" : "bg-emerald-400"
                    }`}
                  />
                  {scannerLidOpen ? "Lid Open · Swap Sheet" : "Lid Closed · Ready"}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleAddFlatbedPage()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/50 bg-sky-500/20 hover:bg-sky-500/30 disabled:opacity-40 px-3.5 py-2 text-xs font-semibold text-sky-100 transition"
                >
                  <i
                    className={`fa-solid ${
                      busyPhase === "flatbedNext" ? "fa-spinner fa-spin" : "fa-plus"
                    }`}
                  />
                  <span>
                    {busyPhase === "flatbedNext"
                      ? `Scanning Page ${flatbedSession.page_count + 1}...`
                      : `Scan Page ${flatbedSession.page_count + 1}`}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleUndoFlatbedPage()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950/80 hover:border-slate-500 disabled:opacity-40 px-3 py-2 text-xs text-slate-300 transition"
                >
                  <i className="fa-solid fa-rotate-left text-[11px]" />
                  <span>Undo Last</span>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleCancelFlatbedMulti()}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-40 px-3 py-2 text-xs text-rose-300 transition"
                >
                  <i className="fa-solid fa-trash-can text-[11px]" />
                  <span>Discard</span>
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
                duplexSession || flatbedSession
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
                      : flatbedSession
                        ? "fa-check"
                        : isDuplexActive
                          ? "fa-layer-group"
                          : isFlatbedMultiActive
                            ? "fa-clone"
                            : "fa-bolt"
                }`}
              />
              <span>
                {busyPhase === "pass1"
                  ? "Scanning Fronts (1, 3, 5…)..."
                  : busyPhase === "pass2"
                    ? "Scanning Backs & Merging PDF..."
                    : busyPhase === "finalize" || busyPhase === "flatbedFinish"
                      ? "Building Combined File..."
                      : busyPhase === "flatbedStart"
                        ? "Scanning Page 1..."
                        : busyPhase === "flatbedNext"
                          ? `Scanning Page ${(flatbedSession?.page_count ?? 1) + 1}...`
                          : busy
                            ? "Scanning..."
                            : duplexSession
                              ? "Scan Back Sides & Review PDF"
                              : flatbedSession
                                ? `Done · Review (${flatbedSession.page_count}p)`
                                : isDuplexActive
                                  ? "Scan Front Sides (Pass 1)"
                                  : isFlatbedMultiActive
                                    ? "Scan Page 1"
                                    : options.docFormat === "application/pdf" && !separateAdf
                                      ? "Scan & Preview PDF"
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
                    <span className="text-slate-500 hidden sm:inline">
                      {job.reason || job.state}
                    </span>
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

      {/* Post-Scan Split-Screen PDF.js Preview & Page Organizer */}
      {reviewPdf && (
        <div ref={organizerRef} className="mt-6">
          <ScanPdfOrganizer
            api={api}
            blob={reviewPdf.blob}
            initialFilename={reviewPdf.filename}
            docForgeStatus={docForgeStatus}
            scanSource={options.source === "Feeder" ? (duplexMode ? "adf-duplex" : "adf") : "flatbed"}
            onDownloadComplete={(dlName, sizeBytes, pageCount) => {
              setStatus({
                ok: true,
                text: `Downloaded ${dlName} (${pageCount} page(s) · ${(sizeBytes / 1024).toFixed(1)} KB)`,
              });
            }}
            onClose={() => setReviewPdf(null)}
          />
        </div>
      )}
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
    <label
      className={`flex flex-col gap-1.5 text-xs text-slate-400 ${disabled ? "opacity-50" : ""}`}
    >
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

function readScanPrefs(): PersistedScanPrefs | null {
  try {
    const raw = window.localStorage.getItem(SCAN_PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<PersistedScanPrefs>;
      return {
        source: p.source === "Platen" || p.source === "Feeder" ? p.source : "Feeder",
        colorMode:
          p.colorMode === "RGB24" ||
          p.colorMode === "Grayscale8" ||
          p.colorMode === "BlackAndWhite1"
            ? p.colorMode
            : "RGB24",
        dpi: typeof p.dpi === "number" && p.dpi >= 75 ? p.dpi : 300,
        docFormat:
          p.docFormat === "application/pdf" || p.docFormat === "image/jpeg"
            ? p.docFormat
            : "application/pdf",
        intent:
          p.intent === "Document" ||
          p.intent === "Photo" ||
          p.intent === "Preview" ||
          p.intent === "TextAndGraphic"
            ? p.intent
            : "Document",
        contentType:
          p.contentType === "TextAndPhoto" || p.contentType === "Text" || p.contentType === "Photo"
            ? p.contentType
            : "TextAndPhoto",
        brightness: typeof p.brightness === "number" ? p.brightness : 1000,
        contrast: typeof p.contrast === "number" ? p.contrast : 1000,
        threshold: typeof p.threshold === "number" ? p.threshold : 128,
        width: typeof p.width === "number" && p.width >= 8 ? p.width : 2480,
        height: typeof p.height === "number" && p.height >= 8 ? p.height : 3508,
        edgeDetection: typeof p.edgeDetection === "boolean" ? p.edgeDetection : false,
        multiPage: typeof p.multiPage === "boolean" ? p.multiPage : true,
        duplexMode: typeof p.duplexMode === "boolean" ? p.duplexMode : false,
        flatbedMultiPage: typeof p.flatbedMultiPage === "boolean" ? p.flatbedMultiPage : false,
        autoScanOnInsert: typeof p.autoScanOnInsert === "boolean" ? p.autoScanOnInsert : true,
        autoScanOnLidClose:
          typeof p.autoScanOnLidClose === "boolean" ? p.autoScanOnLidClose : true,
        reverseEven: typeof p.reverseEven === "boolean" ? p.reverseEven : true,
        rotateEven180: typeof p.rotateEven180 === "boolean" ? p.rotateEven180 : false,
      };
    }
    // Migrate previous duplex-only prefs if present
    const legacy = window.localStorage.getItem(LEGACY_DUPLEX_PREFS_KEY);
    if (legacy) {
      const lp = JSON.parse(legacy) as {
        reverseEven?: boolean;
        rotateEven180?: boolean;
        autoContinue?: boolean;
      };
      return {
        source: "Feeder",
        colorMode: "RGB24",
        dpi: 300,
        docFormat: "application/pdf",
        intent: "Document",
        contentType: "TextAndPhoto",
        brightness: 1000,
        contrast: 1000,
        threshold: 128,
        width: 2480,
        height: 3508,
        edgeDetection: false,
        multiPage: true,
        duplexMode: false,
        flatbedMultiPage: false,
        autoScanOnInsert: true,
        autoScanOnLidClose: true,
        reverseEven: typeof lp.reverseEven === "boolean" ? lp.reverseEven : true,
        rotateEven180: typeof lp.rotateEven180 === "boolean" ? lp.rotateEven180 : false,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeScanPrefs(prefs: PersistedScanPrefs): void {
  try {
    window.localStorage.setItem(SCAN_PREFS_KEY, JSON.stringify(prefs));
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
