export interface TrayStatus {
  name: string;
  tray_state: string;
  media_state: string;
  tray_lock: string;
  media_size: string;
  media_type: string;
  plex: string;
  supported_sizes: string[];
  supported_types: string[];
}

export interface PrintDefaults {
  copies: number;
  quality: string;
  orientation: string;
  courier: string;
  borderless: boolean;
  resolution: string;
  ink_sliders: string;
}

export interface CopyDefaults {
  copy_enabled: boolean;
  color_copy_enabled: boolean;
  copies: number;
  lighter_darker: number;
  optimize: string;
  reduce_enlarge: string;
  reduce_enlarge_custom: number;
  collation: boolean;
  quality: string;
  margin_off: boolean;
  sides: string;
  output_type: string;
  input_source: string;
  duplex_binding: string;
}

export interface DevicePolicy {
  power_save: string;
  power_save_timeout: string;
  auto_off_time: string;
  deep_sleep_mode: string;
  key_press_volume: string;
  control_panel_access: string;
  control_panel_contrast: number;
  default_duplex: boolean;
  duplex_binding: string;
  cartridge_chip_info: string;
  store_usage_data: string;
  anti_theft_mode: string;
}

export interface AdapterSummary {
  name: string;
  port_type: string;
  power: string;
  admin_disabled: boolean;
  connected: boolean;
  mac: string;
  ipv4: string;
  subnet_mask: string;
  gateway: string;
  dns: string;
  ipv6: string;
  ssid: string;
  rx_packets: number | null;
  tx_packets: number | null;
  rx_errors: number | null;
  wps_pin: string;
}

export interface NetAppsConfig {
  hostname: string;
  domain_name: string;
  mdns: boolean;
  service_name: string;
  bon_domain: string;
  snmp: boolean;
  snmp_access: string;
  ws_discovery: boolean;
  ws_print: boolean;
  ws_scan: boolean;
  dhcpv6: boolean;
  llmnr: boolean;
  https_redirect: boolean;
  port9100: boolean;
  ipp: boolean;
  web_scan: boolean;
  direct_print: boolean;
  escl_enabled: boolean;
}

export interface SecurityTlsInfo {
  encryption_strength: string;
  secure_boot: string;
  whitelisting: string;
  csrf_defense: string;
  protocols: string[];
  ciphers: string[];
}

export interface FirmwareControlInfo {
  web_auto_check: boolean;
  web_auto_update: boolean;
  web_lock_option: boolean;
  web_lock_state: boolean;
  job_lock_option: boolean;
  job_lock_state: boolean;
  web_status: string;
  firmware_mode: string;
}

export interface HardwareLogEntry {
  sequence: number;
  code: string;
  severity: string;
  occurrences: number;
  impressions: number | null;
  timestamp: string;
  firmware: string;
}

export interface LocalJobEntry {
  job_id: string;
  job_url: string;
  category: string;
  state: string;
  source: string;
  update_stamp: string;
}

export interface WalkupDestination {
  uuid: string;
  name: string;
  hostname: string;
  shortcut: string;
}

export interface OobeStageItem {
  name: string;
  state: string;
  order: number;
}

export interface ControlSnapshot {
  calibration_state: string;
  internal_print_jobs: string[];
  tray: TrayStatus;
  print_defaults: PrintDefaults;
  copy_defaults: CopyDefaults;
  device_policy: DevicePolicy;
  adapters: AdapterSummary[];
  net_apps: NetAppsConfig;
  security: SecurityTlsInfo;
  firmware: FirmwareControlInfo;
  event_logs: HardwareLogEntry[];
  jobs: LocalJobEntry[];
  walkup_destinations: WalkupDestination[];
  walkup_shortcuts: string[];
  oobe_stages: OobeStageItem[];
  telemetry_categories: string[];
  errors: string[];
}

export interface ActionResult {
  ok: boolean;
  message: string;
  http_status: number;
}

export interface CdmTelemetryData {
  category: string;
  count: number;
  events: Array<Record<string, unknown>>;
}
