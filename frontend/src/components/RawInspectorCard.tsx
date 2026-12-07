"use client";

import { useCallback, useEffect, useState } from "react";
import type { PrinterApiClient } from "@/lib/printerApi";

const PRESETS = [
  { label: "ProductConfig", path: "/DevMgmt/ProductConfigDyn.xml" },
  { label: "ProductStatus", path: "/DevMgmt/ProductStatusDyn.xml" },
  { label: "Consumables", path: "/DevMgmt/ConsumableConfigDyn.xml" },
  { label: "Usage", path: "/DevMgmt/ProductUsageDyn.xml" },
  { label: "eSCL Status", path: "/eSCL/ScannerStatus" },
  { label: "eSCL Caps", path: "/eSCL/ScannerCapabilities" },
  { label: "DiscoveryTree", path: "/DevMgmt/DiscoveryTree.xml" },
  { label: "ConfigCaps", path: "/DevMgmt/ProductConfigCap.xml" },
  { label: "Media / Trays", path: "/DevMgmt/MediaHandlingDyn.xml" },
  { label: "InternalPrint", path: "/DevMgmt/InternalPrintCap.xml" },
  { label: "Logs", path: "/DevMgmt/ProductLogsDyn.xml" },
  { label: "Network", path: "/IoMgmt/Adapters" },
  { label: "Security", path: "/DevMgmt/SecurityDyn.xml" },
  { label: "CDM Services", path: "/cdm/servicesDiscovery" },
];

interface RawInspectorCardProps {
  api: PrinterApiClient;
  rawSnapshots: Record<string, string>;
}

/**
 * LEDM / eSCL / CDM raw endpoint inspector with automatic cache-miss live fallback.
 * Hoare Triple:
 *   {P}: api is a valid PrinterApiClient; rawSnapshots maps path -> XML/JSON body.
 *   C:   Serve cached snapshot if present, otherwise fetch live on selection/mount.
 *   {Q}: Output pane always resolves to payload or explicit error without stalling.
 */
export function RawInspectorCard({ api, rawSnapshots }: RawInspectorCardProps) {
  const [selectedPath, setSelectedPath] = useState(PRESETS[0].path);
  const [inputPath, setInputPath] = useState(PRESETS[0].path);
  const [liveCache, setLiveCache] = useState<Record<string, string>>({});
  const [output, setOutput] = useState("Fetching endpoint...");
  const [badge, setBadge] = useState<"auto-fetched" | "live" | "loading" | "error">("loading");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const fetchLive = useCallback(
    async (targetPath: string) => {
      const clean = targetPath.trim();
      if (!clean) return;
      setSelectedPath(clean);
      setInputPath(clean);
      setBusy(true);
      setBadge("loading");
      setOutput(`GET ${clean} ...`);
      try {
        const res = await api.inspectRaw(clean);
        const formatted = `<!-- HTTP ${res.status_code} (${res.content_type}) -->\n${res.body}`;
        setLiveCache((prev) => ({ ...prev, [clean]: formatted }));
        setOutput(formatted);
        setBadge("live");
      } catch (error) {
        setOutput(`Error: ${error instanceof Error ? error.message : String(error)}`);
        setBadge("error");
      } finally {
        setBusy(false);
      }
    },
    [api]
  );

  useEffect(() => {
    const cached = rawSnapshots[selectedPath];
    if (cached) {
      setOutput(cached);
      setBadge("auto-fetched");
      return;
    }
    const local = liveCache[selectedPath];
    if (local) {
      setOutput(local);
      setBadge("live");
      return;
    }
    void fetchLive(selectedPath);
  }, [selectedPath, rawSnapshots, liveCache, fetchLive]);

  function handlePresetClick(targetPath: string) {
    setSelectedPath(targetPath);
    setInputPath(targetPath);
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void fetchLive(inputPath);
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(output);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API unavailable in insecure context
    }
  }

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <h2 className="font-display text-base font-semibold text-white flex items-center gap-2.5">
          <i className="fa-solid fa-code text-sky-400" />
          Raw LEDM / eSCL / CDM Inspector
        </h2>
        <span className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-0.5 font-mono text-xs text-sky-300">
          {badge}
        </span>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-wrap gap-2">
        <input
          type="text"
          value={inputPath}
          onChange={(e) => setInputPath(e.target.value)}
          className="w-full sm:w-auto sm:flex-1 min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={busy}
          className="rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-slate-950 transition"
        >
          {busy ? "Fetching..." : "Fetch Live"}
        </button>
        <button
          type="button"
          onClick={handleCopy}
          className="rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 transition"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </form>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {PRESETS.map((preset) => {
          const isCached = Boolean(rawSnapshots[preset.path] || liveCache[preset.path]);
          const active = selectedPath === preset.path;
          return (
            <button
              key={preset.path}
              type="button"
              onClick={() => handlePresetClick(preset.path)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition ${
                active
                  ? "border-sky-500/60 bg-sky-500/15 text-sky-200"
                  : "border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${isCached ? "bg-emerald-400" : "bg-slate-600"}`}
                title={isCached ? "Cached" : "Fetches live on click"}
              />
              <span>{preset.label}</span>
            </button>
          );
        })}
      </div>

      <pre className="mt-4 max-h-[600px] max-w-full overflow-auto rounded-xl border border-slate-800 bg-[#05070c] p-4 font-mono text-xs leading-relaxed text-slate-300">
        {output}
      </pre>
    </section>
  );
}
