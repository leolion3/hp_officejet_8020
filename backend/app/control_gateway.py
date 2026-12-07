"""Async, throttled control-plane gateway covering all discovered LEDM & CDM endpoints."""

from __future__ import annotations

import asyncio
import json
import re
from typing import Protocol

import httpx

from app.config import PrinterSettings
from app.control_parsers import (
    build_cancel_job_xml,
    build_copy_defaults_xml,
    build_device_policy_xml,
    build_firmware_config_xml,
    build_internal_print_xml,
    build_net_apps_xml,
    build_print_defaults_xml,
    build_product_action_xml,
    build_tray_update_xml,
    build_walkup_destination_xml,
    parse_adapters,
    parse_calibration_state,
    parse_copy_defaults,
    parse_device_policy,
    parse_event_logs,
    parse_firmware_control,
    parse_internal_print_types,
    parse_local_jobs,
    parse_net_apps,
    parse_oobe_stages,
    parse_print_defaults,
    parse_security_tls,
    parse_telemetry_categories,
    parse_tray_status,
    parse_walkup_destinations,
)
from app.control_schemas import (
    ActionResult,
    CdmTelemetryResponse,
    ControlSnapshotResponse,
    CopyDefaults,
    DevicePolicy,
    FirmwareControlInfo,
    NetAppsConfig,
    PrintDefaults,
    TrayUpdateRequest,
    WalkupCreateRequest,
)
from app.exceptions import PrinterGatewayError, PrinterValidationError

_ALLOWED_INTERNAL_JOBS = frozenset({
    "cleaningPage", "cleaningPageLevel2", "cleaningPageLevel3", "cleaningVerificationPage",
    "ribSmearCleaningPage", "pqDiagnosticsPage", "diagnosticsPage", "configurationPage",
    "extendedConfigurationPage", "networkSummary", "networkDiagnosticPage", "wirelessNetworkPage",
    "eventLogReport", "demoPage", "wifiDirectGuide", "scantoComputerReport",
    "webAccessReport", "webServicesInfoPage",
})
_ALLOWED_CDM_CATEGORIES = frozenset({"supply", "wifiNetwork", "fwUpdate", "jobError", "printHead", "systemError"})
_ALLOWED_RESET_BOOT = frozenset({"none", "partial", "semi"})
_ALLOWED_FACTORY_MODES = frozenset({"network", "all"})
_SAFE_UUID_RE = re.compile(r"^[A-Za-z0-9._-]+$")


class PrinterControlGateway(Protocol):
    """Public contract consumed by control_routes.py."""

    async def fetch_control_snapshot(self) -> ControlSnapshotResponse: ...
    async def run_internal_print(self, job_type: str) -> ActionResult: ...
    async def trigger_calibration(self) -> ActionResult: ...
    async def power_cycle(self) -> ActionResult: ...
    async def reset_on_next_boot(self, mode: str) -> ActionResult: ...
    async def factory_reset(self, mode: str) -> ActionResult: ...
    async def update_tray(self, req: TrayUpdateRequest) -> ActionResult: ...
    async def update_print_defaults(self, cfg: PrintDefaults) -> ActionResult: ...
    async def update_copy_defaults(self, cfg: CopyDefaults) -> ActionResult: ...
    async def update_device_policy(self, policy: DevicePolicy) -> ActionResult: ...
    async def update_net_apps(self, cfg: NetAppsConfig) -> ActionResult: ...
    async def update_firmware_config(self, cfg: FirmwareControlInfo) -> ActionResult: ...
    async def cancel_job(self, job_id: str) -> ActionResult: ...
    async def create_walkup_destination(self, req: WalkupCreateRequest) -> ActionResult: ...
    async def delete_walkup_destination(self, uuid: str) -> ActionResult: ...
    async def fetch_cdm_telemetry(self, category: str) -> CdmTelemetryResponse: ...


class HpControlGateway:
    """Stateless async LEDM + CDM controller sharing the app HTTP pool and semaphore."""

    def __init__(
        self,
        settings: PrinterSettings,
        client: httpx.AsyncClient,
        throttle: asyncio.Semaphore,
    ) -> None:
        self._settings = settings
        self._client = client
        self._throttle = throttle

    async def fetch_control_snapshot(self) -> ControlSnapshotResponse:
        """Fetch all tray, print/copy, network, TLS, firmware, job, log, and OOBE endpoints.

        Hoare Triple:
            {P}: Printer reachable at configured base_url.
            C:   Issue throttled concurrent GETs across all 22 control-plane resources.
            {Q}: Returns ControlSnapshotResponse with parsed structures and any path errors.
        """
        paths = self._snapshot_paths()
        results = await asyncio.gather(*(self._get_optional(p) for p in paths))
        bodies = {p: body for p, (body, _) in zip(paths, results)}
        errors = [err for _, err in results if err is not None]
        return self._assemble_snapshot(bodies, errors)

    async def run_internal_print(self, job_type: str) -> ActionResult:
        """Trigger a built-in cleaning, calibration check, or diagnostic report page."""
        if job_type not in _ALLOWED_INTERNAL_JOBS:
            raise PrinterValidationError(f"Unsupported internal job type: {job_type}")
        return await self._write("POST", "/DevMgmt/InternalPrintDyn.xml", build_internal_print_xml(job_type), f"Triggered {job_type}")

    async def trigger_calibration(self) -> ActionResult:
        """Start an automated printhead calibration/alignment session."""
        return await self._write("POST", "/Calibration/Session", b"", "Calibration session started")

    async def power_cycle(self) -> ActionResult:
        """Reboot the printer cleanly via /ProductActions/PowerCycle."""
        return await self._write("PUT", "/ProductActions/PowerCycle", b"", "Power cycle requested")

    async def reset_on_next_boot(self, mode: str) -> ActionResult:
        """Configure partial/semi/none NVRAM reset on next boot."""
        if mode not in _ALLOWED_RESET_BOOT:
            raise PrinterValidationError("Mode must be one of: none, partial, semi.")
        body = build_product_action_xml("ResetOnNextBoot", mode)
        return await self._write("PUT", "/ProductActions/ResetOnNextBoot", body, f"Reset on next boot set to '{mode}'")

    async def factory_reset(self, mode: str) -> ActionResult:
        """Trigger network or full factory defaults reset."""
        if mode not in _ALLOWED_FACTORY_MODES:
            raise PrinterValidationError("Factory reset mode must be 'network' or 'all'.")
        body = build_product_action_xml("FactoryDefaultToReset", mode)
        return await self._write("PUT", "/ProductActions/FactoryDefaults", body, f"Factory reset ({mode}) initiated")

    async def update_tray(self, req: TrayUpdateRequest) -> ActionResult:
        """Update Tray1 configured paper size, type, and lock state."""
        return await self._write("PUT", "/DevMgmt/MediaHandlingDyn.xml", build_tray_update_xml(req), "Tray1 configuration saved")

    async def update_print_defaults(self, cfg: PrintDefaults) -> ActionResult:
        """Persist device-level print defaults."""
        return await self._write("PUT", "/DevMgmt/PrintConfigDyn.xml", build_print_defaults_xml(cfg), "Print defaults updated")

    async def update_copy_defaults(self, cfg: CopyDefaults) -> ActionResult:
        """Persist photocopy defaults."""
        return await self._write("PUT", "/Copy/CopyConfigDyn.xml", build_copy_defaults_xml(cfg), "Copy defaults updated")

    async def update_device_policy(self, policy: DevicePolicy) -> ActionResult:
        """Update power/panel settings and supply chip/anti-theft policy."""
        prod_xml, supply_xml = build_device_policy_xml(policy)
        await self._write("PUT", "/DevMgmt/ProductConfigDyn.xml", prod_xml, "Product settings saved")
        return await self._write("PUT", "/DevMgmt/ConsumableConfigDyn.xml", supply_xml, "Device & supply policy updated")

    async def update_net_apps(self, cfg: NetAppsConfig) -> ActionResult:
        """Update network protocols, hostname, and eSCL scanner service."""
        net_xml, io_xml, escl_xml = build_net_apps_xml(cfg)
        await self._write("PUT", "/DevMgmt/NetAppsDyn.xml", net_xml, "NetApps saved")
        if cfg.hostname.strip():
            await self._write("PUT", "/IoMgmt/IoConfig.xml", io_xml, "Hostname saved")
        return await self._write("PUT", "/eSCL/eSCLConfig", escl_xml, "Network services & eSCL updated")

    async def update_firmware_config(self, cfg: FirmwareControlInfo) -> ActionResult:
        """Update firmware auto-check, auto-update, and update-lock flags."""
        web_xml, job_xml = build_firmware_config_xml(cfg)
        await self._write("PUT", "/FirmwareUpdate/WebFWUpdate/Config", web_xml, "WebFWUpdate saved")
        return await self._write("PUT", "/FirmwareUpdate/FWUpdateJob/Config", job_xml, "Firmware update locks saved")

    async def cancel_job(self, job_id: str) -> ActionResult:
        """Cancel an active job in /Jobs/JobList/{job_id}."""
        if not job_id.isdigit():
            raise PrinterValidationError("Job ID must be numeric.")
        return await self._write("PUT", f"/Jobs/JobList/{job_id}", build_cancel_job_xml(), f"Job #{job_id} canceled")

    async def create_walkup_destination(self, req: WalkupCreateRequest) -> ActionResult:
        """Register a Walk-Up Scan-to-Computer target on the printer touchscreen."""
        xml = build_walkup_destination_xml(req)
        return await self._write("POST", "/WalkupScanToComp/WalkupScanToCompDestinations", xml, f"Registered '{req.name}'")

    async def delete_walkup_destination(self, uuid: str) -> ActionResult:
        """Remove a Walk-Up Scan-to-Computer destination by UUID."""
        if not uuid or not _SAFE_UUID_RE.fullmatch(uuid) or ".." in uuid:
            raise PrinterValidationError("Invalid destination UUID.")
        return await self._write("DELETE", f"/WalkupScanToComp/WalkupScanToCompDestinations/{uuid}", None, "Destination removed")

    async def fetch_cdm_telemetry(self, category: str) -> CdmTelemetryResponse:
        """Fetch structured JSON history from /cdm/telemetry/v1/eventing/events/{category}."""
        if category not in _ALLOWED_CDM_CATEGORIES:
            raise PrinterValidationError(f"Unknown telemetry category: {category}")
        raw, err = await self._get_optional(f"/cdm/telemetry/v1/eventing/events/{category}")
        if err:
            raise PrinterGatewayError(err)
        try:
            data = json.loads(raw) if raw else {}
        except json.JSONDecodeError as exc:
            raise PrinterGatewayError(f"Printer returned invalid JSON for telemetry '{category}'.") from exc
        raw_events = data.get("events", []) if isinstance(data, dict) else []
        events = list(reversed(raw_events))[:80] if isinstance(raw_events, list) else []
        return CdmTelemetryResponse(category=category, count=len(events), events=events)

    def _snapshot_paths(self) -> tuple[str, ...]:
        return (
            "/Calibration/State",
            "/DevMgmt/InternalPrintCap.xml",
            "/DevMgmt/MediaHandlingDyn.xml",
            "/DevMgmt/MediaHandlingCap.xml",
            "/DevMgmt/PrintConfigDyn.xml",
            "/Copy/CopyConfigDyn.xml",
            "/DevMgmt/ProductConfigDyn.xml",
            "/DevMgmt/ConsumableConfigDyn.xml",
            "/IoMgmt/Adapters",
            "/IoMgmt/Adapters/Eth0/Protocols",
            "/IoMgmt/Adapters/Eth0/NetworkStats",
            "/IoMgmt/Adapters/Wifi0/NetworkStats",
            "/IoMgmt/Adapters/Wifi0/WPS/Pin",
            "/IoMgmt/Adapters/Wifi1/Profiles/Active",
            "/DevMgmt/NetAppsDyn.xml",
            "/IoMgmt/IoConfig.xml",
            "/eSCL/eSCLConfig",
            "/DevMgmt/SecurityDyn.xml",
            "/DevMgmt/SecurityCap.xml",
            "/cdm/tlsConfig/v1/protocols",
            "/cdm/tlsConfig/v1/ciphers",
            "/FirmwareUpdate/FirmwareUpdateDyn.xml",
            "/FirmwareUpdate/FirmwareMode",
            "/DevMgmt/ProductLogsDyn.xml",
            "/Jobs/JobList",
            "/WalkupScanToComp/WalkupScanToCompDestinations",
            "/WalkupScanToComp/WalkupScanToCompCaps",
            "/OOBE/Status",
            "/cdm/telemetry/v1/eventing/eventCapabilities",
        )

    def _assemble_snapshot(self, b: dict[str, str], errors: list[str]) -> ControlSnapshotResponse:
        dests, shortcuts = parse_walkup_destinations(
            b["/WalkupScanToComp/WalkupScanToCompDestinations"],
            b["/WalkupScanToComp/WalkupScanToCompCaps"],
        )
        cal_state = parse_calibration_state(b["/Calibration/State"])
        return ControlSnapshotResponse(
            calibration_state=cal_state,
            internal_print_jobs=parse_internal_print_types(b["/DevMgmt/InternalPrintCap.xml"]),
            tray=parse_tray_status(b["/DevMgmt/MediaHandlingDyn.xml"], b["/DevMgmt/MediaHandlingCap.xml"]),
            print_defaults=parse_print_defaults(b["/DevMgmt/PrintConfigDyn.xml"]),
            copy_defaults=parse_copy_defaults(b["/Copy/CopyConfigDyn.xml"]),
            device_policy=parse_device_policy(b["/DevMgmt/ProductConfigDyn.xml"], b["/DevMgmt/ConsumableConfigDyn.xml"]),
            adapters=parse_adapters(
                b["/IoMgmt/Adapters"],
                b["/IoMgmt/Adapters/Eth0/Protocols"],
                b["/IoMgmt/Adapters/Eth0/NetworkStats"],
                b["/IoMgmt/Adapters/Wifi0/NetworkStats"],
                b["/IoMgmt/Adapters/Wifi0/WPS/Pin"],
                b["/IoMgmt/Adapters/Wifi1/Profiles/Active"],
            ),
            net_apps=parse_net_apps(b["/DevMgmt/NetAppsDyn.xml"], b["/IoMgmt/IoConfig.xml"], b["/eSCL/eSCLConfig"]),
            security=parse_security_tls(
                b["/DevMgmt/SecurityDyn.xml"], b["/DevMgmt/SecurityCap.xml"],
                b["/cdm/tlsConfig/v1/protocols"], b["/cdm/tlsConfig/v1/ciphers"],
            ),
            firmware=parse_firmware_control(b["/FirmwareUpdate/FirmwareUpdateDyn.xml"], b["/FirmwareUpdate/FirmwareMode"]),
            event_logs=parse_event_logs(b["/DevMgmt/ProductLogsDyn.xml"]),
            jobs=parse_local_jobs(b["/Jobs/JobList"]),
            walkup_destinations=dests,
            walkup_shortcuts=shortcuts,
            oobe_stages=parse_oobe_stages(b["/OOBE/Status"]),
            telemetry_categories=parse_telemetry_categories(b["/cdm/telemetry/v1/eventing/eventCapabilities"]),
            errors=errors,
        )

    async def _get_optional(self, path: str) -> tuple[str, str | None]:
        url = f"{self._settings.base_url}{path}"
        try:
            async with self._throttle:
                res = await self._client.get(url, timeout=self._settings.default_timeout_sec)
        except httpx.HTTPError as exc:
            return "", f"{path}: {exc}"
        return (res.text, None) if res.status_code == 200 else ("", f"{path}: HTTP {res.status_code}")

    async def _write(self, method: str, path: str, content: bytes | None, ok_msg: str) -> ActionResult:
        url = f"{self._settings.base_url}{path}"
        headers = {"Content-Type": "text/xml"} if content else {}
        try:
            async with self._throttle:
                res = await self._client.request(method, url, content=content, headers=headers, timeout=15.0)
        except httpx.HTTPError as exc:
            raise PrinterGatewayError(f"{method} {path} failed: {exc}") from exc
        if res.status_code >= 400:
            raise PrinterGatewayError(f"Printer rejected {method} {path} (HTTP {res.status_code}).")
        return ActionResult(ok=True, message=ok_msg, http_status=res.status_code)
    