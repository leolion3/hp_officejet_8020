"use client";

import { useEffect, useState } from "react";
import type { PrinterApiClient } from "@/lib/printerApi";

const PRESETS = [
  { label: "ProductConfig", path: "/DevMgmt/ProductConfigDyn.xml" },
  { label: "ProductStatus", path: "/DevMgmt/ProductStatusDyn.xml" },
  { label: "Consumables", path: "/DevMgmt/ConsumableConfigDyn.xml" },
  { label: "Usage", path: "/DevMgmt/ProductUsageDyn.xml" },
  { label: "eSCL Status", path: "/eSCL/ScannerStatus" },
  { label: "eSCL Caps", path: "/eSCL/ScannerCapabilities" },
];

interface RawInspectorCardProps {
  api: PrinterApiClient;
  rawSnapshots: Record<string, string>;
}

export function RawInspectorCard({ api, rawSnapshots }: RawInspectorCardProps) {
  const [path, setPath] = useState(PRESETS[0].path);
  const [output, setOutput] = useState("Loading cached telemetry XML...");
  const [badge, setBadge] = useState("cached");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const cached = rawSnapshots[path];
    if (cached) {
      setOutput(cached);
      setBadge("auto-fetched");
    }
  }, [rawSnapshots, path]);

  function selectPreset(target: string) {
    setPath(target);
    if (rawSnapshots[target]) {
      setOutput(rawSnapshots[target]);
      setBadge("auto-fetched");
      return;
    }
    void fetchLive(target);
  }

  async function fetchLive(target: string) {
    setPath(target);
    setBusy(true);
    setBadge("live");
    setOutput(`GET ${target} ...`);
    try {
      const res = await api.inspectRaw(target);
      setOutput(`<!-- HTTP ${res.status_code} (${res.content_type}) -->\n${res.body}`);
    } catch (error) {
      setOutput(`Error: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleCopy() {
    await navigator.clipboard.writeText(output);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 sm:p-6">
      <div className="flex items-center justify-between gap-2 mb-4">
        <h2 className="font-display text-base font-semibold text-white flex items-center gap-2.5">
          <i className="fa-solid fa-code text-sky-400" />
          Raw LEDM / eSCL Inspector
        </h2>
        <span className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-0.5 font-mono text-xs text-sky-300">
          {badge}
        </span>
      </div>

      <div className="flex flex-wrap gap-2">
        <input
          type="text"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          className="flex-1 min-w-[220px] rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 font-mono text-xs text-slate-100"
        />
        <button
          type="button"
          onClick={() => fetchLive(path)}
          disabled={busy}
          className="rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-slate-950"
        >
          {busy ? "Fetching..." : "Fetch Live"}
        </button>
        <button
          type="button"
          onClick={handleCopy}
          className="rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {PRESETS.map((p) => (
          <button
            key={p.path}
            type="button"
            onClick={() => selectPreset(p.path)}
            className={`rounded-lg border px-2.5 py-1 text-xs transition ${
              path === p.path
                ? "border-sky-500/50 bg-sky-500/15 text-sky-300"
                : "border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200"
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      <pre className="mt-4 max-h-[540px] overflow-auto rounded-xl border border-slate-800 bg-[#05070c] p-4 font-mono text-xs leading-relaxed text-slate-300">
        {output}
      </pre>
    </section>
  );
}
