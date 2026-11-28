"""Pydantic v2 contracts for FastAPI request/response serialization."""

from __future__ import annotations

from pydantic import BaseModel, Field


class DeviceInfo(BaseModel):
    """Hardware identity and system telemetry parsed from ProductConfigDyn XML."""

    model: str = "Unknown Printer"
    sku: str = ""
    firmware: str = "Unknown"
    firmware_date: str = ""
    serial_number: str = ""
    product_number: str = ""
    hostname: str = ""
    uuid: str = ""
    region: str = ""
    duplex_installed: bool = False
    quiet_mode_enabled: bool = False
    quiet_schedule: str = ""
    memory_available_kb: int | None = None
    memory_total_kb: int | None = None


class ConsumableItem(BaseModel):
    """Normalized ink cartridge or printhead telemetry merged from LEDM XMLs."""

    label: str
    level: int | None = None
    raw_level: int | None = None
    state: str
    measured_state: str = ""
    station: str = ""
    product_number: str = ""
    capacity_ml: float | None = None
    install_date: str = ""
    last_used_date: str = ""
    hp_drops: int | None = None
    service_drops: int | None = None
    is_refilled: bool = False
    is_printhead: bool = False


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


class ScanJobInfo(BaseModel):
    """Recent eSCL scan job entry from ScannerStatus XML."""

    job_uuid: str
    job_uri: str = ""
    state: str = "Unknown"
    reason: str = ""
    images_completed: int | None = None
    age_seconds: int | None = None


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
    """eSCL flatbed, ADF state, and recent scan job history."""

    scanner_state: str = "Unknown"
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


class DashboardResponse(BaseModel):
    """Aggregated telemetry snapshot auto-fetched on load by /api/dashboard."""

    printer_url: str
    fetched_at: str
    device: DeviceInfo
    status: PrinterStatus
    consumables: list[ConsumableItem]
    usage: UsageMetrics
    scanner: ScannerState
    capabilities: ScannerCapabilities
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
