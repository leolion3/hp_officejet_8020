"use client";

import { useCallback, useEffect, useState } from "react";
import { ConnectDevicesCard } from "@/components/ConnectDevicesCard";
import { OverviewPanel } from "@/components/OverviewPanel";
import { PrintDialogCard } from "@/components/PrintDialogCard";
import { RawInspectorCard } from "@/components/RawInspectorCard";
import { ScanStudioCard } from "@/components/ScanStudioCard";
import { TopBar, type WorkspaceTab } from "@/components/TopBar";
import { printerApi } from "@/lib/printerApi";
import type { DashboardData } from "@/types/printer";

const INITIAL_DASHBOARD: DashboardData = {
  printer_url: "Connecting...",
  fetched_at: "",
  device: {
    model: "HP OfficeJet Pro",
    sku: "",
    firmware: "Unknown",
    firmware_date: "",
    serial_number: "",
    product_number: "",
    hostname: "",
    uuid: "",
    region: "",
    duplex_installed: true,
    quiet_mode_enabled: false,
    quiet_schedule: "",
    memory_available_kb: null,
    memory_total_kb: null,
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
  raw_snapshots: {},
  errors: [],
};

export default function HomePage() {
  const [dashboard, setDashboard] = useState<DashboardData>(INITIAL_DASHBOARD);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState("");
  const [pollSec, setPollSec] = useState(30);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("overview");

  const syncAll = useCallback(async () => {
    setLoading(true);
    setFetchError("");
    try {
      setDashboard(await printerApi.getDashboard());
    } catch (error) {
      setFetchError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void syncAll();
  }, [syncAll]);

  useEffect(() => {
    if (pollSec <= 0) return;
    const timer = setInterval(() => void syncAll(), pollSec * 1000);
    return () => clearInterval(timer);
  }, [pollSec, syncAll]);

  const errors = fetchError ? [fetchError, ...dashboard.errors] : dashboard.errors;
  const snapshotCount = Object.keys(dashboard.raw_snapshots).length;

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <TopBar
        device={dashboard.device}
        printerUrl={dashboard.printer_url}
        fetchedAt={dashboard.fetched_at}
        isOnline={!fetchError && snapshotCount > 0}
        loading={loading}
        pollSec={pollSec}
        activeTab={activeTab}
        alertCount={dashboard.status.alerts.length}
        snapshotCount={snapshotCount}
        onPollChange={setPollSec}
        onRefresh={syncAll}
        onTabChange={setActiveTab}
      />

      <main>
        {activeTab === "overview" && (
          <OverviewPanel
            dashboard={dashboard}
            isOnline={!fetchError && snapshotCount > 0}
            errors={errors}
          />
        )}

        {activeTab === "print" && (
          <PrintDialogCard api={printerApi} duplexInstalled={dashboard.device.duplex_installed} />
        )}

        {activeTab === "scan" && (
          <ScanStudioCard
            api={printerApi}
            capabilities={dashboard.capabilities}
            adfState={dashboard.scanner.adf_state}
            recentJobs={dashboard.scanner.recent_jobs}
          />
        )}

        {activeTab === "connect" && <ConnectDevicesCard model={dashboard.device.model} />}

        {activeTab === "inspector" && (
          <RawInspectorCard api={printerApi} rawSnapshots={dashboard.raw_snapshots} />
        )}
      </main>
    </div>
  );
}
