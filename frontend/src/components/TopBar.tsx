"use client";

import type { DeviceInfo } from "@/types/printer";

export type WorkspaceTab = "overview" | "print" | "scan" | "connect" | "inspector";

interface TopBarProps {
  device: DeviceInfo;
  printerUrl: string;
  fetchedAt: string;
  isOnline: boolean;
  loading: boolean;
  pollSec: number;
  activeTab: WorkspaceTab;
  alertCount: number;
  snapshotCount: number;
  onPollChange: (seconds: number) => void;
  onRefresh: () => void;
  onTabChange: (tab: WorkspaceTab) => void;
}

const TABS: Array<{ id: WorkspaceTab; label: string; icon: string }> = [
  { id: "overview", label: "Overview", icon: "fa-gauge-high" },
  { id: "print", label: "Print Dialog", icon: "fa-print" },
  { id: "scan", label: "Scan Studio", icon: "fa-expand" },
  { id: "connect", label: "Connect OS", icon: "fa-network-wired" },
  { id: "inspector", label: "Raw XML", icon: "fa-code" },
];

export function TopBar(props: TopBarProps) {
  const syncTime = formatTime(props.fetchedAt);

  return (
    <header className="mb-6 rounded-2xl border border-slate-800/90 bg-slate-900/75 backdrop-blur-md p-4 sm:p-5 shadow-xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="relative flex h-11 w-11 items-center justify-center rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-400">
            <i className="fa-solid fa-print text-lg" />
            <span
              className={`absolute -right-1 -top-1 h-3 w-3 rounded-full ring-2 ring-slate-900 ${
                props.isOnline ? "bg-emerald-400 shadow-[0_0_10px_#34d399]" : "bg-amber-400"
              }`}
            />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="font-display text-lg sm:text-xl font-bold tracking-tight text-white">
                {props.device.model}
              </h1>
              {props.device.sku && (
                <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-xs text-sky-300 border border-slate-700">
                  SKU {props.device.sku}
                </span>
              )}
            </div>
            <p className="font-mono text-xs text-slate-400 mt-0.5">
              {props.printerUrl}
              {props.device.firmware !== "Unknown" ? ` · FW ${props.device.firmware}` : ""}
              {syncTime ? ` · Synced ${syncTime}` : ""}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-xs text-slate-400">
            <i className="fa-regular fa-clock text-sky-400" />
            <select
              value={props.pollSec}
              onChange={(e) => props.onPollChange(Number(e.target.value))}
              className="bg-transparent text-slate-200 focus:outline-none"
              aria-label="Auto refresh interval"
            >
              <option value={0} className="bg-slate-900">Manual</option>
              <option value={15} className="bg-slate-900">15s</option>
              <option value={30} className="bg-slate-900">30s</option>
              <option value={60} className="bg-slate-900">60s</option>
            </select>
          </div>

          <button
            type="button"
            onClick={props.onRefresh}
            disabled={props.loading}
            className="inline-flex items-center gap-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-slate-950 transition"
          >
            <i className={`fa-solid fa-arrows-rotate ${props.loading ? "fa-spin" : ""}`} />
            <span>{props.loading ? "Syncing" : "Sync All"}</span>
          </button>
        </div>
      </div>

      <nav className="mt-4 flex flex-wrap gap-2 border-t border-slate-800/80 pt-3.5" aria-label="Primary">
        {TABS.map((tab) => {
          const active = props.activeTab === tab.id;
          const badge =
            tab.id === "overview" && props.alertCount > 0
              ? String(props.alertCount)
              : tab.id === "inspector" && props.snapshotCount > 0
                ? String(props.snapshotCount)
                : undefined;

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => props.onTabChange(tab.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs sm:text-sm font-medium transition ${
                active
                  ? "bg-sky-500/15 text-sky-300 border border-sky-500/40 shadow-sm"
                  : "text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 border border-transparent"
              }`}
            >
              <i className={`fa-solid ${tab.icon} text-xs`} />
              <span>{tab.label}</span>
              {badge && (
                <span className="rounded-full bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
}

function formatTime(iso: string): string {
  if (!iso) return "";
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toLocaleTimeString();
}
