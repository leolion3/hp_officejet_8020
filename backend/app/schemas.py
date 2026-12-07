"""Pydantic v2 contracts for FastAPI request/response serialization."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class DeviceInfo(BaseModel):
    """Complete software, firmware, hardware, power, and memory telemetry."""

    model: str = "Unknown Printer"
    sku: str = ""
    firmware: str = "Unknown"
    firmware_date: str = ""
    firmware_download_id: str = ""
    ledm_revision: str = ""
    ledm_date: str = ""
    serial_number: str = ""
    product_number: str = ""
    service_id: str = ""
    derivative_number: str = ""
    derivative_status: str = ""
    woobe_series_id: str = ""
    manufacturer_date: str = ""
    hostname: str = ""
    uuid: str = ""
    region: str = ""
    region_id: str = ""
    region_attempts_remaining: int | None = None
    language: str = ""
    available_languages_count: int = 0
    password_set: bool = False
    oobe_phase: str = ""
    device_timestamp: str = ""
    duplex_installed: bool = False
    duplex_binding: str = ""
    fax_installed: bool = False
    display_type: str = ""
    display_contrast: int | None = None
    control_panel_access: str = ""
    power_save: str = ""
    power_save_timeout: str = ""
    auto_off_time: str = ""
    deep_sleep_mode: str = ""
    quiet_mode_enabled: bool = False
    quiet_schedule_enabled: bool = False
    quiet_schedule_active: bool = False
    quiet_start_time: str = "22:00"
    quiet_stop_time: str = "08:00"
    quiet_schedule: str = ""
    memory_available_kb: int | None = None
    memory_total_kb: int | None = None
    ram_capacity_kb: int | None = None
    rom_capacity_kb: int | None = None


class SupplySystemInfo(BaseModel):
    """Global supply configuration from ProductConsumableInfo."""

    alignment_mode: str = ""
    chip_info_mode: str = ""
    slot_direction: str = ""
    ik_code: str = ""
    single_cartridge_mode: str = ""
    store_usage_data: str = ""
    anti_theft_mode: str = ""
    subscription_level: int | None = None
    supported_models: dict[str, list[str]] = Field(default_factory=dict)


class VirtualInkGauge(BaseModel):
    """Drop-counter estimated ink level when a cartridge chip is refilled or swapped."""

    estimated_pct: int = Field(ge=0, le=100)
    remaining_ml: float = Field(ge=0.0)
    used_ml: float = Field(ge=0.0)
    capacity_ml: float = Field(gt=0.0)
    starting_pct: int = Field(ge=0, le=100)
    drops_used: int = Field(ge=0)
    nl_per_drop: float = Field(gt=0.0)
    calibrated_at: str


class VirtualInkCalibrateRequest(BaseModel):
    """Payload to record a cartridge swap or manual starting ink level."""

    capacity_ml: float | None = Field(default=None, gt=0.5, le=250.0)
    starting_pct: int = Field(default=100, ge=0, le=100)


class ConsumableItem(BaseModel):
    """Extended ink cartridge or printhead telemetry merged from LEDM XMLs."""

    label: str
    level: int | None = None
    raw_level: int | None = None
    state: str
    measured_state: str = ""
    station: str = ""
    product_number: str = ""
    serial_number: str = ""
    unique_id: str = ""
    family_name: str = ""
    sub_brand: str = ""
    manufacturer: str = ""
    manufacture_date: str = ""
    region_id: str = ""
    level_style: str = ""
    capacity_ml: float | None = None
    install_date: str = ""
    last_used_date: str = ""
    hp_drops: int | None = None
    service_drops: int | None = None
    cumulative_count: int | None = None
    cumulative_used_ml: float | None = None
    status_bits: str = ""
    post_ink_alerts: int | None = None
    prime_events: int | None = None
    prime_l0: int | None = None
    prime_l1: int | None = None
    prime_l2: int | None = None
    raw_data_hex: str = ""
    is_refilled: bool = False
    is_printhead: bool = False
    virtual_gauge: VirtualInkGauge | None = None


class AlertEntry(BaseModel):
    """Structured hardware or supply alert from ProductStatusDyn AlertTable."""

    alert_id: str
    severity: str = "Info"
    color: str = ""
    slot: str = ""
    error_code: str = ""


class PrinterStatus(BaseModel):
    """Active device categories and structured alerts."""

    categories: list[str] = Field(default_factory=list)
    alerts: list[AlertEntry] = Field(default_factory=list)


class UsageMetrics(BaseModel):
    """Lifetime print, scan, duplex, jam, and ink consumption counters."""

    total_impressions: int | None = None
    monochrome_impressions: int | None = None
    color_impressions: int | None = None
    simplex_sheets: int | None = None
    duplex_sheets: int | None = None
    scans: int | None = None
    adf_scans: int | None = None
    flatbed_scans: int | None = None
    jams: int | None = None
    mispicks: int | None = None
    total_ink_used_ml: float | None = None
    quiet_mode_impressions: int | None = None


class ScanJobInfo(BaseModel):
    """Recent or active eSCL scan job entry from ScannerStatus XML."""

    job_uuid: str
    job_uri: str = ""
    state: str = "Unknown"
    reason: str = ""
    images_completed: int | None = None
    age_seconds: int | None = None


class IppJobInfo(BaseModel):
    """Active IPP print queue entry returned by Get-Jobs."""

    job_id: int
    name: str = "Untitled"
    state: str = "Unknown"
    user: str = ""
    impressions_completed: int | None = None


class LiveStatusResponse(BaseModel):
    """Synchronous real-time print and scan engine snapshot."""

    timestamp: str
    printer_state: str = "Unknown"
    printer_reasons: list[str] = Field(default_factory=list)
    accepting_jobs: bool = True
    queued_job_count: int = 0
    active_print_jobs: list[IppJobInfo] = Field(default_factory=list)
    status_categories: list[str] = Field(default_factory=list)
    scanner_state: str = "Unknown"
    scanner_reasons: list[str] = Field(default_factory=list)
    scanner_lid_open: bool = False
    adf_state: str = "Unknown"
    active_scan_jobs: list[ScanJobInfo] = Field(default_factory=list)


class QuietModeUpdateRequest(BaseModel):
    """Payload for toggling HP Quiet Print Mode and optional schedule."""

    enabled: bool
    schedule_enabled: bool = False
    start_time: str = Field(default="22:00", pattern=r"^\d{2}:\d{2}$")
    stop_time: str = Field(default="08:00", pattern=r"^\d{2}:\d{2}$")


class ScanSourceCaps(BaseModel):
    """Per-source hardware scanner limits from eSCL ScannerCapabilities XML."""

    max_width: int = 2550
    max_height: int = 3550
    resolutions: list[int] = Field(default_factory=lambda: [150, 300])
    color_modes: list[str] = Field(default_factory=lambda: ["RGB24", "Grayscale8", "BlackAndWhite1"])
    intents: list[str] = Field(default_factory=lambda: ["Document", "Photo", "Preview", "TextAndGraphic"])
    content_types: list[str] = Field(default_factory=lambda: ["TextAndPhoto", "Text", "Photo"])
    formats: list[str] = Field(default_factory=lambda: ["application/pdf", "image/jpeg"])
    edge_detection: list[str] = Field(default_factory=list)
    feeder_capacity: int | None = None


class RangeSupport(BaseModel):
    """Min/max/normal numeric bounds for eSCL image processing controls."""

    min: int
    max: int
    normal: int


class ScannerCapabilities(BaseModel):
    """Full hardware scan capabilities for both Platen and ADF."""

    version: str = ""
    platen: ScanSourceCaps = Field(default_factory=ScanSourceCaps)
    adf: ScanSourceCaps | None = None
    brightness: RangeSupport = Field(default_factory=lambda: RangeSupport(min=0, max=2000, normal=1000))
    contrast: RangeSupport = Field(default_factory=lambda: RangeSupport(min=0, max=2000, normal=1000))
    threshold: RangeSupport = Field(default_factory=lambda: RangeSupport(min=0, max=255, normal=128))


class ScannerState(BaseModel):
    """eSCL flatbed, ADF state, scanner reasons, and recent scan job history."""

    scanner_state: str = "Unknown"
    state_reasons: list[str] = Field(default_factory=list)
    adf_state: str = "Unknown"
    recent_jobs: list[ScanJobInfo] = Field(default_factory=list)


class PrintJobOptions(BaseModel):
    """Full IPP 2.0 print dialog parameters."""

    copies: int = Field(default=1, ge=1, le=99)
    media_size: str = Field(default="iso_a4_210x297mm")
    media_type: str = Field(default="stationery")
    sides: str = Field(default="one-sided")
    color_mode: str = Field(default="color")
    quality: int = Field(default=4, ge=3, le=5)
    orientation: int = Field(default=3, ge=3, le=6)
    scaling: str = Field(default="auto")
    page_range: str = Field(default="")


class ScanJobOptions(BaseModel):
    """Full eSCL scan studio parameters."""

    source: str = Field(default="Platen")
    color_mode: str = Field(default="RGB24")
    dpi: int = Field(default=300, ge=75, le=1200)
    doc_format: str = Field(default="application/pdf")
    intent: str = Field(default="Document")
    content_type: str = Field(default="TextAndPhoto")
    brightness: int = Field(default=1000, ge=0, le=2000)
    contrast: int = Field(default=1000, ge=0, le=2000)
    threshold: int = Field(default=128, ge=0, le=255)
    x_offset: int = Field(default=0, ge=0, le=2550)
    y_offset: int = Field(default=0, ge=0, le=4200)
    width: int = Field(default=2480, ge=8, le=2550)
    height: int = Field(default=3508, ge=8, le=4200)
    edge_detection: bool = Field(default=False)
    multi_page: bool = Field(default=True)
    filename: str = Field(default="", max_length=120)


class DuplexSessionInfo(BaseModel):
    """Metadata describing cached Pass 1 (odd) pages waiting for Pass 2 (even) reinsertion."""

    session_id: str
    odd_page_count: int = Field(ge=1)
    odd_page_numbers: list[int] = Field(default_factory=list)
    even_page_count: int = Field(default=0, ge=0)
    filename: str = ""
    dpi: int = 300
    color_mode: str = "RGB24"
    edge_detection: bool = False
    created_at: str
    expires_in_sec: int = Field(ge=0)


class DuplexCompleteRequest(BaseModel):
    """Options for Pass 2 back-side acquisition and interleaved PDF assembly."""

    reverse_even: bool = True
    rotate_even_180: bool = False
    allow_mismatch: bool = False
    use_cached_even: bool = False
    filename: str | None = Field(default=None, max_length=120)


class FlatbedSessionInfo(BaseModel):
    """Metadata describing an active multi-page flatbed scan session."""

    session_id: str
    page_count: int = Field(ge=1)
    doc_format: str = "application/pdf"
    dpi: int = 300
    color_mode: str = "RGB24"
    edge_detection: bool = False
    filename: str = ""
    created_at: str
    expires_in_sec: int = Field(ge=0)


class FlatbedFinishRequest(BaseModel):
    """Options for finalizing a multi-page flatbed session into one download."""

    filename: str | None = Field(default=None, max_length=120)


class DismissedAlertsState(BaseModel):
    """Persisted dismissed status category tokens and structured alert keys."""

    categories: list[str] = Field(default_factory=list)
    alerts: list[str] = Field(default_factory=list)


class AlertDismissRequest(BaseModel):
    """Request to persist dismissal of a single alert or status category."""

    kind: Literal["category", "alert"]
    key: str = Field(min_length=1, max_length=256)


class AlertRestoreRequest(BaseModel):
    """Request to restore a specific dismissed alert/state, a whole kind, or all items."""

    kind: Literal["category", "alert"] | None = None
    key: str | None = Field(default=None, max_length=256)


class OsDiagnosticsResponse(BaseModel):
    """Live verification of OS-native IPP/AirPrint and eSCL scanner proxying."""

    ipp_reachable: bool
    ipp_status_hex: str = "0x0500"
    ipp_status_name: str = "unknown"
    ipp_transport: str = ""
    make_and_model: str = ""
    airprint_ready: bool = False
    everywhere_ready: bool = False
    ipp_versions: list[str] = Field(default_factory=list)
    document_formats: list[str] = Field(default_factory=list)
    urf_supported: list[str] = Field(default_factory=list)
    rewritten_printer_uris: list[str] = Field(default_factory=list)
    rewritten_icons: list[str] = Field(default_factory=list)
    rewritten_strings_uri: str = ""
    escl_reachable: bool = False
    escl_version: str = ""
    public_ipp_port: int = 631
    error: str = ""


class DashboardResponse(BaseModel):
    """Aggregated telemetry snapshot auto-fetched on load by /api/dashboard."""

    printer_url: str
    fetched_at: str
    device: DeviceInfo
    supply_system: SupplySystemInfo
    status: PrinterStatus
    consumables: list[ConsumableItem]
    usage: UsageMetrics
    scanner: ScannerState
    capabilities: ScannerCapabilities
    dismissed_alerts: DismissedAlertsState = Field(default_factory=DismissedAlertsState)
    public_ipp_port: int = 631
    raw_snapshots: dict[str, str] = Field(default_factory=dict)
    errors: list[str] = Field(default_factory=list)


class PrintJobResponse(BaseModel):
    """Result of an IPP 2.0 Print-Job submission."""

    accepted: bool
    ipp_status_hex: str
    ipp_status_name: str
    normalized_format: str
    bytes_sent: int


class RawEndpointResponse(BaseModel):
    """Raw HTTP response returned by the LEDM/eSCL endpoint inspector."""

    path: str
    status_code: int
    content_type: str
    body: str


class HealthResponse(BaseModel):
    """Service liveness and printer reachability response."""

    status: str
    printer_reachable: bool | None = None


class AdminAuthStatusResponse(BaseModel):
    """Current optional admin lockdown status and caller authentication state."""

    lock_enabled: bool
    authenticated: bool
    credentials_configured: bool
    username_hint: str = "admin"


class AdminLoginRequest(BaseModel):
    """Credentials submitted to unlock protected admin settings."""

    username: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=1, max_length=256)


class AdminLockUpdateRequest(BaseModel):
    """Payload to enable or disable optional admin-settings lockdown."""

    enabled: bool


class DocForgeConfigUpdateRequest(BaseModel):
    """Runtime update payload for connecting a self-hosted DocForge Studio instance."""

    url: str = Field(default="", max_length=256)
    api_key: str | None = Field(default=None, max_length=256)
    password: str | None = Field(default=None, max_length=256)
    clear_credentials: bool = False


class DocForgeStatusResponse(BaseModel):
    """Connection health and capability flags for the configured DocForge instance."""

    configured: bool
    reachable: bool
    url: str = ""
    edition: str = ""
    demo_mode: bool = False
    scan_import_supported: bool = False
    direct_pdf_supported: bool = False
    has_api_key: bool = False
    has_password: bool = False
    error: str = ""


class DocForgeDocumentItem(BaseModel):
    """Summary of a document stored in DocForge for print selection."""

    id: str
    title: str
    doc_type: str = "standard"
    tags: list[str] = Field(default_factory=list)
    folder_id: str | None = None
    project_id: str | None = None
    category_id: str | None = None
    favorite: bool = False
    pinned: bool = False
    updated_at: str = ""


class DocForgeProjectItem(BaseModel):
    id: str
    name: str
    color: str = "#38bdf8"
    status: str = "active"


class DocForgeFolderItem(BaseModel):
    id: str
    name: str
    parent_id: str | None = None
    project_id: str | None = None


class DocForgeTagItem(BaseModel):
    id: str
    name: str
    color: str = "#38bdf8"


class DocForgeCategoryItem(BaseModel):
    id: str
    name: str
    color: str = "#38bdf8"


class DocForgeWorkspaceResponse(BaseModel):
    """Combined DocForge document catalog and organization metadata."""

    url: str
    documents: list[DocForgeDocumentItem] = Field(default_factory=list)
    projects: list[DocForgeProjectItem] = Field(default_factory=list)
    folders: list[DocForgeFolderItem] = Field(default_factory=list)
    tags: list[DocForgeTagItem] = Field(default_factory=list)
    categories: list[DocForgeCategoryItem] = Field(default_factory=list)


class DocForgeUploadResponse(BaseModel):
    """Result of saving a scanned PDF or image into DocForge."""

    ok: bool = True
    document_id: str = ""
    title: str = ""
    open_url: str = ""
    message: str = ""
