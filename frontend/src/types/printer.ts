export interface DeviceInfo {
  model: string;
  sku: string;
  firmware: string;
  firmware_date: string;
  serial_number: string;
  product_number: string;
  hostname: string;
  uuid: string;
  region: string;
  duplex_installed: boolean;
  quiet_mode_enabled: boolean;
  quiet_schedule: string;
  memory_available_kb: number | null;
  memory_total_kb: number | null;
}

export interface ConsumableItem {
  label: string;
  level: number | null;
  raw_level: number | null;
  state: string;
  measured_state: string;
  station: string;
  product_number: string;
  capacity_ml: number | null;
  install_date: string;
  last_used_date: string;
  hp_drops: number | null;
  service_drops: number | null;
  is_refilled: boolean;
  is_printhead: boolean;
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
}

export interface ScanJobInfo {
  job_uuid: string;
  job_uri: string;
  state: string;
  reason: string;
  images_completed: number | null;
  age_seconds: number | null;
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
  adf_state: string;
  recent_jobs: ScanJobInfo[];
}

export interface DashboardData {
  printer_url: string;
  fetched_at: string;
  device: DeviceInfo;
  status: PrinterStatus;
  consumables: ConsumableItem[];
  usage: UsageMetrics;
  scanner: ScannerState;
  capabilities: ScannerCapabilities;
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
