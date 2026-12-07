"use client";

import type { AdminAuthStatus, DeviceInfo } from "@/types/printer";

export type WorkspaceTab =
  | "print"
  | "scan"
  | "overview"
  | "system"
  | "maintenance"
  | "network"
  | "logs"
  | "connect"
  | "inspector";

export const ADMIN_TABS: ReadonlySet<WorkspaceTab> = new Set<WorkspaceTab>([
  "system",
  "maintenance",
  "network",
  "logs",
  "inspector",
]);

export const TAB_META: Record<WorkspaceTab, { label: string; icon: string }> = {
  print: { label: "Print", icon: "fa-print" },
  scan: { label: "Scan", icon: "fa-expand" },
  overview: { label: "Overview", icon: "fa-gauge-high" },
  system: { label: "System & Ink", icon: "fa-microchip" },
  maintenance: { label: "Maintenance", icon: "fa-wrench" },
  network: { label: "Network & FW", icon: "fa-shield-halved" },
  logs: { label: "Jobs & Logs", icon: "fa-clipboard-list" },
  connect: { label: "Connect OS", icon: "fa-network-wired" },
  inspector: { label: "Raw XML", icon: "fa-code" },
};

const PRIMARY_TABS: WorkspaceTab[] = ["print", "scan"];
const CORE_TABS: WorkspaceTab[] = ["overview", "system", "maintenance", "network", "logs"];
const TOOL_TABS: WorkspaceTab[] = ["connect", "inspector"];

interface TopBarProps {
  device: DeviceInfo;
  printerUrl: string;
  fetchedAt: string;
  isOnline: boolean;
  loading: boolean;
  pollSec: number;
  activeTabs: WorkspaceTab[];
  multiTabMode: boolean;
  alertCount: number;
  snapshotCount: number;
  adminAuth: AdminAuthStatus;
  onPollChange: (seconds: number) => void;
  onRefresh: () => void;
  onSelectTab: (tab: WorkspaceTab, additive: boolean) => void;
  onToggleMultiTab: () => void;
  onLockAdmin: () => void;
}

export function TopBar(props: TopBarProps) {
  const syncTime = formatTime(props.fetchedAt);
  const isAdminLocked = props.adminAuth.lock_enabled && !props.adminAuth.authenticated;

  function renderTabButton(tab: WorkspaceTab, prominent = false) {
    const meta = TAB_META[tab];
    const active = props.activeTabs.includes(tab);
    const lockedTab = isAdminLocked && ADMIN_TABS.has(tab);
    const badge =
      tab === "overview" && props.alertCount > 0
        ? String(props.alertCount)
        : tab === "inspector" && props.snapshotCount > 0 && !lockedTab
          ? String(props.snapshotCount)
          : undefined;

    const baseStyle = prominent
      ? active
        ? "bg-sky-500 text-slate-950 shadow-sm font-semibold"
        : "text-sky-200 hover:bg-sky-500/20 font-semibold"
      : active
        ? "bg-slate-800 text-sky-300 border border-sky-500/40"
        : "text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 border border-transparent";

    return (
      <button
        key={tab}
        type="button"
        onClick={(e) => props.onSelectTab(tab, props.multiTabMode || e.ctrlKey || e.metaKey)}
        className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs transition ${baseStyle}`}
      >
        <i className={`fa-solid ${meta.icon} text-[11px]`} />
        <span>{meta.label}</span>
        {lockedTab && (
          <i className="fa-solid fa-lock text-[9px] text-amber-400" title="Admin login required" />
        )}
        {badge && (
          <span
            className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
              prominent && active ? "bg-slate-950/20 text-slate-950" : "bg-slate-950/80 text-sky-300"
            }`}
          >
            {badge}
          </span>
        )}
      </button>
    );
  }

  return (
    <header className="mb-2.5 sm:mb-3 rounded-2xl border border-slate-800/90 bg-slate-900/80 backdrop-blur-md px-3.5 py-2.5 sm:px-5 sm:py-3 shadow-xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-400">
            <i className="fa-solid fa-print text-base" />
            <span
              className={`absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full ring-2 ring-slate-900 ${
                props.isOnline ? "bg-emerald-400 shadow-[0_0_8px_#34d399]" : "bg-amber-400"
              }`}
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="font-display text-base sm:text-lg font-bold tracking-tight text-white break-words">
                {props.device.model}
              </h1>
              {props.device.sku && (
                <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-sky-300 border border-slate-700 shrink-0">
                  SKU {props.device.sku}
                </span>
              )}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] sm:text-[11px] text-slate-400">
              <span className="break-all">{props.printerUrl}</span>
              {props.device.firmware !== "Unknown" && (
                <span className="break-all">· FW {props.device.firmware}</span>
              )}
              {syncTime && <span>· Synced {syncTime}</span>}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {props.adminAuth.lock_enabled && (
            <button
              type="button"
              onClick={() => {
                if (isAdminLocked) {
                  props.onSelectTab("network", false);
                } else {
                  props.onLockAdmin();
                }
              }}
              title={
                isAdminLocked
                  ? "Admin settings are locked — click to sign in"
                  : "Signed in as admin — click to lock admin settings"
              }
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                isAdminLocked
                  ? "border-amber-500/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                  : "border-emerald-500/45 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
              }`}
            >
              <i className={`fa-solid ${isAdminLocked ? "fa-lock" : "fa-lock-open"} text-[11px]`} />
              <span>{isAdminLocked ? "Admin Locked" : "Lock Admin"}</span>
            </button>
          )}

          <button
            type="button"
            onClick={props.onToggleMultiTab}
            title="Pin up to 3 tabs side-by-side on wide screens (or Ctrl/Cmd+Click any tab)"
            className={`hidden xl:inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
              props.multiTabMode || props.activeTabs.length > 1
                ? "border-sky-500/50 bg-sky-500/15 text-sky-200"
                : "border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-200"
            }`}
          >
            <i className="fa-solid fa-table-columns text-[11px]" />
            <span>
              {props.multiTabMode || props.activeTabs.length > 1
                ? `Split (${props.activeTabs.length}/3)`
                : "Split View"}
            </span>
          </button>

          <div className="flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-xs text-slate-400">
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
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-slate-950 transition"
          >
            <i className={`fa-solid fa-arrows-rotate ${props.loading ? "fa-spin" : ""}`} />
            <span>{props.loading ? "Syncing" : "Sync All"}</span>
          </button>
        </div>
      </div>

      <nav
        className="mt-2.5 flex flex-wrap items-center gap-1.5 sm:gap-2 border-t border-slate-800/80 pt-2.5"
        aria-label="Primary"
      >
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-sky-500/30 bg-sky-500/10 p-1">
          {PRIMARY_TABS.map((tab) => renderTabButton(tab, true))}
        </div>

        <span className="hidden md:inline-block h-5 w-px bg-slate-800 shrink-0" />

        <div className="flex flex-wrap items-center gap-1">
          {CORE_TABS.map((tab) => renderTabButton(tab))}
        </div>

        <span className="hidden lg:inline-block h-5 w-px bg-slate-800 shrink-0 ml-auto" />

        <div className="flex flex-wrap items-center gap-1">
          {TOOL_TABS.map((tab) => renderTabButton(tab))}
        </div>
      </nav>
    </header>
  );
}

function formatTime(iso: string): string {
  if (!iso) return "";
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toLocaleTimeString();
}
