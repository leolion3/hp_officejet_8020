"use client";

import { useEffect, useState } from "react";
import type { PrinterApiClient } from "@/lib/printerApi";
import type { OsDiagnosticsData } from "@/types/printer";

interface ConnectDevicesCardProps {
  api: PrinterApiClient;
  model: string;
  defaultIppPort?: number;
}

export function ConnectDevicesCard({
  api,
  model,
  defaultIppPort = 631,
}: ConnectDevicesCardProps) {
  const [host, setHost] = useState("your-server-ip");
  const [httpsPort, setHttpsPort] = useState("");
  const [ippPort, setIppPort] = useState(String(defaultIppPort || 631));
  const [portEdited, setPortEdited] = useState(false);
  const [copiedKey, setCopiedKey] = useState("");
  const [diagBusy, setDiagBusy] = useState(false);
  const [diagError, setDiagError] = useState("");
  const [diag, setDiag] = useState<OsDiagnosticsData | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      if (window.location.hostname) setHost(window.location.hostname);
      if (window.location.protocol === "https:" && window.location.port && window.location.port !== "443") {
        setHttpsPort(window.location.port);
      }
    }
  }, []);

  useEffect(() => {
    if (!portEdited && defaultIppPort) {
      setIppPort(String(defaultIppPort));
    }
  }, [defaultIppPort, portEdited]);

  const cleanIppPort = ippPort.replace(/\D/g, "") || "631";
  const ippHostPort = `${host}:${cleanIppPort}`;
  const ippUri = `ipp://${ippHostPort}/ipp/print`;
  const ippsUri = httpsPort ? `ipps://${host}:${httpsPort}/ipp/print` : `ipps://${host}/ipp/print`;
  const esclUri = `http://${ippHostPort}/eSCL/`;
  const safeModel = (model || "HP OfficeJet Pro").replace(/"/g, "");

  async function copy(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(""), 1600);
    } catch {
      // Clipboard API unavailable in insecure context
    }
  }

  async function runDiagnostics() {
    setDiagBusy(true);
    setDiagError("");
    try {
      const result = await api.diagnoseOsIntegration();
      setDiag(result);
    } catch (err) {
      setDiagError(err instanceof Error ? err.message : String(err));
    } finally {
      setDiagBusy(false);
    }
  }

  const platforms = [
    {
      name: "macOS (AirPrint / IPP Everywhere)",
      icon: "fa-brands fa-apple",
      command: `sudo lpadmin -p HP_OfficeJet_Local -E -D "${safeModel}" -v "${ippUri}" -m everywhere`,
      steps: `Recommended: run the one-line command below in Terminal (uses Apple's built-in driverless IPP Everywhere — no HP driver needed). Or in System Settings → Printers & Scanners → Add Printer → IP tab: Address ${ippHostPort}, Protocol: AirPrint (or IPP), Queue: ipp/print, Use: AirPrint.`,
    },
    {
      name: "Windows 10 / 11",
      icon: "fa-brands fa-windows",
      command: `http://${ippHostPort}/ipp/print`,
      steps: "Settings → Bluetooth & devices → Printers & scanners → Add manually → Select a shared printer by name → paste the HTTP IPP URL below (uses Microsoft IPP Class Driver).",
    },
    {
      name: "Linux (CUPS + SANE)",
      icon: "fa-brands fa-linux",
      command: `lpadmin -p HP_OfficeJet_Local -E -D "${safeModel}" -v "${ippUri}" -m everywhere`,
      steps: `For scanning with sane-airscan, add "${safeModel}" = ${esclUri}, eSCL under [devices] in /etc/sane.d/airscan.conf.`,
    },
    {
      name: "Android",
      icon: "fa-brands fa-android",
      command: ippUri,
      steps: `Settings → Connected devices → Printing → Default Print Service → Menu → Add printer → Add by IP address → enter ${ippHostPort}/ipp/print (or use Mopria Print Service).`,
    },
    {
      name: "iPhone / iPad (iOS)",
      icon: "fa-solid fa-mobile-screen-button",
      command: ippsUri,
      steps: `Print directly via the Print tab in Safari, or for native AirPrint discovery across subnets, advertise _ipp._tcp via Avahi pointing to ${ippHostPort} with rp=ipp/print.`,
    },
  ];

  return (
    <section className="space-y-5">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-white flex items-center gap-2.5">
            <i className="fa-solid fa-network-wired text-sky-400" />
            Direct OS Printer &amp; Scanner Endpoints
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950/80 px-2.5 py-1 text-xs text-slate-400">
              <span>IPP Port</span>
              <input
                type="text"
                inputMode="numeric"
                value={ippPort}
                onChange={(e) => {
                  setPortEdited(true);
                  setIppPort(e.target.value);
                }}
                aria-label="Public IPP port"
                className="w-16 bg-transparent font-mono text-xs text-sky-300 focus:outline-none"
              />
            </label>

            <button
              type="button"
              disabled={diagBusy}
              onClick={() => void runDiagnostics()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-sky-200 transition"
            >
              <i className={`fa-solid ${diagBusy ? "fa-spinner fa-spin" : "fa-stethoscope"} text-[11px]`} />
              <span>{diagBusy ? "Testing..." : "Test IPP & eSCL Proxy"}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <UriTile label="IPP Print (No TLS Prompt)" uri={ippUri} copied={copiedKey === "ipp"} onCopy={() => copy("ipp", ippUri)} />
          <UriTile label="IPPS Print (TLS)" uri={ippsUri} copied={copiedKey === "ipps"} onCopy={() => copy("ipps", ippsUri)} />
          <UriTile label="eSCL Network Scanner" uri={esclUri} copied={copiedKey === "escl"} onCopy={() => copy("escl", esclUri)} />
        </div>

        {diagError && (
          <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 font-mono text-xs text-rose-300 break-words">
            Diagnostics failed: {diagError}
          </div>
        )}

        {diag && (
          <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <DiagBadge ok={diag.ipp_reachable} label={`IPP ${diag.ipp_status_name} (${diag.ipp_status_hex})`} />
              <DiagBadge ok={diag.airprint_ready} label="macOS AirPrint (URF)" />
              <DiagBadge ok={diag.everywhere_ready} label="IPP Everywhere (PWG/PDF)" />
              <DiagBadge
                ok={diag.escl_reachable}
                label={`eSCL Scanner${diag.escl_version ? ` v${diag.escl_version}` : ""}`}
              />
            </div>

            {diag.error && (
              <p className="font-mono text-rose-300 break-words">{diag.error}</p>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 font-mono text-[11px] text-slate-400">
              {diag.make_and_model && (
                <div className="break-words">
                  <span className="text-slate-500">Model: </span>
                  <span className="text-slate-200">{diag.make_and_model}</span>
                </div>
              )}
              {diag.ipp_transport && (
                <div className="break-all">
                  <span className="text-slate-500">Upstream: </span>
                  <span className="text-slate-200">{diag.ipp_transport}</span>
                </div>
              )}
              {diag.rewritten_printer_uris.length > 0 && (
                <div className="md:col-span-2 break-all">
                  <span className="text-slate-500">Advertised URIs: </span>
                  <span className="text-sky-300">{diag.rewritten_printer_uris.join(" · ")}</span>
                </div>
              )}
              {diag.document_formats.length > 0 && (
                <div className="md:col-span-2 break-words">
                  <span className="text-slate-500">Formats: </span>
                  <span className="text-slate-300">{diag.document_formats.join(", ")}</span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {platforms.map((os) => (
          <div key={os.name} className="min-w-0 rounded-2xl border border-slate-800 bg-slate-900/75 p-5 flex flex-col justify-between gap-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-white flex items-center gap-2 mb-2">
                <i className={`${os.icon} text-sky-400`} />
                {os.name}
              </h3>
              <p className="text-xs leading-relaxed text-slate-400 break-words">{os.steps}</p>
            </div>
            <div className="min-w-0 flex items-start justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2">
              <code className="min-w-0 flex-1 font-mono text-[11px] text-sky-300 break-all">{os.command}</code>
              <button
                type="button"
                onClick={() => copy(os.name, os.command)}
                className="shrink-0 pt-0.5 text-xs text-slate-400 hover:text-white"
              >
                <i className={`fa-solid ${copiedKey === os.name ? "fa-check text-emerald-400" : "fa-copy"}`} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function DiagBadge({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] ${
        ok
          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
          : "border-amber-500/40 bg-amber-500/10 text-amber-300"
      }`}
    >
      <i className={`fa-solid ${ok ? "fa-circle-check" : "fa-triangle-exclamation"} text-[10px]`} />
      <span>{label}</span>
    </span>
  );
}

function UriTile({
  label,
  uri,
  copied,
  onCopy,
}: {
  label: string;
  uri: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-800 bg-slate-950/80 p-3.5">
      <div className="text-[11px] text-slate-400 mb-1">{label}</div>
      <div className="min-w-0 flex items-start justify-between gap-2">
        <code className="min-w-0 flex-1 font-mono text-xs text-sky-300 break-all">{uri}</code>
        <button type="button" onClick={onCopy} className="shrink-0 pt-0.5 text-xs text-slate-400 hover:text-white">
          <i className={`fa-solid ${copied ? "fa-check text-emerald-400" : "fa-copy"}`} />
        </button>
      </div>
    </div>
  );
}
