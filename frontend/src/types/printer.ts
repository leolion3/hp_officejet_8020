export interface DeviceInfo {
  model: string;
  sku: string;
  firmware: string;
  firmware_date: string;
  firmware_download_id: string;
  ledm_revision: string;
  ledm_date: string;
  serial_number: string;
  product_number: string;
  service_id: string;
  derivative_number: string;
  derivative_status: string;
  woobe_series_id: string;
  manufacturer_date: string;
  hostname: string;
  uuid: string;
  region: string;
  region_id: string;
  region_attempts_remaining: number | null;
  language: string;
  available_languages_count: number;
  password_set: boolean;
  oobe_phase: string;
  device_timestamp: string;
  duplex_installed: boolean;
  duplex_binding: string;
  fax_installed: boolean;
  display_type: string;
  display_contrast: number | null;
  control_panel_access: string;
  power_save: string;
  power_save_timeout: string;
  auto_off_time: string;
  deep_sleep_mode: string;
  quiet_mode_enabled: boolean;
  quiet_schedule_enabled: boolean;
  quiet_schedule_active: boolean;
  quiet_start_time: string;
  quiet_stop_time: string;
  quiet_schedule: string;
  memory_available_kb: number | null;
  memory_total_kb: number | null;
  ram_capacity_kb: number | null;
  rom_capacity_kb: number | null;
}

export interface SupplySystemInfo {
  alignment_mode: string;
  chip_info_mode: string;
  slot_direction: string;
  ik_code: string;
  single_cartridge_mode: string;
  store_usage_data: string;
  anti_theft_mode: string;
  subscription_level: number | null;
  supported_models: Record<string, string[]>;
}

export interface VirtualInkGauge {
  estimated_pct: number;
  remaining_ml: number;
  used_ml: number;
  capacity_ml: number;
  starting_pct: number;
  drops_used: number;
  nl_per_drop: number;
  calibrated_at: string;
}

export interface VirtualInkCalibratePayload {
  capacity_ml?: number;
  starting_pct: number;
}

export interface ConsumableItem {
  label: string;
  level: number | null;
  raw_level: number | null;
  state: string;
  measured_state: string;
  station: string;
  product_number: string;
  serial_number: string;
  unique_id: string;
  family_name: string;
  sub_brand: string;
  manufacturer: string;
  manufacture_date: string;
  region_id: string;
  level_style: string;
  capacity_ml: number | null;
  install_date: string;
  last_used_date: string;
  hp_drops: number | null;
  service_drops: number | null;
  cumulative_count: number | null;
  cumulative_used_ml: number | null;
  status_bits: string;
  post_ink_alerts: number | null;
  prime_events: number | null;
  prime_l0: number | null;
  prime_l1: number | null;
  prime_l2: number | null;
  raw_data_hex: string;
  is_refilled: boolean;
  is_printhead: boolean;
  virtual_gauge: VirtualInkGauge | null;
}

export interface AlertEntry {
  alert_id: string;
  severity: string;
  color: string;
  slot: string;
  error_code: string;
}

export interface PrinterStatus {
  categories: string[];
  alerts: AlertEntry[];
}

export interface UsageMetrics {
  total_impressions: number | null;
  monochrome_impressions: number | null;
  color_impressions: number | null;
  simplex_sheets: number | null;
  duplex_sheets: number | null;
  scans: number | null;
  adf_scans: number | null;
  flatbed_scans: number | null;
  jams: number | null;
  mispicks: number | null;
  total_ink_used_ml: number | null;
  quiet_mode_impressions: number | null;
}

export interface ScanJobInfo {
  job_uuid: string;
  job_uri: string;
  state: string;
  reason: string;
  images_completed: number | null;
  age_seconds: number | null;
}

export interface IppJobInfo {
  job_id: number;
  name: string;
  state: string;
  user: string;
  impressions_completed: number | null;
}

export interface LiveStatusData {
  timestamp: string;
  printer_state: string;
  printer_reasons: string[];
  accepting_jobs: boolean;
  queued_job_count: number;
  active_print_jobs: IppJobInfo[];
  status_categories: string[];
  scanner_state: string;
  scanner_reasons?: string[];
  scanner_lid_open?: boolean;
  adf_state: string;
  active_scan_jobs: ScanJobInfo[];
}

export interface QuietModePayload {
  enabled: boolean;
  schedule_enabled: boolean;
  start_time: string;
  stop_time: string;
}

export interface ScanSourceCaps {
  max_width: number;
  max_height: number;
  resolutions: number[];
  color_modes: string[];
  intents: string[];
  content_types: string[];
  formats: string[];
  edge_detection: string[];
  feeder_capacity: number | null;
}

export interface RangeSupport {
  min: number;
  max: number;
  normal: number;
}

export interface ScannerCapabilities {
  version: string;
  platen: ScanSourceCaps;
  adf: ScanSourceCaps | null;
  brightness: RangeSupport;
  contrast: RangeSupport;
  threshold: RangeSupport;
}

export interface ScannerState {
  scanner_state: string;
  state_reasons?: string[];
  adf_state: string;
  recent_jobs: ScanJobInfo[];
}

export interface DismissedAlertsState {
  categories: string[];
  alerts: string[];
}

export interface OsDiagnosticsData {
  ipp_reachable: boolean;
  ipp_status_hex: string;
  ipp_status_name: string;
  ipp_transport: string;
  make_and_model: string;
  airprint_ready: boolean;
  everywhere_ready: boolean;
  ipp_versions: string[];
  document_formats: string[];
  urf_supported: string[];
  rewritten_printer_uris: string[];
  rewritten_icons: string[];
  rewritten_strings_uri: string;
  escl_reachable: boolean;
  escl_version: string;
  public_ipp_port: number;
  error: string;
}

export interface DashboardData {
  printer_url: string;
  fetched_at: string;
  device: DeviceInfo;
  supply_system: SupplySystemInfo;
  status: PrinterStatus;
  consumables: ConsumableItem[];
  usage: UsageMetrics;
  scanner: ScannerState;
  capabilities: ScannerCapabilities;
  dismissed_alerts?: DismissedAlertsState;
  public_ipp_port?: number;
  raw_snapshots: Record<string, string>;
  errors: string[];
}

export interface PrintJobOptions {
  copies: number;
  mediaSize: string;
  mediaType: string;
  sides: "one-sided" | "two-sided-long-edge" | "two-sided-short-edge";
  colorMode: "color" | "monochrome";
  quality: 3 | 4 | 5;
  orientation: 3 | 4;
  scaling: "auto" | "fit" | "fill" | "none";
  pageRange: string;
}

export interface ScanFileResult {
  page: number;
  blob: Blob;
  filename: string;
  contentType: string;
  totalPages?: number;
}

export interface DuplexSessionInfo {
  session_id: string;
  odd_page_count: number;
  odd_page_numbers: number[];
  even_page_count: number;
  filename: string;
  dpi: number;
  color_mode: string;
  edge_detection: boolean;
  created_at: string;
  expires_in_sec: number;
}

export interface DuplexCompleteOptions {
  reverseEven: boolean;
  rotateEven180: boolean;
  allowMismatch?: boolean;
  useCachedEven?: boolean;
  filename?: string;
}

export interface FlatbedSessionInfo {
  session_id: string;
  page_count: number;
  doc_format: "application/pdf" | "image/jpeg";
  dpi: number;
  color_mode: string;
  edge_detection: boolean;
  filename: string;
  created_at: string;
  expires_in_sec: number;
}

export interface PdfPageOperation {
  page_index: number;
  rotation: 0 | 90 | 180 | 270;
}

export interface AdminAuthStatus {
  lock_enabled: boolean;
  authenticated: boolean;
  credentials_configured: boolean;
  username_hint: string;
}

export interface DocForgeStatus {
  configured: boolean;
  reachable: boolean;
  url: string;
  edition: string;
  demo_mode: boolean;
  scan_import_supported: boolean;
  direct_pdf_supported: boolean;
  has_api_key: boolean;
  has_password: boolean;
  error: string;
}

export interface DocForgeConfigPayload {
  url: string;
  api_key?: string | null;
  password?: string | null;
  clear_credentials?: boolean;
}

export interface DocForgeDocumentItem {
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
}

export interface DocForgeWorkspace {
  url: string;
  documents: DocForgeDocumentItem[];
  projects: Array<{ id: string; name: string; color: string; status: string }>;
  folders: Array<{ id: string; name: string; parent_id: string | null; project_id: string | null }>;
  tags: Array<{ id: string; name: string; color: string }>;
  categories: Array<{ id: string; name: string; color: string }>;
}

export interface DocForgeUploadPayload {
  blob: Blob;
  filename: string;
  title: string;
  projectId?: string;
  folderId?: string;
  categoryId?: string;
  tags?: string[];
  source?: string;
  pageCount?: number;
}

export interface DocForgeUploadResult {
  ok: boolean;
  document_id: string;
  title: string;
  open_url: string;
  message: string;
}

export interface ScanJobOptions {
  source: "Platen" | "Feeder";
  colorMode: "RGB24" | "Grayscale8" | "BlackAndWhite1";
  dpi: number;
  docFormat: "application/pdf" | "image/jpeg";
  intent: "Document" | "Photo" | "Preview" | "TextAndGraphic";
  contentType: "TextAndPhoto" | "Text" | "Photo";
  brightness: number;
  contrast: number;
  threshold: number;
  xOffset: number;
  yOffset: number;
  width: number;
  height: number;
  edgeDetection: boolean;
  multiPage: boolean;
  filename: string;
}

export interface PrintJobResult {
  accepted: boolean;
  ipp_status_hex: string;
  ipp_status_name: string;
  normalized_format: string;
  bytes_sent: number;
}

export interface RawEndpointResult {
  path: string;
  status_code: number;
  content_type: string;
  body: string;
}
