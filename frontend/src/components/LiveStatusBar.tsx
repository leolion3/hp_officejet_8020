"use client";

import type { DeviceInfo, LiveStatusData } from "@/types/printer";

interface LiveStatusBarProps {
  live: LiveStatusData | null;
  connected: boolean;
  device: DeviceInfo;
  quietBusy: boolean;
  adminLocked?: boolean;
  onQuickToggleQuiet: () => void;
}

export function LiveStatusBar({
  live,
  connected,
  device,
  quietBusy,
  adminLocked = false,
  onQuickToggleQuiet,
}: LiveStatusBarProps) {
  const printBusy = live?.printer_state === "Printing" || (live?.active_print_jobs.length ?? 0) > 0;
  const scanBusy = live?.scanner_state === "Processing" || (live?.active_scan_jobs.length ?? 0) > 0;
  const adfLabel = (live?.adf_state || "Unknown").replace(/^ScannerAdf/i, "");

  return (
    <section className="mb-1 rounded-2xl border border-slate-800/90 bg-slate-900/70 px-3.5 py-2 sm:px-4 sm:py-2.5 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-3 sm:gap-5">
          <div className="flex items-center gap-2 font-mono text-[11px] text-slate-400">
            <span
              className={`h-2 w-2 rounded-full ${
                connected ? "bg-emerald-400 animate-pulse" : "bg-amber-400"
              }`}
            />
            <span>{connected ? "SYNC LIVE" : "RECONNECTING"}</span>
          </div>

          <StatusPill
            icon="fa-print"
            label="Print Engine"
            value={live?.printer_state || "Connecting..."}
            active={printBusy}
            detail={live && live.queued_job_count > 0 ? `${live.queued_job_count} queued` : undefined}
          />

          <StatusPill
            icon="fa-expand"
            label="Scanner"
            value={live?.scanner_state || "Connecting..."}
            active={scanBusy}
            detail={`ADF ${adfLabel}`}
          />
        </div>

        <button
          type="button"
          onClick={onQuickToggleQuiet}
          disabled={quietBusy || adminLocked}
          title={adminLocked ? "Unlock admin settings to toggle Quiet Mode" : undefined}
          className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 font-medium transition disabled:opacity-50 ${
            device.quiet_mode_enabled
              ? "border-indigo-500/50 bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/25"
              : "border-slate-700 bg-slate-950 text-slate-400 hover:text-slate-200"
          }`}
        >
          <i className={`fa-solid ${quietBusy ? "fa-spinner fa-spin" : adminLocked ? "fa-lock" : "fa-moon"}`} />
          <span>Quiet Mode: {device.quiet_mode_enabled ? "ON" : "OFF"}</span>
        </button>
      </div>

      {live && (live.active_print_jobs.length > 0 || live.active_scan_jobs.length > 0) && (
        <div className="mt-2.5 flex flex-wrap gap-2 border-t border-slate-800 pt-2.5 text-xs">
          {live.active_print_jobs.map((job) => (
            <div
              key={`ipp-${job.job_id}`}
              className="inline-flex flex-wrap max-w-full items-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-sky-200"
            >
              <i className="fa-solid fa-spinner fa-spin text-[10px] shrink-0" />
              <span className="font-semibold shrink-0">Print #{job.job_id}:</span>
              <span className="break-words">{job.name}</span>
              <span className="font-mono text-[10px] text-sky-300 shrink-0">{job.state}</span>
            </div>
          ))}
          {live.active_scan_jobs.map((job) => (
            <div
              key={`scan-${job.job_uuid}`}
              className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-emerald-200"
            >
              <i className="fa-solid fa-spinner fa-spin text-[10px]" />
              <span className="font-semibold">Scan:</span>
              <span className="font-mono text-[10px]">{job.job_uuid.slice(0, 8)}</span>
              <span>{job.state}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function StatusPill({
  icon,
  label,
  value,
  active,
  detail,
}: {
  icon: string;
  label: string;
  value: string;
  active: boolean;
  detail?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0 max-w-full">
      <i className={`fa-solid ${icon} ${active ? "text-sky-400" : "text-slate-500"}`} />
      <span className="text-slate-500">{label}:</span>
      <span
        className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${
          active
            ? "bg-sky-500/20 text-sky-300 border border-sky-500/40"
            : "bg-slate-800/80 text-slate-200"
        }`}
      >
        {value}
      </span>
      {detail && <span className="font-mono text-[11px] text-slate-500">({detail})</span>}
    </div>
  );
}
