"use client";

import type { ControlApiClient } from "@/lib/controlApi";
import {
  buildDemoPdfBlob,
  reorganizeDemoPdfBlob,
  type DemoPdfPageSpec,
} from "@/lib/demoPdf";
import type { PrinterApiClient } from "@/lib/printerApi";
import type {
  ActionResult,
  CdmTelemetryData,
  ControlSnapshot,
  CopyDefaults,
  DevicePolicy,
  FirmwareControlInfo,
  NetAppsConfig,
  PrintDefaults,
} from "@/types/control";
import type {
  AdminAuthStatus,
  ConsumableItem,
  DashboardData,
  DeviceInfo,
  DismissedAlertsState,
  DocForgeConfigPayload,
  DocForgeStatus,
  DocForgeUploadPayload,
  DocForgeUploadResult,
  DocForgeWorkspace,
  DuplexCompleteOptions,
  DuplexSessionInfo,
  FlatbedSessionInfo,
  LiveStatusData,
  OsDiagnosticsData,
  PdfPageOperation,
  PrintJobOptions,
  PrintJobResult,
  QuietModePayload,
  RawEndpointResult,
  ScanFileResult,
  ScanJobOptions,
  VirtualInkCalibratePayload,
} from "@/types/printer";

export const IS_DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

const DEMO_DISMISSED_KEY = "hp_webui_demo_dismissed_alerts_v1";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadDemoDismissed(): DismissedAlertsState {
  if (typeof window === "undefined") return { categories: [], alerts: [] };
  try {
    const raw = window.localStorage.getItem(DEMO_DISMISSED_KEY);
    if (!raw) return { categories: [], alerts: [] };
    const parsed = JSON.parse(raw) as Partial<DismissedAlertsState>;
    return {
      categories: Array.isArray(parsed.categories) ? parsed.categories.map(String) : [],
      alerts: Array.isArray(parsed.alerts) ? parsed.alerts.map(String) : [],
    };
  } catch {
    return { categories: [], alerts: [] };
  }
}

function saveDemoDismissed(state: DismissedAlertsState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DEMO_DISMISSED_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

interface DemoDocEntry {
  id: string;
  title: string;
  doc_type: string;
  tags: string[];
  folder_id: string | null;
  project_id: string | null;
  category_id: string | null;
  favorite: boolean;
  pinned: boolean;
  updated_at: string;
  blob?: Blob;
  pages?: DemoPdfPageSpec[];
}

class DemoPrinterState {
  private liveListeners = new Set<(status: LiveStatusData) => void>();
  private adfLoaded = false;
  private lidOpen = false;
  private printerState = "Idle";
  private scannerState = "Idle";
  private activePrintJobs: LiveStatusData["active_print_jobs"] = [];
  private activeScanJobs: LiveStatusData["active_scan_jobs"] = [];
  private nextJobId = 142;

  adminLockEnabled = false;
  adminAuthenticated = true;
  dismissedAlerts: DismissedAlertsState = loadDemoDismissed();

  duplexSession: {
    info: DuplexSessionInfo;
    oddPages: DemoPdfPageSpec[];
  } | null = null;

  flatbedSession: {
    info: FlatbedSessionInfo;
    pages: DemoPdfPageSpec[];
  } | null = null;

  docForgeStatus: DocForgeStatus = {
    configured: true,
    reachable: true,
    url: "https://docforge.demo.local",
    edition: "demo",
    demo_mode: true,
    scan_import_supported: true,
    direct_pdf_supported: true,
    has_api_key: true,
    has_password: false,
    error: "",
  };

  docForgeProjects = [
    { id: "proj-ops", name: "IsraTech Operations", color: "#38bdf8", status: "active" },
    { id: "proj-finance", name: "Q4 Bookkeeping", color: "#34d399", status: "active" },
    { id: "proj-hr", name: "HR & Contracts", color: "#a78bfa", status: "active" },
  ];

  docForgeFolders = [
    { id: "fld-invoices", name: "Invoices & Receipts", parent_id: null, project_id: "proj-finance" },
    { id: "fld-letters", name: "Official Letters", parent_id: null, project_id: "proj-ops" },
    { id: "fld-scans", name: "Incoming Scans", parent_id: null, project_id: null },
  ];

  docForgeTags = [
    { id: "tag-scanned", name: "scanned", color: "#38bdf8" },
    { id: "tag-invoice", name: "invoice", color: "#34d399" },
    { id: "tag-signed", name: "signed", color: "#f59e0b" },
    { id: "tag-urgent", name: "urgent", color: "#fb7185" },
  ];

  docForgeCategories = [
    { id: "cat-fin", name: "Finance", color: "#34d399" },
    { id: "cat-legal", name: "Legal", color: "#a78bfa" },
    { id: "cat-archive", name: "Scanned Archive", color: "#38bdf8" },
  ];

  docForgeDocs: DemoDocEntry[] = [
    {
      id: "doc-inv-2026-041",
      title: "Commercial Invoice #2026-041",
      doc_type: "form",
      tags: ["invoice", "Q4"],
      folder_id: "fld-invoices",
      project_id: "proj-finance",
      category_id: "cat-fin",
      favorite: true,
      pinned: true,
      updated_at: "2026-12-07T18:30:00Z",
      pages: [
        {
          heading: "COMMERCIAL INVOICE #2026-041",
          subtitle: "DocForge Studio · Example Corp",
          badge: "DIN A4 · FIN",
          accentRgb: [0.06, 0.45, 0.72],
          lines: [
            "## Bill To: Acme Example Corp · Sample City",
            "Invoice Date: 2026-01-15   |   Due Date: 2026-01-29   |   Ref: PO-0001",
            "---",
            "## Line Items",
            "01 | Self-Hosted Document Automation Suite (Annual) | EUR 2,400.00",
            "02 | Custom Paged CSS Corporate Branding Pack       | EUR   650.00",
            "03 | On-Premise Docker & LAN Proxy Onboarding       | EUR   450.00",
            "---",
            "Subtotal (Net): EUR 3,500.00",
            "VAT (19%):      EUR   665.00",
            "## Total Due:   EUR 4,165.00",
            "",
            "Bank Transfer: XX00 0000 0000 0000 0000 00 · BIC: EXAMPLEXXXX",
          ],
        },
        {
          heading: "INVOICE #2026-041 — TERMS & NOTES",
          subtitle: "Page 2 · Payment & Support SLA",
          badge: "PAGE 2 / 2",
          accentRgb: [0.06, 0.45, 0.72],
          lines: [
            "## Delivery & Acceptance",
            "All software components run 100% on-premise with zero external cloud dependencies.",
            "",
            "## Support Window",
            "Priority engineering support included Monday–Friday, 09:00–18:00 CET.",
            "---",
            "Try Monochrome preview or Page Range '1' in the Print Dialog to inspect live!",
          ],
        },
      ],
    },
    {
      id: "doc-letter-lease",
      title: "DIN 5008 Business Letter — Office Lease",
      doc_type: "letter",
      tags: ["signed"],
      folder_id: "fld-letters",
      project_id: "proj-ops",
      category_id: "cat-legal",
      favorite: false,
      pinned: false,
      updated_at: "2026-12-06T14:12:00Z",
      pages: [
        {
          heading: "OFFICIAL DIN 5008 LETTER",
          subtitle: "Example Studio · Subject: Office Lease Extension",
          badge: "DIN 5008",
          accentRgb: [0.24, 0.35, 0.65],
          lines: [
            "Recipient: Example Property Management, 00000 Sample City",
            "Date: January 15, 2026",
            "---",
            "## Dear Example Recipient,",
            "We hereby confirm our intent to exercise the 24-month extension option",
            "for Studio Suite 4B under the existing terms of Section 3 of our lease.",
            "",
            "Please return a countersigned copy via postal mail or scan it directly",
            "into our DocForge Incoming Scans folder.",
            "",
            "Best regards,",
            "Jane Doe · Example Studio",
          ],
        },
      ],
    },
    {
      id: "doc-contract-nda",
      title: "Mutual NDA & Engineering Spec (§)",
      doc_type: "standard",
      tags: ["urgent"],
      folder_id: null,
      project_id: "proj-hr",
      category_id: "cat-legal",
      favorite: true,
      pinned: false,
      updated_at: "2026-12-05T11:00:00Z",
      pages: [
        {
          heading: "MUTUAL NON-DISCLOSURE AGREEMENT",
          subtitle: "DocForge Legal Template · Sections 1–3",
          badge: "LEGAL · 3P",
          accentRgb: [0.42, 0.24, 0.65],
          lines: [
            "## § 1 Confidential Information",
            "Includes source code, printer telemetry specifications, and customer data.",
            "## § 2 Permitted Local Processing",
            "All printing and scanning occurs strictly within the private LAN.",
          ],
        },
        {
          heading: "MUTUAL NDA — OBLIGATIONS",
          subtitle: "Sections 4–6",
          badge: "PAGE 2 / 3",
          accentRgb: [0.42, 0.24, 0.65],
          lines: [
            "## § 4 Term & Termination",
            "This agreement remains effective for 36 months from execution.",
          ],
        },
        {
          heading: "MUTUAL NDA — SIGNATURES",
          subtitle: "Execution Page",
          badge: "PAGE 3 / 3",
          accentRgb: [0.42, 0.24, 0.65],
          lines: [
            "## Signatures",
            "Party A: ______________________    Date: ____________",
            "Party B: ______________________    Date: ____________",
          ],
        },
      ],
    },
  ];

  dashboard: DashboardData = {
    printer_url: "https://192.0.2.50:443 (Simulated)",
    fetched_at: new Date().toISOString(),
    device: {
      model: "HP OfficeJet Pro 8020 series",
      sku: "DEMO-8020",
      firmware: "DEMO.FW.0001.00",
      firmware_date: "2025-01-01",
      firmware_download_id: "DEMO.FW.0001.00",
      ledm_revision: "1.0",
      ledm_date: "2025-01-01",
      serial_number: "SN0000DEMO01",
      product_number: "DEMO-0001",
      service_id: "00000",
      derivative_number: "0",
      derivative_status: "Active",
      woobe_series_id: "8020",
      manufacturer_date: "2025-01-01",
      hostname: "DEMO-PRINTER-01",
      uuid: "00000000-0000-4000-8000-000000000001",
      region: "EMEA",
      region_id: "1",
      region_attempts_remaining: 3,
      language: "en",
      available_languages_count: 28,
      password_set: true,
      oobe_phase: "completed",
      device_timestamp: new Date().toISOString(),
      duplex_installed: true,
      duplex_binding: "longEdge",
      fax_installed: true,
      display_type: "colorTouchscreen",
      display_contrast: 50,
      control_panel_access: "unlocked",
      power_save: "enabled",
      power_save_timeout: "15m",
      auto_off_time: "8h",
      deep_sleep_mode: "enabled",
      quiet_mode_enabled: false,
      quiet_schedule_enabled: true,
      quiet_schedule_active: false,
      quiet_start_time: "22:00",
      quiet_stop_time: "07:00",
      quiet_schedule: "22:00–07:00",
      memory_available_kb: 118400,
      memory_total_kb: 262144,
      ram_capacity_kb: 262144,
      rom_capacity_kb: 131072,
    },
    supply_system: {
      alignment_mode: "automatic",
      chip_info_mode: "enabled",
      slot_direction: "leftToRight",
      ik_code: "912",
      single_cartridge_mode: "disabled",
      store_usage_data: "enabled",
      anti_theft_mode: "disabled",
      subscription_level: 0,
      supported_models: { K: ["HP 912", "HP 912XL"], CMY: ["HP 912", "HP 912XL"] },
    },
    status: {
      categories: ["ready", "nonHPChipDetected"],
      alerts: [
        {
          alert_id: "nonHPChipDetected",
          severity: "Warning",
          color: "Magenta",
          slot: "3",
          error_code: "65541",
        },
      ],
    },
    consumables: [
      {
        label: "K",
        level: 54,
        raw_level: 54,
        state: "ok",
        measured_state: "ok",
        station: "1",
        product_number: "DEMO-912XL-K",
        serial_number: "SN-DEMO-K01",
        unique_id: "uid-k",
        family_name: "HP 912XL",
        sub_brand: "Genuine HP",
        manufacturer: "HP",
        manufacture_date: "2025-03-11",
        region_id: "1",
        level_style: "percentage",
        capacity_ml: 21.4,
        install_date: "2026-06-02",
        last_used_date: "2026-12-07",
        hp_drops: 92400000,
        service_drops: 4100000,
        cumulative_count: 1420,
        cumulative_used_ml: 9.8,
        status_bits: "0x00",
        post_ink_alerts: 0,
        prime_events: 4,
        prime_l0: 2,
        prime_l1: 2,
        prime_l2: 0,
        raw_data_hex: "",
        is_refilled: false,
        is_printhead: false,
        virtual_gauge: null,
      },
      {
        label: "C",
        level: 74,
        raw_level: 74,
        state: "ok",
        measured_state: "ok",
        station: "2",
        product_number: "DEMO-912XL-C",
        serial_number: "SN-DEMO-C01",
        unique_id: "uid-c",
        family_name: "HP 912XL",
        sub_brand: "Genuine HP",
        manufacturer: "HP",
        manufacture_date: "2025-04-04",
        region_id: "1",
        level_style: "percentage",
        capacity_ml: 10.4,
        install_date: "2026-08-19",
        last_used_date: "2026-12-07",
        hp_drops: 28100000,
        service_drops: 1900000,
        cumulative_count: 640,
        cumulative_used_ml: 2.7,
        status_bits: "0x00",
        post_ink_alerts: 0,
        prime_events: 2,
        prime_l0: 1,
        prime_l1: 1,
        prime_l2: 0,
        raw_data_hex: "",
        is_refilled: false,
        is_printhead: false,
        virtual_gauge: null,
      },
      {
        label: "M",
        level: null,
        raw_level: null,
        state: "nonHP",
        measured_state: "unknown",
        station: "3",
        product_number: "GENERIC-912XL-M",
        serial_number: "OEM-M-REFILL",
        unique_id: "uid-m",
        family_name: "Generic 912XL",
        sub_brand: "Refilled / OEM",
        manufacturer: "Third-Party",
        manufacture_date: "2026-01-15",
        region_id: "1",
        level_style: "unknown",
        capacity_ml: 10.4,
        install_date: "2026-10-01",
        last_used_date: "2026-12-07",
        hp_drops: 34200000,
        service_drops: 2100000,
        cumulative_count: 510,
        cumulative_used_ml: 3.3,
        status_bits: "0x08",
        post_ink_alerts: 1,
        prime_events: 2,
        prime_l0: 1,
        prime_l1: 1,
        prime_l2: 0,
        raw_data_hex: "",
        is_refilled: true,
        is_printhead: false,
        virtual_gauge: {
          estimated_pct: 68,
          remaining_ml: 7.1,
          used_ml: 3.3,
          capacity_ml: 10.4,
          starting_pct: 100,
          drops_used: 33000000,
          nl_per_drop: 0.1,
          calibrated_at: "2026-10-01T09:00:00Z",
        },
      },
      {
        label: "Y",
        level: 82,
        raw_level: 82,
        state: "ok",
        measured_state: "ok",
        station: "4",
        product_number: "DEMO-912XL-Y",
        serial_number: "SN-DEMO-Y01",
        unique_id: "uid-y",
        family_name: "HP 912XL",
        sub_brand: "Genuine HP",
        manufacturer: "HP",
        manufacture_date: "2025-05-01",
        region_id: "1",
        level_style: "percentage",
        capacity_ml: 10.4,
        install_date: "2026-09-12",
        last_used_date: "2026-12-07",
        hp_drops: 19400000,
        service_drops: 1100000,
        cumulative_count: 420,
        cumulative_used_ml: 1.9,
        status_bits: "0x00",
        post_ink_alerts: 0,
        prime_events: 1,
        prime_l0: 1,
        prime_l1: 0,
        prime_l2: 0,
        raw_data_hex: "",
        is_refilled: false,
        is_printhead: false,
        virtual_gauge: null,
      },
      {
        label: "CMYK",
        level: 100,
        raw_level: 100,
        state: "ok",
        measured_state: "ok",
        station: "0",
        product_number: "PRINTHEAD-8020",
        serial_number: "PH-DEMO-001",
        unique_id: "uid-ph",
        family_name: "Integrated",
        sub_brand: "HP",
        manufacturer: "HP",
        manufacture_date: "2021-08-10",
        region_id: "1",
        level_style: "ok",
        capacity_ml: null,
        install_date: "2021-09-01",
        last_used_date: "2026-12-07",
        hp_drops: null,
        service_drops: null,
        cumulative_count: null,
        cumulative_used_ml: null,
        status_bits: "0x00",
        post_ink_alerts: 0,
        prime_events: null,
        prime_l0: null,
        prime_l1: null,
        prime_l2: null,
        raw_data_hex: "",
        is_refilled: false,
        is_printhead: true,
        virtual_gauge: null,
      },
    ],
    usage: {
      total_impressions: 4218,
      monochrome_impressions: 2894,
      color_impressions: 1324,
      simplex_sheets: 1960,
      duplex_sheets: 1129,
      scans: 874,
      adf_scans: 612,
      flatbed_scans: 262,
      jams: 3,
      mispicks: 5,
      total_ink_used_ml: 184.6,
      quiet_mode_impressions: 412,
    },
    scanner: {
      scanner_state: "Idle",
      state_reasons: [],
      adf_state: "ScannerAdfEmpty",
      recent_jobs: [
        {
          job_uuid: "demo-scan-991a2b",
          job_uri: "/eSCL/ScanJobs/demo-scan-991a2b",
          state: "Completed",
          reason: "JobCompletedSuccessfully",
          images_completed: 4,
          age_seconds: 180,
        },
      ],
    },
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
    dismissed_alerts: this.dismissedAlerts,
    public_ipp_port: 631,
    raw_snapshots: {
      "/DevMgmt/ProductStatusDyn.xml":
        "<ProductStatusDyn><StatusCategory>ready</StatusCategory><StatusCategory>nonHPChipDetected</StatusCategory></ProductStatusDyn>",
      "/DevMgmt/ProductConfigDyn.xml":
        "<ProductConfigDyn><MakeAndModel>HP OfficeJet Pro 8020 series</MakeAndModel><SKU>DEMO-8020</SKU></ProductConfigDyn>",
      "/eSCL/ScannerCapabilities":
        "<ScannerCapabilities><Version>2.63</Version><AdfCapacity>35</AdfCapacity></ScannerCapabilities>",
    },
    errors: [],
  };

  controlSnapshot: ControlSnapshot = {
    calibration_state: "Idle",
    internal_print_jobs: [
      "cleaningPage",
      "cleaningPageLevel2",
      "pqDiagnosticsPage",
      "configurationPage",
      "networkSummary",
      "eventLogReport",
    ],
    tray: {
      name: "Tray1",
      tray_state: "Ready",
      media_state: "Loaded",
      tray_lock: "off",
      media_size: "iso_a4_210x297mm",
      media_type: "stationery",
      plex: "duplex",
      supported_sizes: ["iso_a4_210x297mm", "na_letter_8.5x11in", "iso_a5_148x210mm", "om_small-photo_100x150mm"],
      supported_types: ["stationery", "photographic-glossy", "photographic-matte", "cardstock", "envelope"],
    },
    print_defaults: {
      copies: 1,
      quality: "normal",
      orientation: "portrait",
      courier: "regular",
      borderless: false,
      resolution: "600dpi",
      ink_sliders: "0,0,0",
    },
    copy_defaults: {
      copy_enabled: true,
      color_copy_enabled: true,
      copies: 1,
      lighter_darker: 0,
      optimize: "textAndPhoto",
      reduce_enlarge: "100%",
      reduce_enlarge_custom: 100,
      collation: true,
      quality: "normal",
      margin_off: false,
      sides: "one-sided",
      output_type: "color",
      input_source: "auto",
      duplex_binding: "longEdge",
    },
    device_policy: {
      power_save: "enabled",
      power_save_timeout: "15m",
      auto_off_time: "8h",
      deep_sleep_mode: "enabled",
      key_press_volume: "soft",
      control_panel_access: "unlocked",
      control_panel_contrast: 50,
      default_duplex: true,
      duplex_binding: "longEdge",
      cartridge_chip_info: "enabled",
      store_usage_data: "enabled",
      anti_theft_mode: "disabled",
    },
    adapters: [
      {
        name: "Wifi0",
        port_type: "802.11n",
        power: "on",
        admin_disabled: false,
        connected: true,
        mac: "02:00:00:00:00:01",
        ipv4: "192.0.2.50",
        subnet_mask: "255.255.255.0",
        gateway: "192.0.2.1",
        dns: "192.0.2.1",
        ipv6: "fe80::200:ff:fe00:1",
        ssid: "Example-LAN",
        rx_packets: 120400,
        tx_packets: 84200,
        rx_errors: 0,
        wps_pin: "00000000",
      },
      {
        name: "Eth0",
        port_type: "100BaseTX",
        power: "off",
        admin_disabled: false,
        connected: false,
        mac: "02:00:00:00:00:02",
        ipv4: "",
        subnet_mask: "",
        gateway: "",
        dns: "",
        ipv6: "",
        ssid: "",
        rx_packets: 0,
        tx_packets: 0,
        rx_errors: 0,
        wps_pin: "",
      },
    ],
    net_apps: {
      hostname: "DEMO-PRINTER-01",
      domain_name: "local",
      mdns: true,
      service_name: "Demo OfficeJet Pro",
      bon_domain: "local.",
      snmp: false,
      snmp_access: "readOnly",
      ws_discovery: true,
      ws_print: true,
      ws_scan: true,
      dhcpv6: false,
      llmnr: true,
      https_redirect: false,
      port9100: true,
      ipp: true,
      web_scan: true,
      direct_print: false,
      escl_enabled: true,
    },
    security: {
      encryption_strength: "AES-256-GCM",
      secure_boot: "verified",
      whitelisting: "active",
      csrf_defense: "enabled",
      protocols: ["TLS 1.2", "TLS 1.3"],
      ciphers: ["TLS_AES_256_GCM_SHA384", "TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384"],
    },
    firmware: {
      web_auto_check: false,
      web_auto_update: false,
      web_lock_option: true,
      web_lock_state: true,
      job_lock_option: true,
      job_lock_state: false,
      web_status: "Update checks blocked (Local LAN only)",
      firmware_mode: "locked",
    },
    event_logs: [
      {
        sequence: 104,
        code: "65541",
        severity: "Warning",
        occurrences: 1,
        impressions: 4180,
        timestamp: "2026-10-01T09:00:00Z",
        firmware: "DEMO.FW.0001.00",
      },
      {
        sequence: 103,
        code: "41002",
        severity: "Info",
        occurrences: 2,
        impressions: 4012,
        timestamp: "2026-09-12T15:20:00Z",
        firmware: "DEMO.FW.0001.00",
      },
    ],
    jobs: [
      {
        job_id: "141",
        job_url: "/Jobs/JobList/141",
        category: "Print",
        state: "Completed",
        source: "IPP",
        update_stamp: "2026-12-07T18:10:00Z",
      },
      {
        job_id: "140",
        job_url: "/Jobs/JobList/140",
        category: "Scan",
        state: "Completed",
        source: "eSCL",
        update_stamp: "2026-12-07T17:45:00Z",
      },
    ],
    walkup_destinations: [
      { uuid: "wu-mac", name: "MacBook Pro", hostname: "macbook.local", shortcut: "SavePDF" },
    ],
    walkup_shortcuts: ["SavePDF", "SaveJPEG", "EmailPDF"],
    oobe_stages: [
      { name: "HardwareSetup", state: "Completed", order: 1 },
      { name: "CartridgeAlignment", state: "Completed", order: 2 },
      { name: "NetworkReady", state: "Completed", order: 3 },
    ],
    telemetry_categories: ["supply", "wifiNetwork", "fwUpdate", "jobError", "printHead", "systemError"],
    errors: [],
  };

  getLiveSnapshot(): LiveStatusData {
    return {
      timestamp: new Date().toISOString(),
      printer_state: this.printerState,
      printer_reasons: [],
      accepting_jobs: true,
      queued_job_count: this.activePrintJobs.length,
      active_print_jobs: [...this.activePrintJobs],
      status_categories: this.dashboard.status.categories,
      scanner_state: this.scannerState,
      scanner_reasons: this.lidOpen ? ["CoverOpen"] : [],
      scanner_lid_open: this.lidOpen,
      adf_state: this.adfLoaded ? "ScannerAdfLoaded" : "ScannerAdfEmpty",
      active_scan_jobs: [...this.activeScanJobs],
    };
  }

  subscribe(fn: (status: LiveStatusData) => void): () => void {
    this.liveListeners.add(fn);
    fn(this.getLiveSnapshot());
    return () => {
      this.liveListeners.delete(fn);
    };
  }

  emitLive(): void {
    const snap = this.getLiveSnapshot();
    this.dashboard.scanner.adf_state = snap.adf_state;
    this.dashboard.scanner.scanner_state = snap.scanner_state;
    for (const listener of this.liveListeners) {
      listener(snap);
    }
  }

  getAdfLoaded(): boolean {
    return this.adfLoaded;
  }

  setAdfLoaded(loaded: boolean): void {
    this.adfLoaded = loaded;
    this.emitLive();
  }

  getLidOpen(): boolean {
    return this.lidOpen;
  }

  setLidOpen(open: boolean): void {
    this.lidOpen = open;
    this.emitLive();
  }

  simulatePrint(name: string): number {
    const jobId = this.nextJobId++;
    this.printerState = "Printing";
    this.activePrintJobs = [{ job_id: jobId, name, state: "Printing", user: "demo", impressions_completed: 0 }];
    this.emitLive();
    setTimeout(() => {
      this.printerState = "Idle";
      this.activePrintJobs = [];
      this.dashboard.usage.total_impressions = (this.dashboard.usage.total_impressions ?? 0) + 1;
      this.controlSnapshot.jobs.unshift({
        job_id: String(jobId),
        job_url: `/Jobs/JobList/${jobId}`,
        category: "Print",
        state: "Completed",
        source: "IPP Demo",
        update_stamp: new Date().toISOString(),
      });
      this.emitLive();
    }, 2600);
    return jobId;
  }

  async simulateScanActivity<T>(label: string, fn: () => T): Promise<T> {
    this.scannerState = "Processing";
    this.activeScanJobs = [{ job_uuid: `demo-${Date.now()}`, job_uri: "", state: "Processing", reason: label, images_completed: 1, age_seconds: 0 }];
    this.emitLive();
    await delay(550);
    const out = fn();
    this.scannerState = "Idle";
    this.activeScanJobs = [];
    this.dashboard.usage.scans = (this.dashboard.usage.scans ?? 0) + 1;
    this.emitLive();
    return out;
  }
}

const state = new DemoPrinterState();

export const demoControls = {
  toggleAdfPaper(): boolean {
    const next = !state.getAdfLoaded();
    state.setAdfLoaded(next);
    return next;
  },
  toggleFlatbedLid(): boolean {
    const next = !state.getLidOpen();
    state.setLidOpen(next);
    return next;
  },
  isAdfLoaded(): boolean {
    return state.getAdfLoaded();
  },
  isLidOpen(): boolean {
    return state.getLidOpen();
  },
};

class DemoPrinterApiClient implements PrinterApiClient {
  async getDashboard(): Promise<DashboardData> {
    await delay(120);
    const locked = state.adminLockEnabled && !state.adminAuthenticated;
    return {
      ...state.dashboard,
      fetched_at: new Date().toISOString(),
      dismissed_alerts: {
        categories: [...state.dismissedAlerts.categories],
        alerts: [...state.dismissedAlerts.alerts],
      },
      raw_snapshots: locked ? {} : state.dashboard.raw_snapshots,
    };
  }

  async updateQuietMode(payload: QuietModePayload): Promise<DeviceInfo> {
    await delay(180);
    state.dashboard.device = {
      ...state.dashboard.device,
      quiet_mode_enabled: payload.enabled,
      quiet_schedule_enabled: payload.schedule_enabled,
      quiet_start_time: payload.start_time,
      quiet_stop_time: payload.stop_time,
      quiet_schedule: payload.schedule_enabled ? `${payload.start_time}–${payload.stop_time}` : "",
    };
    return state.dashboard.device;
  }

  subscribeLiveStatus(
    onData: (status: LiveStatusData) => void,
    onStateChange: (connected: boolean) => void
  ): () => void {
    onStateChange(true);
    const unsub = state.subscribe(onData);
    const timer = setInterval(() => onData(state.getLiveSnapshot()), 4000);
    return () => {
      clearInterval(timer);
      unsub();
    };
  }

  async runScan(
    options: ScanJobOptions,
    onFile?: (file: ScanFileResult) => void
  ): Promise<ScanFileResult[]> {
    return state.simulateScanActivity("Single Scan", () => {
      const pageCount = options.source === "Feeder" ? 3 : 1;
      const stem = (options.filename || "demo-scan").trim().replace(/\.pdf$/i, "") || "demo-scan";
      if (options.source === "Feeder" && !options.multiPage) {
        const files: ScanFileResult[] = Array.from({ length: pageCount }, (_, i) => {
          const blob = buildDemoPdfBlob([
            {
              heading: `ADF Sheet ${i + 1} of ${pageCount}`,
              subtitle: `${options.dpi} PPI · ${options.colorMode} · Separate File Mode`,
              badge: `SHEET ${i + 1}`,
              accentRgb: [0.05, 0.52, 0.65],
              lines: [
                "## Walk-Up ADF Separate-Sheet Scan",
                `Captured from simulated HP OfficeJet Pro 8020 ADF (${options.intent}).`,
                "Each sheet is streamed independently via NDJSON on a live printer.",
              ],
            },
          ]);
          const f: ScanFileResult = {
            page: i + 1,
            blob,
            filename: `${stem}-0${i + 1}.pdf`,
            contentType: "application/pdf",
            totalPages: 1,
          };
          onFile?.(f);
          return f;
        });
        state.setAdfLoaded(false);
        return files;
      }

      const pages: DemoPdfPageSpec[] = Array.from({ length: pageCount }, (_, i) => ({
        heading:
          options.source === "Feeder"
            ? `ADF Scanned Page ${i + 1}`
            : "Flatbed Glass Scanned Document",
        subtitle: `${options.dpi} PPI · ${options.colorMode} · ${options.source}`,
        badge: `PAGE ${i + 1} / ${pageCount}`,
        accentRgb: [0.05, 0.52, 0.65],
        lines: [
          "## Interactive Scan Preview & Page Organizer",
          "Drag thumbnails, rotate sideways pages, delete blanks, or save directly to DocForge!",
          "---",
          `Source: ${options.source}  |  Resolution: ${options.dpi} PPI  |  Intent: ${options.intent}`,
          `Edge Detection: ${options.edgeDetection ? "Enabled" : "Disabled"}`,
        ],
      }));
      const blob = buildDemoPdfBlob(pages);
      if (options.source === "Feeder") state.setAdfLoaded(false);
      const res: ScanFileResult = {
        page: 1,
        blob,
        filename: `${stem}.pdf`,
        contentType: "application/pdf",
        totalPages: pageCount,
      };
      onFile?.(res);
      return [res];
    });
  }

  async getActiveDuplexSession(): Promise<DuplexSessionInfo | null> {
    return state.duplexSession?.info ?? null;
  }

  async startDuplexScan(options: ScanJobOptions): Promise<DuplexSessionInfo> {
    return state.simulateScanActivity("Duplex Pass 1", () => {
      const oddNums = [1, 3, 5];
      const oddPages: DemoPdfPageSpec[] = oddNums.map((n) => ({
        heading: `Double-Sided Document — Page ${n} (Front)`,
        subtitle: `Manual Duplex Pass 1 · ${options.dpi} PPI · ${options.colorMode}`,
        badge: `ODD PAGE ${n}`,
        accentRgb: [0.06, 0.48, 0.78],
        lines: [
          `## Front Side (Page ${n})`,
          "Scanned during Pass 1 and cached safely while waiting for Pass 2 back sides.",
          "---",
          "Reinsert the stack (or click 'Scan Back Sides' in Demo Mode) to interleave pages 2, 4, 6!",
        ],
      }));
      const info: DuplexSessionInfo = {
        session_id: `demo-duplex-${Date.now().toString(36)}`,
        odd_page_count: 3,
        odd_page_numbers: oddNums,
        even_page_count: 0,
        filename: options.filename || "duplex-contract",
        dpi: options.dpi,
        color_mode: options.colorMode,
        edge_detection: options.edgeDetection,
        created_at: new Date().toISOString(),
        expires_in_sec: 1800,
      };
      state.duplexSession = { info, oddPages };
      state.setAdfLoaded(false);
      return info;
    });
  }

  async completeDuplexScan(
    _sessionId: string,
    options: DuplexCompleteOptions
  ): Promise<ScanFileResult> {
    return state.simulateScanActivity("Duplex Pass 2", () => {
      const session = state.duplexSession;
      if (!session) throw new Error("No active duplex session.");
      const evenNums = [2, 4, 6];
      const evenPages: DemoPdfPageSpec[] = evenNums.map((n) => ({
        heading: `Double-Sided Document — Page ${n} (Back)`,
        subtitle: `Manual Duplex Pass 2 · ${options.reverseEven ? "Reverse-Interleaved" : "Forward-Interleaved"}`,
        badge: `EVEN PAGE ${n}`,
        accentRgb: [0.06, 0.56, 0.44],
        lines: [
          `## Back Side (Page ${n})`,
          "Automatically interleaved with Pass 1 front pages in exact reading order (1, 2, 3, 4, 5, 6).",
          `Rotate Backs 180°: ${options.rotateEven180 ? "Applied" : "Off"}`,
        ],
        rotation: options.rotateEven180 ? 180 : 0,
      }));
      const interleaved: DemoPdfPageSpec[] = [];
      for (let i = 0; i < session.oddPages.length; i += 1) {
        interleaved.push(session.oddPages[i]);
        if (evenPages[i]) interleaved.push(evenPages[i]);
      }
      const stem = (options.filename || session.info.filename || "duplex-scan").replace(/\.pdf$/i, "");
      const blob = buildDemoPdfBlob(interleaved);
      state.duplexSession = null;
      state.setAdfLoaded(false);
      return {
        page: 1,
        blob,
        filename: `${stem}.pdf`,
        contentType: "application/pdf",
        totalPages: interleaved.length,
      };
    });
  }

  async downloadDuplexOddOnly(_sessionId: string, filename?: string): Promise<ScanFileResult> {
    const session = state.duplexSession;
    if (!session) throw new Error("No active duplex session.");
    const stem = (filename || session.info.filename || "duplex-odd").replace(/\.pdf$/i, "");
    const blob = buildDemoPdfBlob(session.oddPages);
    state.duplexSession = null;
    return { page: 1, blob, filename: `${stem}.pdf`, contentType: "application/pdf", totalPages: session.oddPages.length };
  }

  async cancelDuplexScan(): Promise<void> {
    state.duplexSession = null;
  }

  async getActiveFlatbedSession(): Promise<FlatbedSessionInfo | null> {
    return state.flatbedSession?.info ?? null;
  }

  async startFlatbedSession(options: ScanJobOptions): Promise<FlatbedSessionInfo> {
    return state.simulateScanActivity("Flatbed Page 1", () => {
      const page1: DemoPdfPageSpec = {
        heading: "Multi-Page Flatbed — Page 1",
        subtitle: `${options.dpi} PPI · ${options.colorMode} · Platen Glass`,
        badge: "FLATBED P1",
        accentRgb: [0.38, 0.28, 0.72],
        lines: [
          "## Flatbed Multi-Page Session Started",
          "Use 'Toggle Flatbed Lid' in the Demo Banner (or click 'Scan Page 2') to add pages!",
        ],
      };
      const info: FlatbedSessionInfo = {
        session_id: `demo-fb-${Date.now().toString(36)}`,
        page_count: 1,
        doc_format: "application/pdf",
        dpi: options.dpi,
        color_mode: options.colorMode,
        edge_detection: options.edgeDetection,
        filename: options.filename || "flatbed-book",
        created_at: new Date().toISOString(),
        expires_in_sec: 1800,
      };
      state.flatbedSession = { info, pages: [page1] };
      return info;
    });
  }

  async addFlatbedPage(): Promise<FlatbedSessionInfo> {
    return state.simulateScanActivity("Flatbed Next Page", () => {
      const session = state.flatbedSession;
      if (!session) throw new Error("No active flatbed session.");
      const nextNum = session.pages.length + 1;
      session.pages.push({
        heading: `Multi-Page Flatbed — Page ${nextNum}`,
        subtitle: `${session.info.dpi} PPI · ${session.info.color_mode} · Platen Glass`,
        badge: `FLATBED P${nextNum}`,
        accentRgb: [0.38, 0.28, 0.72],
        lines: [
          `## Flatbed Page ${nextNum} Captured`,
          "Click 'Done · Review' whenever finished to open the PDF.js Page Organizer.",
        ],
      });
      session.info = { ...session.info, page_count: session.pages.length };
      return session.info;
    });
  }

  async removeLastFlatbedPage(): Promise<FlatbedSessionInfo | null> {
    const session = state.flatbedSession;
    if (!session) return null;
    session.pages.pop();
    if (session.pages.length === 0) {
      state.flatbedSession = null;
      return null;
    }
    session.info = { ...session.info, page_count: session.pages.length };
    return session.info;
  }

  async finishFlatbedSession(_sessionId: string, filename?: string): Promise<ScanFileResult> {
    const session = state.flatbedSession;
    if (!session) throw new Error("No active flatbed session.");
    const stem = (filename || session.info.filename || "flatbed-scan").replace(/\.pdf$/i, "");
    const blob = buildDemoPdfBlob(session.pages);
    const total = session.pages.length;
    state.flatbedSession = null;
    return { page: 1, blob, filename: `${stem}.pdf`, contentType: "application/pdf", totalPages: total };
  }

  async cancelFlatbedSession(): Promise<void> {
    state.flatbedSession = null;
  }

  async reorganizePdf(
    pdfBlob: Blob,
    operations: PdfPageOperation[],
    filename?: string
  ): Promise<ScanFileResult> {
    await delay(200);
    const outBlob = reorganizeDemoPdfBlob(pdfBlob, operations);
    const stem = (filename || "scan").replace(/\.pdf$/i, "") || "scan";
    return {
      page: 1,
      blob: outBlob,
      filename: `${stem}.pdf`,
      contentType: "application/pdf",
      totalPages: operations.length,
    };
  }

  async submitPrint(file: File, options: PrintJobOptions): Promise<PrintJobResult> {
    await delay(350);
    state.simulatePrint(`${file.name} (${options.copies}x ${options.colorMode})`);
    return {
      accepted: true,
      ipp_status_hex: "0x0000",
      ipp_status_name: "successful-ok (Simulated IPP 2.0)",
      normalized_format: file.type || "application/pdf",
      bytes_sent: file.size,
    };
  }

  async inspectRaw(path: string): Promise<RawEndpointResult> {
    await delay(140);
    const body =
      state.dashboard.raw_snapshots[path] ||
      `<!-- Simulated LEDM/eSCL response for ${path} -->\n<Response status="ok" simulated="true" />`;
    return { path, status_code: 200, content_type: "text/xml", body };
  }

  async calibrateVirtualInk(
    station: string,
    payload: VirtualInkCalibratePayload
  ): Promise<ConsumableItem[]> {
    await delay(180);
    state.dashboard.consumables = state.dashboard.consumables.map((c) => {
      if (c.station !== station || c.is_printhead) return c;
      const cap = payload.capacity_ml ?? c.capacity_ml ?? 10.4;
      const rem = Number(((cap * payload.starting_pct) / 100).toFixed(1));
      return {
        ...c,
        virtual_gauge: {
          estimated_pct: payload.starting_pct,
          remaining_ml: rem,
          used_ml: Number((cap - rem).toFixed(1)),
          capacity_ml: cap,
          starting_pct: payload.starting_pct,
          drops_used: 0,
          nl_per_drop: 0.1,
          calibrated_at: new Date().toISOString(),
        },
      };
    });
    return state.dashboard.consumables;
  }

  async clearVirtualInk(station: string): Promise<ConsumableItem[]> {
    await delay(160);
    state.dashboard.consumables = state.dashboard.consumables.map((c) =>
      c.station === station ? { ...c, virtual_gauge: null } : c
    );
    return state.dashboard.consumables;
  }

  async getAdminAuthStatus(): Promise<AdminAuthStatus> {
    return {
      lock_enabled: state.adminLockEnabled,
      authenticated: !state.adminLockEnabled || state.adminAuthenticated,
      credentials_configured: true,
      username_hint: "admin (demo password: demo)",
    };
  }

  async loginAdmin(username: string, password: string): Promise<AdminAuthStatus> {
    await delay(180);
    if (username.trim().toLowerCase() !== "admin" || password !== "demo") {
      throw new Error("Demo credentials are username 'admin' and password 'demo'.");
    }
    state.adminAuthenticated = true;
    return this.getAdminAuthStatus();
  }

  async logoutAdmin(): Promise<AdminAuthStatus> {
    state.adminAuthenticated = false;
    return this.getAdminAuthStatus();
  }

  async setAdminLock(enabled: boolean): Promise<AdminAuthStatus> {
    state.adminLockEnabled = enabled;
    state.adminAuthenticated = true;
    return this.getAdminAuthStatus();
  }

  async dismissAlert(kind: "category" | "alert", key: string): Promise<DismissedAlertsState> {
    const clean = key.trim();
    if (kind === "category" && !state.dismissedAlerts.categories.includes(clean)) {
      state.dismissedAlerts.categories.push(clean);
    }
    if (kind === "alert" && !state.dismissedAlerts.alerts.includes(clean)) {
      state.dismissedAlerts.alerts.push(clean);
    }
    saveDemoDismissed(state.dismissedAlerts);
    return {
      categories: [...state.dismissedAlerts.categories],
      alerts: [...state.dismissedAlerts.alerts],
    };
  }

  async restoreAlerts(kind?: "category" | "alert", key?: string): Promise<DismissedAlertsState> {
    if (!kind) {
      state.dismissedAlerts = { categories: [], alerts: [] };
    } else if (kind === "category") {
      state.dismissedAlerts.categories = key
        ? state.dismissedAlerts.categories.filter((c) => c !== key)
        : [];
    } else {
      state.dismissedAlerts.alerts = key
        ? state.dismissedAlerts.alerts.filter((a) => a !== key)
        : [];
    }
    saveDemoDismissed(state.dismissedAlerts);
    return {
      categories: [...state.dismissedAlerts.categories],
      alerts: [...state.dismissedAlerts.alerts],
    };
  }

  async diagnoseOsIntegration(): Promise<OsDiagnosticsData> {
    await delay(320);
    const host = typeof window !== "undefined" ? window.location.hostname || "demo.local" : "demo.local";
    return {
      ipp_reachable: true,
      ipp_status_hex: "0x0000",
      ipp_status_name: "successful-ok",
      ipp_transport: "http://192.0.2.50:631/ipp/print (Simulated)",
      make_and_model: "HP OfficeJet Pro 8020 series",
      airprint_ready: true,
      everywhere_ready: true,
      ipp_versions: ["1.1", "2.0"],
      document_formats: ["application/pdf", "image/urf", "image/pwg-raster", "image/jpeg"],
      urf_supported: ["CP1", "V1.4", "RS300-600"],
      rewritten_printer_uris: [`ipp://${host}:631/ipp/print`, `ipps://${host}/ipp/print`],
      rewritten_icons: [`http://${host}:631/images/printer.png`],
      rewritten_strings_uri: `http://${host}:631/ipp/strings/en.strings`,
      escl_reachable: true,
      escl_version: "2.63",
      public_ipp_port: 631,
      error: "",
    };
  }

  async getDocForgeStatus(): Promise<DocForgeStatus> {
    return { ...state.docForgeStatus };
  }

  async updateDocForgeConfig(payload: DocForgeConfigPayload): Promise<DocForgeStatus> {
    await delay(200);
    const url = payload.url.trim().replace(/\/+$/, "");
    state.docForgeStatus = {
      ...state.docForgeStatus,
      configured: Boolean(url),
      reachable: Boolean(url),
      url,
      has_api_key: payload.clear_credentials ? false : Boolean(payload.api_key || state.docForgeStatus.has_api_key),
      has_password: payload.clear_credentials ? false : Boolean(payload.password || state.docForgeStatus.has_password),
      error: "",
    };
    return { ...state.docForgeStatus };
  }

  async getDocForgeWorkspace(): Promise<DocForgeWorkspace> {
    await delay(160);
    return {
      url: state.docForgeStatus.url,
      documents: state.docForgeDocs.map((d) => ({
        id: d.id,
        title: d.title,
        doc_type: d.doc_type,
        tags: [...d.tags],
        folder_id: d.folder_id,
        project_id: d.project_id,
        category_id: d.category_id,
        favorite: d.favorite,
        pinned: d.pinned,
        updated_at: d.updated_at,
      })),
      projects: state.docForgeProjects,
      folders: state.docForgeFolders,
      tags: state.docForgeTags,
      categories: state.docForgeCategories,
    };
  }

  async fetchDocForgePdf(docId: string, fallbackTitle?: string): Promise<File> {
    await delay(240);
    const found = state.docForgeDocs.find((d) => d.id === docId);
    const blob =
      found?.blob ||
      buildDemoPdfBlob(
        found?.pages || [
          {
            heading: fallbackTitle || "DocForge Document",
            subtitle: "Simulated DocForge PDF",
            badge: "DOCFORGE",
            accentRgb: [0.28, 0.34, 0.78],
            lines: ["Rendered via DocForge Studio Demo Integration."],
          },
        ]
      );
    const name = `${(found?.title || fallbackTitle || docId).replace(/[^a-zA-Z0-9._ -]+/g, "_")}.pdf`;
    return new File([blob], name, { type: "application/pdf" });
  }

  async uploadScanToDocForge(payload: DocForgeUploadPayload): Promise<DocForgeUploadResult> {
    await delay(300);
    const id = `scan-${Date.now().toString(36)}`;
    state.docForgeDocs.unshift({
      id,
      title: payload.title || "Scanned Document",
      doc_type: "scan",
      tags: payload.tags ?? ["scanned"],
      folder_id: payload.folderId || "fld-scans",
      project_id: payload.projectId || null,
      category_id: payload.categoryId || "cat-archive",
      favorite: false,
      pinned: false,
      updated_at: new Date().toISOString(),
      blob: payload.blob,
    });
    return {
      ok: true,
      document_id: id,
      title: payload.title,
      open_url: "",
      message: `Saved '${payload.title}' to Demo DocForge! Open Print → Print from DocForge to see & print it.`,
    };
  }
}

class DemoControlApiClient implements ControlApiClient {
  private ok(message: string): Promise<ActionResult> {
    return delay(220).then(() => ({ ok: true, message: `[Demo] ${message}`, http_status: 200 }));
  }

  async getSnapshot(): Promise<ControlSnapshot> {
    await delay(120);
    return JSON.parse(JSON.stringify(state.controlSnapshot)) as ControlSnapshot;
  }

  runInternalPrint(jobType: string): Promise<ActionResult> {
    state.simulatePrint(`Internal: ${jobType}`);
    return this.ok(`Triggered internal print job '${jobType}'.`);
  }

  triggerCalibration(): Promise<ActionResult> {
    return this.ok("Printhead calibration sequence queued.");
  }

  powerCycle(): Promise<ActionResult> {
    return this.ok("Simulated printer reboot complete.");
  }

  resetOnBoot(mode: string): Promise<ActionResult> {
    return this.ok(`Scheduled '${mode}' reset on next boot.`);
  }

  factoryReset(mode: string): Promise<ActionResult> {
    return this.ok(`Simulated '${mode}' reset (no real hardware affected).`);
  }

  saveTray(mediaSize: string, mediaType: string, trayLock: string): Promise<ActionResult> {
    state.controlSnapshot.tray = {
      ...state.controlSnapshot.tray,
      media_size: mediaSize,
      media_type: mediaType,
      tray_lock: trayLock,
    };
    return this.ok("Tray 1 paper settings saved.");
  }

  savePrintDefaults(cfg: PrintDefaults): Promise<ActionResult> {
    state.controlSnapshot.print_defaults = { ...cfg };
    return this.ok("Default print settings saved.");
  }

  saveCopyDefaults(cfg: CopyDefaults): Promise<ActionResult> {
    state.controlSnapshot.copy_defaults = { ...cfg };
    return this.ok("Default copy settings saved.");
  }

  saveDevicePolicy(policy: DevicePolicy): Promise<ActionResult> {
    state.controlSnapshot.device_policy = { ...policy };
    return this.ok("Device power & cartridge policy saved.");
  }

  saveNetApps(cfg: NetAppsConfig): Promise<ActionResult> {
    state.controlSnapshot.net_apps = { ...cfg };
    return this.ok("Network protocol settings saved.");
  }

  saveFirmware(cfg: FirmwareControlInfo): Promise<ActionResult> {
    state.controlSnapshot.firmware = { ...cfg };
    return this.ok("Firmware update lock settings saved.");
  }

  cancelJob(jobId: string): Promise<ActionResult> {
    state.controlSnapshot.jobs = state.controlSnapshot.jobs.map((j) =>
      j.job_id === jobId ? { ...j, state: "Canceled" } : j
    );
    return this.ok(`Canceled job #${jobId}.`);
  }

  addWalkup(name: string, hostname: string, shortcut: string): Promise<ActionResult> {
    state.controlSnapshot.walkup_destinations.push({
      uuid: `wu-${Date.now().toString(36)}`,
      name,
      hostname,
      shortcut,
    });
    return this.ok(`Registered walk-up scan target '${name}'.`);
  }

  deleteWalkup(uuid: string): Promise<ActionResult> {
    state.controlSnapshot.walkup_destinations = state.controlSnapshot.walkup_destinations.filter(
      (d) => d.uuid !== uuid
    );
    return this.ok("Removed walk-up scan target.");
  }

  async getTelemetry(category: string): Promise<CdmTelemetryData> {
    await delay(150);
    return {
      category,
      count: 2,
      events: [
        {
          eventId: "demo-1",
          category,
          timestamp: new Date().toISOString(),
          summary: `Simulated CDM '${category}' telemetry event`,
        },
        {
          eventId: "demo-2",
          category,
          timestamp: "2026-12-06T12:00:00Z",
          summary: "System healthy · Local LAN only",
        },
      ],
    };
  }
}

export const demoPrinterApi: PrinterApiClient = new DemoPrinterApiClient();
export const demoControlApi: ControlApiClient = new DemoControlApiClient();
