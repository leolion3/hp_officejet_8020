"use client";

import { useState } from "react";
import type { ControlApiClient } from "@/lib/controlApi";
import type { CdmTelemetryData, ControlSnapshot } from "@/types/control";

interface LogsJobsPanelProps {
  api: ControlApiClient;
  snapshot: ControlSnapshot;
  onRefresh: () => Promise<void>;
}

export function LogsJobsPanel({ api, snapshot, onRefresh }: LogsJobsPanelProps) {
  const [walkName, setWalkName] = useState("Home Server");
  const [walkHost, setWalkHost] = useState("hp-webui.local");
  const [walkShortcut, setWalkShortcut] = useState("SavePDF");
  const [cdmCat, setCdmCat] = useState("fwUpdate");
  const [cdmData, setCdmData] = useState<CdmTelemetryData | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);

  async function runAction(fn: () => Promise<{ message: string }>) {
    setBusy(true);
    setToast(null);
    try {
      const res = await fn();
      setToast({ ok: true, text: res.message });
      await onRefresh();
    } catch (err) {
      setToast({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  async function loadTelemetry(category: string) {
    setCdmCat(category);
    setBusy(true);
    try {
      setCdmData(await api.getTelemetry(category));
    } catch (err) {
      setToast({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {toast && (
        <div
          className={`rounded-xl border px-4 py-2.5 font-mono text-xs break-words ${
            toast.ok
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
              : "border-rose-500/40 bg-rose-500/10 text-rose-300"
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Unified Job Queue + Walk-Up Scan */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="min-w-0 rounded-2xl border border-slate-800 bg-slate-900/75 p-5">
          <h2 className="font-display text-sm font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2 mb-3.5">
            <i className="fa-solid fa-list-check text-sky-400" />
            Unified Printer Job Log ({snapshot.jobs.length})
          </h2>
          <div className="max-h-[300px] overflow-auto space-y-1.5 pr-1">
            {snapshot.jobs.length === 0 ? (
              <p className="text-xs text-slate-500">No recent jobs reported by printer.</p>
            ) : (
              snapshot.jobs.map((job) => {
                const active = job.state === "Processing" || job.state === "Pending";
                return (
                  <div
                    key={job.job_id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="font-mono text-slate-400">#{job.job_id}</span>
                      <span className="font-semibold text-slate-200">{job.category}</span>
                      {job.source && <span className="font-mono text-[11px] text-slate-500">{job.source}</span>}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] ${
                          active
                            ? "bg-sky-500/20 text-sky-300"
                            : job.state === "Completed"
                              ? "bg-emerald-500/15 text-emerald-300"
                              : "bg-slate-800 text-slate-400"
                        }`}
                      >
                        {job.state}
                      </span>
                      {active && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void runAction(() => api.cancelJob(job.job_id))}
                          className="rounded-md bg-rose-500/20 px-2 py-0.5 text-[10px] text-rose-300 hover:bg-rose-500/30"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="min-w-0 rounded-2xl border border-slate-800 bg-slate-900/75 p-5 space-y-3.5">
          <h2 className="font-display text-sm font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2">
            <i className="fa-solid fa-desktop text-indigo-400" />
            Walk-Up Scan-to-Computer Targets
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="text"
              placeholder="Display Name"
              value={walkName}
              onChange={(e) => setWalkName(e.target.value)}
              className="w-full min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
            />
            <input
              type="text"
              placeholder="Hostname / IP"
              value={walkHost}
              onChange={(e) => setWalkHost(e.target.value)}
              className="w-full min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
            />
            <select
              value={walkShortcut}
              onChange={(e) => setWalkShortcut(e.target.value)}
              className="w-full min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
            >
              {(snapshot.walkup_shortcuts.length ? snapshot.walkup_shortcuts : ["SavePDF", "SaveJPEG"]).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            disabled={busy || !walkName.trim() || !walkHost.trim()}
            onClick={() => void runAction(() => api.addWalkup(walkName.trim(), walkHost.trim(), walkShortcut))}
            className="rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 px-4 py-2 text-xs font-semibold text-slate-950"
          >
            Register on Touchscreen
          </button>

          <div className="space-y-1.5 pt-2 border-t border-slate-800">
            {snapshot.walkup_destinations.length === 0 ? (
              <p className="text-xs text-slate-500">No walk-up computer targets registered.</p>
            ) : (
              snapshot.walkup_destinations.map((d) => (
                <div
                  key={d.uuid}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1 break-words">
                    <span className="font-semibold text-slate-200">{d.name}</span>
                    <span className="ml-2 font-mono text-slate-500">{d.hostname} · {d.shortcut}</span>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAction(() => api.deleteWalkup(d.uuid))}
                    className="shrink-0 text-rose-400 hover:text-rose-300 text-xs p-1"
                    title="Remove destination"
                  >
                    <i className="fa-solid fa-trash" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      {/* Hardware Event Log */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5">
        <h2 className="font-display text-sm font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2 mb-3.5">
          <i className="fa-solid fa-clipboard-list text-amber-400" />
          Hardware Event Log ({snapshot.event_logs.length} entries)
        </h2>
        {snapshot.event_logs.length === 0 ? (
          <p className="text-xs text-slate-500">No hardware event log entries recorded.</p>
        ) : (
          <div className="max-h-[280px] w-full overflow-auto">
            <table className="w-full min-w-[540px] text-left text-xs">
              <thead className="text-slate-500 border-b border-slate-800">
                <tr>
                  <th className="py-2 pr-3 whitespace-nowrap">#</th>
                  <th className="py-2 pr-3 whitespace-nowrap">Code</th>
                  <th className="py-2 pr-3 whitespace-nowrap">Severity</th>
                  <th className="py-2 pr-3 whitespace-nowrap">Pages</th>
                  <th className="py-2 pr-3 whitespace-nowrap">Timestamp</th>
                  <th className="py-2 whitespace-nowrap">Firmware</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono">
                {snapshot.event_logs.map((ev, idx) => (
                  <tr key={`${ev.sequence}-${idx}`}>
                    <td className="py-2 pr-3 text-slate-500 whitespace-nowrap">{ev.sequence}</td>
                    <td className="py-2 pr-3 text-sky-300 whitespace-nowrap">{ev.code}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      <span
                        className={`rounded-md px-2 py-0.5 text-[10px] ${
                          ev.severity === "Error"
                            ? "bg-rose-500/15 text-rose-300"
                            : ev.severity === "Warning"
                              ? "bg-amber-500/15 text-amber-300"
                              : "bg-slate-800 text-slate-300"
                        }`}
                      >
                        {ev.severity}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-slate-300 whitespace-nowrap">{ev.impressions ?? "--"}</td>
                    <td className="py-2 pr-3 text-slate-400 whitespace-nowrap">{ev.timestamp.replace(".0Z", "Z")}</td>
                    <td className="py-2 text-slate-500 whitespace-nowrap">{ev.firmware}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* CDM JSON Telemetry Explorer */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-sm font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2">
            <i className="fa-solid fa-satellite-dish text-sky-400" />
            CDM Telemetry History (JSON)
          </h2>
          <div className="flex flex-wrap gap-1.5">
            {(snapshot.telemetry_categories.length
              ? snapshot.telemetry_categories
              : ["fwUpdate", "printHead", "supply", "jobError", "wifiNetwork", "systemError"]
            ).map((cat) => (
              <button
                key={cat}
                type="button"
                disabled={busy}
                onClick={() => void loadTelemetry(cat)}
                className={`rounded-lg border px-2.5 py-1 font-mono text-xs transition ${
                  cdmCat === cat && cdmData
                    ? "border-sky-500/50 bg-sky-500/15 text-sky-300"
                    : "border-slate-700 bg-slate-950 text-slate-400 hover:text-slate-100"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>
        <pre className="max-h-[340px] max-w-full overflow-auto rounded-xl border border-slate-800 bg-[#05070c] p-3.5 font-mono text-[11px] text-slate-300">
          {cdmData
            ? JSON.stringify(cdmData, null, 2)
            : "Select any CDM telemetry category above to load full firmware/supply/printhead/job event history."}
        </pre>
      </section>
    </div>
  );
}
