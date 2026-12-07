"""FastAPI router exposing full printer maintenance, configuration, network, and telemetry APIs."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request

from app.admin_auth import require_admin_access
from app.control_gateway import PrinterControlGateway
from app.control_schemas import (
    ActionResult,
    CdmTelemetryResponse,
    ControlSnapshotResponse,
    CopyDefaults,
    DevicePolicy,
    FirmwareControlInfo,
    InternalPrintRequest,
    NetAppsConfig,
    PrintDefaults,
    ResetActionRequest,
    TrayUpdateRequest,
    WalkupCreateRequest,
)

control_router = APIRouter(
    prefix="/api/control",
    tags=["control"],
    dependencies=[Depends(require_admin_access)],
)


def _ctrl(request: Request) -> PrinterControlGateway:
    return request.app.state.control_gateway


@control_router.get("/snapshot", response_model=ControlSnapshotResponse)
async def get_control_snapshot(request: Request) -> ControlSnapshotResponse:
    return await _ctrl(request).fetch_control_snapshot()


@control_router.post("/internal-print", response_model=ActionResult)
async def trigger_internal_print(request: Request, body: InternalPrintRequest) -> ActionResult:
    return await _ctrl(request).run_internal_print(body.job_type)


@control_router.post("/calibration", response_model=ActionResult)
async def trigger_calibration(request: Request) -> ActionResult:
    return await _ctrl(request).trigger_calibration()


@control_router.post("/power-cycle", response_model=ActionResult)
async def trigger_power_cycle(request: Request) -> ActionResult:
    return await _ctrl(request).power_cycle()


@control_router.post("/reset-on-boot", response_model=ActionResult)
async def trigger_reset_on_boot(request: Request, body: ResetActionRequest) -> ActionResult:
    return await _ctrl(request).reset_on_next_boot(body.mode)


@control_router.post("/factory-reset", response_model=ActionResult)
async def trigger_factory_reset(request: Request, body: ResetActionRequest) -> ActionResult:
    return await _ctrl(request).factory_reset(body.mode)


@control_router.put("/tray", response_model=ActionResult)
async def save_tray(request: Request, body: TrayUpdateRequest) -> ActionResult:
    return await _ctrl(request).update_tray(body)


@control_router.put("/print-defaults", response_model=ActionResult)
async def save_print_defaults(request: Request, body: PrintDefaults) -> ActionResult:
    return await _ctrl(request).update_print_defaults(body)


@control_router.put("/copy-defaults", response_model=ActionResult)
async def save_copy_defaults(request: Request, body: CopyDefaults) -> ActionResult:
    return await _ctrl(request).update_copy_defaults(body)


@control_router.put("/device-policy", response_model=ActionResult)
async def save_device_policy(request: Request, body: DevicePolicy) -> ActionResult:
    return await _ctrl(request).update_device_policy(body)


@control_router.put("/net-apps", response_model=ActionResult)
async def save_net_apps(request: Request, body: NetAppsConfig) -> ActionResult:
    return await _ctrl(request).update_net_apps(body)


@control_router.put("/firmware", response_model=ActionResult)
async def save_firmware_config(request: Request, body: FirmwareControlInfo) -> ActionResult:
    return await _ctrl(request).update_firmware_config(body)


@control_router.post("/jobs/{job_id}/cancel", response_model=ActionResult)
async def cancel_local_job(request: Request, job_id: str) -> ActionResult:
    return await _ctrl(request).cancel_job(job_id)


@control_router.post("/walkup", response_model=ActionResult)
async def add_walkup_dest(request: Request, body: WalkupCreateRequest) -> ActionResult:
    return await _ctrl(request).create_walkup_destination(body)


@control_router.delete("/walkup/{uuid}", response_model=ActionResult)
async def remove_walkup_dest(request: Request, uuid: str) -> ActionResult:
    return await _ctrl(request).delete_walkup_destination(uuid)


@control_router.get("/telemetry/{category}", response_model=CdmTelemetryResponse)
async def get_cdm_telemetry(request: Request, category: str) -> CdmTelemetryResponse:
    return await _ctrl(request).fetch_cdm_telemetry(category)
