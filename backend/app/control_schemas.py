"""Pydantic v2 contracts for the full HP LEDM/CDM control plane."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field


class TrayStatus(BaseModel):
    """Input tray state and configured paper metadata from MediaHandlingDyn."""

    name: str = "Tray1"
    tray_state: str = "unknown"
    media_state: str = "unknown"
    tray_lock: str = "off"
    media_size: str = "iso_a4_210x297mm"
    media_type: str = "plain"
    plex: str = "Duplex"
    supported_sizes: list[str] = Field(default_factory=list)
    supported_types: list[str] = Field(default_factory=list)


class PrintDefaults(BaseModel):
    """Persistent device print defaults from PrintConfigDyn."""

    copies: int = 1
    quality: str = "Normal"
    orientation: str = "Portrait"
    courier: str = "regular"
    borderless: bool = True
    resolution: str = ""
    ink_sliders: str = "disabled"


class CopyDefaults(BaseModel):
    """Persistent photocopy configuration from CopyConfigDyn."""

    copy_enabled: bool = True
    color_copy_enabled: bool = True
    copies: int = 1
    lighter_darker: int = 4
    optimize: str = "Mixed"
    reduce_enlarge: str = "original"
    reduce_enlarge_custom: int = 100
    collation: bool = False
    quality: str = "best"
    margin_off: bool = True
    sides: str = "simplexToSimplex"
    output_type: str = "color"
    input_source: str = "Flatbed"
    duplex_binding: str = "longEdge"


class DevicePolicy(BaseModel):
    """Writable power, panel, duplex, and supply policy settings."""

    power_save: str = "on"
    power_save_timeout: str = "5minutes"
    auto_off_time: str = "8hours"
    deep_sleep_mode: str = "saveMostEnergy"
    key_press_volume: str = "soft"
    control_panel_access: str = "open"
    control_panel_contrast: int = 25
    default_duplex: bool = False
    duplex_binding: str = "longEdge"
    cartridge_chip_info: str = "disabled"
    store_usage_data: str = "disabled"
    anti_theft_mode: str = "disabled"


class AdapterSummary(BaseModel):
    """Network interface state, addressing, Wi-Fi Direct SSID, and packet counters."""

    name: str
    port_type: str = ""
    power: str = "off"
    admin_disabled: bool = False
    connected: bool = False
    mac: str = ""
    ipv4: str = ""
    subnet_mask: str = ""
    gateway: str = ""
    dns: str = ""
    ipv6: str = ""
    ssid: str = ""
    rx_packets: int | None = None
    tx_packets: int | None = None
    rx_errors: int | None = None
    wps_pin: str = ""


class NetAppsConfig(BaseModel):
    """Writable network service toggles from NetAppsDyn and eSCLConfig."""

    hostname: str = ""
    domain_name: str = ""
    mdns: bool = True
    service_name: str = ""
    bon_domain: str = ""
    snmp: bool = True
    snmp_access: str = "readOnly"
    ws_discovery: bool = True
    ws_print: bool = True
    ws_scan: bool = True
    dhcpv6: bool = True
    llmnr: bool = True
    https_redirect: bool = False
    port9100: bool = True
    ipp: bool = True
    web_scan: bool = False
    direct_print: bool = True
    escl_enabled: bool = True


class SecurityTlsInfo(BaseModel):
    """Security policy, TLS versions, and enabled cipher suites."""

    encryption_strength: str = "high"
    secure_boot: str = "enabled"
    whitelisting: str = "enabled"
    csrf_defense: str = "enabled"
    protocols: list[str] = Field(default_factory=list)
    ciphers: list[str] = Field(default_factory=list)


class FirmwareControlInfo(BaseModel):
    """Firmware update lock, auto-update policy, and boot mode."""

    web_auto_check: bool = False
    web_auto_update: bool = False
    web_lock_option: bool = False
    web_lock_state: bool = True
    job_lock_option: bool = True
    job_lock_state: bool = False
    web_status: str = "idle"
    firmware_mode: str = "normal"


class HardwareLogEntry(BaseModel):
    """Hardware event entry from ProductLogsDyn."""

    sequence: int
    code: str
    severity: str
    occurrences: int
    impressions: int | None = None
    timestamp: str = ""
    firmware: str = ""


class LocalJobEntry(BaseModel):
    """Unified job item from /Jobs/JobList."""

    job_id: str
    job_url: str
    category: str
    state: str
    source: str = ""
    update_stamp: str = ""


class WalkupDestination(BaseModel):
    """Walk-up Scan-to-Computer target registered on the touchscreen."""

    uuid: str
    name: str
    hostname: str = ""
    shortcut: str = "SavePDF"


class OobeStageItem(BaseModel):
    """Setup stage from /OOBE/Status."""

    name: str
    state: str
    order: int


class ControlSnapshotResponse(BaseModel):
    """Complete control-plane snapshot aggregated concurrently."""

    calibration_state: str = "Unknown"
    internal_print_jobs: list[str] = Field(default_factory=list)
    tray: TrayStatus = Field(default_factory=TrayStatus)
    print_defaults: PrintDefaults = Field(default_factory=PrintDefaults)
    copy_defaults: CopyDefaults = Field(default_factory=CopyDefaults)
    device_policy: DevicePolicy = Field(default_factory=DevicePolicy)
    adapters: list[AdapterSummary] = Field(default_factory=list)
    net_apps: NetAppsConfig = Field(default_factory=NetAppsConfig)
    security: SecurityTlsInfo = Field(default_factory=SecurityTlsInfo)
    firmware: FirmwareControlInfo = Field(default_factory=FirmwareControlInfo)
    event_logs: list[HardwareLogEntry] = Field(default_factory=list)
    jobs: list[LocalJobEntry] = Field(default_factory=list)
    walkup_destinations: list[WalkupDestination] = Field(default_factory=list)
    walkup_shortcuts: list[str] = Field(default_factory=list)
    oobe_stages: list[OobeStageItem] = Field(default_factory=list)
    telemetry_categories: list[str] = Field(default_factory=list)
    errors: list[str] = Field(default_factory=list)


class TrayUpdateRequest(BaseModel):
    media_size: str
    media_type: str
    tray_lock: str = "off"


class InternalPrintRequest(BaseModel):
    job_type: str


class ResetActionRequest(BaseModel):
    mode: str


class WalkupCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    hostname: str = Field(min_length=1, max_length=64)
    shortcut: str = Field(default="SavePDF")


class ActionResult(BaseModel):
    ok: bool
    message: str
    http_status: int = 200


class CdmTelemetryResponse(BaseModel):
    category: str
    count: int
    events: list[dict[str, Any]] = Field(default_factory=list)
    