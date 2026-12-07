"use client";

import { useCallback, useEffect, useState } from "react";
import { AdminLockCard } from "@/components/AdminLockCard";
import { ConnectDevicesCard } from "@/components/ConnectDevicesCard";
import { LiveStatusBar } from "@/components/LiveStatusBar";
import { LogsJobsPanel } from "@/components/LogsJobsPanel";
import { MaintenancePanel } from "@/components/MaintenancePanel";
import { NetworkSecurityPanel } from "@/components/NetworkSecurityPanel";
import { buildAlertKey, OverviewPanel } from "@/components/OverviewPanel";
import { PrintDialogCard } from "@/components/PrintDialogCard";
import { RawInspectorCard } from "@/components/RawInspectorCard";
import { ScanStudioCard } from "@/components/ScanStudioCard";
import { SystemDetailsPanel } from "@/components/SystemDetailsPanel";
import { ADMIN_TABS, TAB_META, TopBar, type WorkspaceTab } from "@/components/TopBar";
import { controlApi } from "@/lib/controlApi";
import { demoControls, IS_DEMO_MODE } from "@/lib/demoApi";
import { printerApi } from "@/lib/printerApi";
import type { ControlSnapshot } from "@/types/control";
import type {
  AdminAuthStatus,
  DashboardData,
  DocForgeConfigPayload,
  DocForgeStatus,
  LiveStatusData,
  QuietModePayload,
  VirtualInkCalibratePayload,
} from "@/types/printer";

const INITIAL_ADMIN_AUTH: AdminAuthStatus = {
  lock_enabled: false,
  authenticated: true,
  credentials_configured: false,
  username_hint: "admin",
};

const MAX_SPLIT_TABS = 3;

const INITIAL_DASHBOARD: DashboardData = {
  printer_url: "Connecting...",
  fetched_at: "",
  device: {
    model: "HP OfficeJet Pro",
    sku: "",
    firmware: "Unknown",
    firmware_date: "",
    firmware_download_id: "",
    ledm_revision: "",
    ledm_date: "",
    serial_number: "",
    product_number: "",
    service_id: "",
    derivative_number: "",
    derivative_status: "",
    woobe_series_id: "",
    manufacturer_date: "",
    hostname: "",
    uuid: "",
    region: "",
    region_id: "",
    region_attempts_remaining: null,
    language: "",
    available_languages_count: 0,
    password_set: false,
    oobe_phase: "",
    device_timestamp: "",
    duplex_installed: true,
    duplex_binding: "",
    fax_installed: false,
    display_type: "",
    display_contrast: null,
    control_panel_access: "",
    power_save: "",
    power_save_timeout: "",
    auto_off_time: "",
    deep_sleep_mode: "",
    quiet_mode_enabled: false,
    quiet_schedule_enabled: false,
    quiet_schedule_active: false,
    quiet_start_time: "22:00",
    quiet_stop_time: "08:00",
    quiet_schedule: "",
    memory_available_kb: null,
    memory_total_kb: null,
    ram_capacity_kb: null,
    rom_capacity_kb: null,
  },
  supply_system: {
    alignment_mode: "",
    chip_info_mode: "",
    slot_direction: "",
    ik_code: "",
    single_cartridge_mode: "",
    store_usage_data: "",
    anti_theft_mode: "",
    subscription_level: null,
    supported_models: {},
  },
  status: { categories: [], alerts: [] },
  consumables: [],
  usage: {
    total_impressions: null,
    monochrome_impressions: null,
    color_impressions: null,
    simplex_sheets: null,
    duplex_sheets: null,
    scans: null,
    adf_scans: null,
    flatbed_scans: null,
    jams: null,
    mispicks: null,
    total_ink_used_ml: null,
    quiet_mode_impressions: null,
  },
  scanner: { scanner_state: "Unknown", adf_state: "Unknown", recent_jobs: [] },
  capabilities: {
    version: "2.63",
    platen: {
      max_width: 2550,
      max_height: 3550,
      resolutions: [75, 100, 150, 200, 300, 400, 600, 1200],
      color_modes: ["RGB24", "Grayscale8", "BlackAndWhite1"],
      intents: ["Document", "Photo", "Preview", "TextAndGraphic"],
      content_types: ["TextAndPhoto", "Text", "Photo"],
      formats: ["application/pdf", "image/jpeg"],
      edge_detection: [],
      feeder_capacity: null,
    },
    adf: {
      max_width: 2550,
      max_height: 4200,
      resolutions: [75, 100, 150, 200, 300],
      color_modes: ["RGB24", "Grayscale8", "BlackAndWhite1"],
      intents: ["Document", "Photo", "Preview", "TextAndGraphic"],
      content_types: ["TextAndPhoto", "Text", "Photo"],
      formats: ["application/pdf", "image/jpeg"],
      edge_detection: ["BottomEdge"],
      feeder_capacity: 35,
    },
    brightness: { min: 0, max: 2000, normal: 1000 },
    contrast: { min: 0, max: 2000, normal: 1000 },
    threshold: { min: 0, max: 255, normal: 128 },
  },
  dismissed_alerts: { categories: [], alerts: [] },
  public_ipp_port: 631,
  raw_snapshots: {},
  errors: [],
};

export default function HomePage() {
  const [dashboard, setDashboard] = useState<DashboardData>(INITIAL_DASHBOARD);
  const [controlSnapshot, setControlSnapshot] = useState<ControlSnapshot | null>(null);
  const [adminAuth, setAdminAuth] = useState<AdminAuthStatus>(INITIAL_ADMIN_AUTH);
  const [docForgeStatus, setDocForgeStatus] = useState<DocForgeStatus | null>(null);
  const [demoAdfLoaded, setDemoAdfLoaded] = useState(false);
  const [demoLidOpen, setDemoLidOpen] = useState(false);
  const [liveStatus, setLiveStatus] = useState<LiveStatusData | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState("");
  const [controlError, setControlError] = useState("");
  const [pollSec, setPollSec] = useState(30);
  const [activeTabs, setActiveTabs] = useState<WorkspaceTab[]>(["overview"]);
  const [multiTabMode, setMultiTabMode] = useState(false);
  const [quietBusy, setQuietBusy] = useState(false);
  const [quietFeedback, setQuietFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const syncAll = useCallback(async () => {
    setLoading(true);
    setFetchError("");
    setControlError("");
    try {
      const authStatus = await printerApi
        .getAdminAuthStatus()
        .catch(() => INITIAL_ADMIN_AUTH);
      setAdminAuth(authStatus);
      const isLockedOut = authStatus.lock_enabled && !authStatus.authenticated;

      const dashPromise = printerApi.getDashboard();
      const dfPromise = printerApi.getDocForgeStatus().catch(() => null);
      const ctrlPromise = isLockedOut
        ? Promise.resolve<ControlSnapshot | null>(null)
        : controlApi.getSnapshot();

      const [dashRes, ctrlRes, dfRes] = await Promise.allSettled([
        dashPromise,
        ctrlPromise,
        dfPromise,
      ]);
      if (dashRes.status === "fulfilled") {
        setDashboard(dashRes.value);
      } else {
        const err = dashRes.reason;
        setFetchError(err instanceof Error ? err.message : String(err));
      }
      if (dfRes.status === "fulfilled") {
        setDocForgeStatus(dfRes.value);
      }
      if (isLockedOut) {
        setControlSnapshot(null);
      } else if (ctrlRes.status === "fulfilled") {
        setControlSnapshot(ctrlRes.value);
      } else {
        const err = ctrlRes.reason;
        setControlError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  async function handleAdminUnlock(username: string, password: string) {
    const nextAuth = await printerApi.loginAdmin(username, password);
    setAdminAuth(nextAuth);
    await syncAll();
  }

  async function handleLockAdmin() {
    try {
      const nextAuth = await printerApi.logoutAdmin();
      setAdminAuth(nextAuth);
      setControlSnapshot(null);
      setDashboard((prev) => ({ ...prev, raw_snapshots: {} }));
    } catch {
      // Ignore logout failure
    }
  }

  async function handleToggleAdminLock(enabled: boolean) {
    const nextAuth = await printerApi.setAdminLock(enabled);
    setAdminAuth(nextAuth);
  }

  async function handleSaveDocForgeConfig(payload: DocForgeConfigPayload): Promise<DocForgeStatus> {
    const nextStatus = await printerApi.updateDocForgeConfig(payload);
    setDocForgeStatus(nextStatus);
    return nextStatus;
  }

  useEffect(() => {
    void syncAll();
  }, [syncAll]);

  useEffect(() => {
    return printerApi.subscribeLiveStatus(setLiveStatus, setSseConnected);
  }, []);

  useEffect(() => {
    if (pollSec <= 0) return;
    const timer = setInterval(() => void syncAll(), pollSec * 1000);
    return () => clearInterval(timer);
  }, [pollSec, syncAll]);

  function handleSelectTab(tab: WorkspaceTab, additive: boolean) {
    if (!additive) {
      setActiveTabs([tab]);
      return;
    }
    setActiveTabs((prev) => toggleMultiTab(prev, tab));
  }

  function handleToggleMultiTab() {
    setMultiTabMode((prev) => {
      const next = !prev;
      if (!next) {
        setActiveTabs((cur) => [cur[0] ?? "overview"]);
      } else {
        setActiveTabs((cur) => (cur.length === 1 ? addDefaultCompanionTab(cur[0]) : cur));
      }
      return next;
    });
  }

  function closePane(tab: WorkspaceTab) {
    setActiveTabs((prev) => {
      const remaining = prev.filter((t) => t !== tab);
      if (remaining.length <= 1) setMultiTabMode(false);
      return remaining.length > 0 ? remaining : ["overview"];
    });
  }

  async function saveQuietMode(payload: QuietModePayload) {
    setQuietBusy(true);
    setQuietFeedback(null);
    try {
      const updatedDevice = await printerApi.updateQuietMode(payload);
      setDashboard((prev) => ({ ...prev, device: updatedDevice }));
      setQuietFeedback({
        ok: true,
        text: `Quiet Mode ${updatedDevice.quiet_mode_enabled ? "enabled" : "disabled"} on printer.`,
      });
    } catch (error) {
      setQuietFeedback({
        ok: false,
        text: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setQuietBusy(false);
    }
  }

  async function calibrateVirtualInk(station: string, payload: VirtualInkCalibratePayload) {
    const consumables = await printerApi.calibrateVirtualInk(station, payload);
    setDashboard((prev) => ({ ...prev, consumables }));
  }

  async function clearVirtualInk(station: string) {
    const consumables = await printerApi.clearVirtualInk(station);
    setDashboard((prev) => ({ ...prev, consumables }));
  }

  async function handleDismissAlert(kind: "category" | "alert", key: string) {
    const dismissed_alerts = await printerApi.dismissAlert(kind, key);
    setDashboard((prev) => ({ ...prev, dismissed_alerts }));
  }

  async function handleRestoreAlerts(kind?: "category" | "alert", key?: string) {
    const dismissed_alerts = await printerApi.restoreAlerts(kind, key);
    setDashboard((prev) => ({ ...prev, dismissed_alerts }));
  }

  function quickToggleQuiet() {
    const dev = dashboard.device;
    void saveQuietMode({
      enabled: !dev.quiet_mode_enabled,
      schedule_enabled: dev.quiet_schedule_enabled,
      start_time: dev.quiet_start_time || "22:00",
      stop_time: dev.quiet_stop_time || "08:00",
    });
  }

  const errors = fetchError ? [fetchError, ...dashboard.errors] : dashboard.errors;
  const snapshotCount = Object.keys(dashboard.raw_snapshots).length;
  const dismissedAlertKeys = new Set(dashboard.dismissed_alerts?.alerts ?? []);
  const visibleAlertCount = dashboard.status.alerts.filter(
    (alert) => !dismissedAlertKeys.has(buildAlertKey(alert))
  ).length;
  const isAdminLocked = adminAuth.lock_enabled && !adminAuth.authenticated;
  const isOnline = !fetchError && Boolean(dashboard.fetched_at);
  const isMultiPane = activeTabs.length > 1;
  const mainGridClass = resolveWorkspaceGrid(activeTabs.length);

  function renderTabContent(tab: WorkspaceTab) {
    if (isAdminLocked && ADMIN_TABS.has(tab)) {
      return (
        <AdminLockCard
          usernameHint={adminAuth.username_hint}
          sectionLabel={TAB_META[tab].label}
          onUnlock={handleAdminUnlock}
        />
      );
    }
    switch (tab) {
      case "overview":
        return (
          <OverviewPanel
            dashboard={dashboard}
            isOnline={isOnline}
            errors={errors}
            compact={isMultiPane}
            liveScannerState={liveStatus?.scanner_state}
            liveAdfState={liveStatus?.adf_state}
            canEditAdmin={!isAdminLocked}
            onCalibrateInk={calibrateVirtualInk}
            onClearVirtualInk={clearVirtualInk}
            onDismissAlert={handleDismissAlert}
            onRestoreAlerts={handleRestoreAlerts}
          />
        );
      case "system":
        return (
          <SystemDetailsPanel
            dashboard={dashboard}
            quietBusy={quietBusy}
            quietFeedback={quietFeedback}
            onSaveQuietMode={saveQuietMode}
          />
        );
      case "maintenance":
        return controlSnapshot ? (
          <MaintenancePanel api={controlApi} snapshot={controlSnapshot} onRefresh={syncAll} />
        ) : (
          <LoadingPane error={controlError} onRetry={syncAll} />
        );
      case "network":
        return controlSnapshot ? (
          <NetworkSecurityPanel
            api={controlApi}
            snapshot={controlSnapshot}
            adminAuth={adminAuth}
            docForgeStatus={docForgeStatus}
            onSaveDocForgeConfig={handleSaveDocForgeConfig}
            onToggleAdminLock={handleToggleAdminLock}
            onLockAdmin={handleLockAdmin}
            onRefresh={syncAll}
          />
        ) : (
          <LoadingPane error={controlError} onRetry={syncAll} />
        );
      case "logs":
        return controlSnapshot ? (
          <LogsJobsPanel api={controlApi} snapshot={controlSnapshot} onRefresh={syncAll} />
        ) : (
          <LoadingPane error={controlError} onRetry={syncAll} />
        );
      case "print":
        return (
          <PrintDialogCard
            api={printerApi}
            duplexInstalled={dashboard.device.duplex_installed}
            docForgeStatus={docForgeStatus}
          />
        );
      case "scan":
        return (
          <ScanStudioCard
            api={printerApi}
            capabilities={dashboard.capabilities}
            adfState={liveStatus?.adf_state || dashboard.scanner.adf_state}
            scannerLidOpen={liveStatus?.scanner_lid_open ?? false}
            recentJobs={dashboard.scanner.recent_jobs}
            docForgeStatus={docForgeStatus}
          />
        );
      case "connect":
        return (
          <ConnectDevicesCard
            api={printerApi}
            model={dashboard.device.model}
            defaultIppPort={dashboard.public_ipp_port ?? 631}
          />
        );
      case "inspector":
        return <RawInspectorCard api={printerApi} rawSnapshots={dashboard.raw_snapshots} />;
    }
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      {IS_DEMO_MODE && (
        <div className="shrink-0 border-b border-sky-500/30 bg-sky-950/80 backdrop-blur-md">
          <div className="mx-auto flex w-full max-w-[1720px] flex-wrap items-center justify-between gap-2 px-3 py-1.5 sm:px-6 text-[11px] text-sky-100">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1 rounded-md bg-sky-500/20 border border-sky-400/40 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-sky-200">
                <i className="fa-solid fa-flask text-[9px]" />
                Interactive Live Demo
              </span>
              <span className="text-sky-200/80 break-words">
                Simulated HP OfficeJet Pro 8020 + DocForge · Try Print, Duplex Scan, Page Organizer &amp; Virtual Ink
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setDemoAdfLoaded(demoControls.toggleAdfPaper())}
                className={`rounded-lg border px-2 py-0.5 font-mono text-[10px] transition ${
                  (liveStatus?.adf_state || "").toLowerCase().includes("loaded") || demoAdfLoaded
                    ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-200"
                    : "border-sky-400/35 bg-slate-950/60 text-sky-200 hover:border-sky-300"
                }`}
                title="Simulate placing or removing paper in the top ADF feeder (triggers Auto-Scan on Insert)"
              >
                ADF Paper:{" "}
                {(liveStatus?.adf_state || "").toLowerCase().includes("loaded") ? "Loaded" : "Empty"}
              </button>
              <button
                type="button"
                onClick={() => setDemoLidOpen(demoControls.toggleFlatbedLid())}
                className={`rounded-lg border px-2 py-0.5 font-mono text-[10px] transition ${
                  (liveStatus?.scanner_lid_open ?? demoLidOpen)
                    ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
                    : "border-sky-400/35 bg-slate-950/60 text-sky-200 hover:border-sky-300"
                }`}
                title="Simulate opening or closing the flatbed scanner lid (triggers Multi-Page Flatbed auto-scan)"
              >
                Scanner Lid: {(liveStatus?.scanner_lid_open ?? demoLidOpen) ? "Open" : "Closed"}
              </button>
              <a
                href="https://leolion3.github.io/hp_officejet_8020/"
                className="rounded-lg border border-sky-400/35 bg-slate-950/60 hover:border-sky-300 px-2 py-0.5 font-medium text-sky-200 transition"
              >
                Docs
              </a>
              <a
                href="https://github.com/leolion3/hp_officejet_8020"
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-lg border border-sky-400/35 bg-slate-950/60 hover:border-sky-300 px-2 py-0.5 font-medium text-sky-200 transition"
              >
                GitHub
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Pinned Top Chrome */}
      <div className="shrink-0 mx-auto w-full max-w-[1720px] px-3 pt-2.5 sm:px-6 sm:pt-4">
        <TopBar
          device={dashboard.device}
          printerUrl={dashboard.printer_url}
          fetchedAt={dashboard.fetched_at}
          isOnline={isOnline}
          loading={loading}
          pollSec={pollSec}
          activeTabs={activeTabs}
          multiTabMode={multiTabMode}
          alertCount={visibleAlertCount}
          snapshotCount={snapshotCount}
          adminAuth={adminAuth}
          onPollChange={setPollSec}
          onRefresh={syncAll}
          onSelectTab={handleSelectTab}
          onToggleMultiTab={handleToggleMultiTab}
          onLockAdmin={() => void handleLockAdmin()}
        />

        <LiveStatusBar
          live={liveStatus}
          connected={sseConnected}
          device={dashboard.device}
          quietBusy={quietBusy}
          adminLocked={isAdminLocked}
          onQuickToggleQuiet={quickToggleQuiet}
        />
      </div>

      {/* Scrollable Workspace Content */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
        <main className={`mx-auto w-full max-w-[1720px] px-3 py-3 sm:px-6 sm:py-4 ${mainGridClass}`}>
          {activeTabs.map((tab) => (
            <div key={tab} className="min-w-0">
              {isMultiPane && (
                <div className="mb-2 flex items-center justify-between px-1 text-xs text-slate-400">
                  <span className="inline-flex items-center gap-1.5 font-display font-semibold text-slate-300">
                    <i className={`fa-solid ${TAB_META[tab].icon} text-sky-400 text-[11px]`} />
                    {TAB_META[tab].label}
                  </span>
                  <button
                    type="button"
                    onClick={() => closePane(tab)}
                    className="rounded-md px-1.5 py-0.5 text-slate-500 hover:bg-slate-800 hover:text-slate-200"
                    title="Close pane"
                  >
                    <i className="fa-solid fa-xmark" />
                  </button>
                </div>
              )}
              {renderTabContent(tab)}
            </div>
          ))}
        </main>
      </div>

      {/* Sticky Footer */}
      <footer className="shrink-0 border-t border-slate-800/80 bg-[#07090f]/90 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-[1720px] flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-6 text-[11px] text-slate-500">
          <span className="font-mono break-words">
            {dashboard.device.model} · Local Control &amp; IPP/eSCL Proxy
          </span>
          <a
            href="https://isratech.software"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 font-medium text-slate-400 hover:text-sky-400 transition shrink-0"
          >
            <span>Built by</span>
            <span className="font-display font-semibold text-sky-400 hover:text-sky-300">
              IsraTech
            </span>
            <i className="fa-solid fa-arrow-up-right-from-square text-[9px] opacity-75" />
          </a>
        </div>
      </footer>
    </div>
  );
}

function toggleMultiTab(current: WorkspaceTab[], target: WorkspaceTab): WorkspaceTab[] {
  if (current.includes(target)) {
    return current.length > 1 ? current.filter((t) => t !== target) : current;
  }
  const next = [...current, target];
  return next.length > MAX_SPLIT_TABS ? next.slice(next.length - MAX_SPLIT_TABS) : next;
}

function addDefaultCompanionTab(primary: WorkspaceTab): WorkspaceTab[] {
  if (primary === "print") return ["print", "scan"];
  if (primary === "scan") return ["print", "scan"];
  return [primary, "print"];
}

function resolveWorkspaceGrid(count: number): string {
  if (count >= 3) return "grid grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3 gap-5 items-start";
  if (count === 2) return "grid grid-cols-1 xl:grid-cols-2 gap-5 items-start";
  return "grid grid-cols-1";
}

function LoadingPane({ error, onRetry }: { error?: string; onRetry?: () => void }) {
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 sm:p-6 font-mono text-xs text-slate-400 flex flex-wrap items-center justify-between gap-3">
      <span className="break-words min-w-0">
        {error ? `Control plane sync failed: ${error}` : "Syncing printer control plane..."}
      </span>
      {error && onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-xl bg-sky-500 hover:bg-sky-400 px-3 py-1.5 font-sans text-xs font-semibold text-slate-950 transition shrink-0"
        >
          Retry
        </button>
      )}
    </div>
  );
}
