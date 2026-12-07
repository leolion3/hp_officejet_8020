"""Production FastAPI application factory, Web API, SSE stream, and OS-native IPP/eSCL proxy."""

from __future__ import annotations
import base64
import json
import re
from urllib.parse import quote

import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import httpx
from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import JSONResponse, Response, StreamingResponse

from app.admin_auth import AdminLockManager, require_admin_access
from app.alert_store import JsonDismissedAlertsStore
from app.auth import HpAdaptiveAuth
from app.config import PrinterSettings, load_settings
from app.docforge import DocForgeClient
from app.duplex_store import DuplexSessionStore
from app.exceptions import (
    DuplexPageMismatchError,
    DuplexSessionNotFoundError,
    FlatbedSessionNotFoundError,
    PrinterGatewayError,
    PrinterValidationError,
)
from app.flatbed_store import FlatbedSessionStore
from app.gateway import HpPrinterGateway, PrinterGateway
from pathlib import Path
from app.ink_store import JsonVirtualInkStore
from app.media import reorganize_pdf
from app.schemas import (
    AdminAuthStatusResponse,
    AdminLockUpdateRequest,
    AdminLoginRequest,
    AlertDismissRequest,
    AlertRestoreRequest,
    ConsumableItem,
    DashboardResponse,
    DeviceInfo,
    DismissedAlertsState,
    DocForgeConfigUpdateRequest,
    DocForgeStatusResponse,
    DocForgeUploadResponse,
    DocForgeWorkspaceResponse,
    DuplexCompleteRequest,
    DuplexSessionInfo,
    FlatbedFinishRequest,
    FlatbedSessionInfo,
    HealthResponse,
    LiveStatusResponse,
    OsDiagnosticsResponse,
    PrintJobOptions,
    PrintJobResponse,
    QuietModeUpdateRequest,
    RawEndpointResponse,
    ScanJobOptions,
    VirtualInkCalibrateRequest,
)
from app.control_gateway import HpControlGateway
from app.control_routes import control_router


def create_app(settings: PrinterSettings | None = None) -> FastAPI:
    """Create and configure the stateless FastAPI service and IPP/eSCL proxy.

    Hoare Triple:
        {P}: settings is None or a validated PrinterSettings instance.
        C:   Configure logging, async httpx pool + semaphore, handlers, and routes.
        {Q}: Returns ready-to-serve FastAPI application.
    """
    resolved = settings or load_settings()
    _configure_logging(resolved.log_level)
    application = FastAPI(
        title="HP Local Control API & IPP Proxy",
        version="2.1.0",
        lifespan=_build_lifespan(resolved),
    )
    application.state.admin_lock = AdminLockManager(
        resolved, Path(resolved.data_dir) / "admin_lock.json"
    )
    application.state.docforge = DocForgeClient(
        resolved, Path(resolved.data_dir) / "docforge.json"
    )
    _register_exception_handlers(application)
    _register_api_routes(application, resolved)
    _register_network_proxy_routes(application)
    application.include_router(control_router)
    return application


def _build_lifespan(settings: PrinterSettings):
    @asynccontextmanager
    async def _lifespan(application: FastAPI) -> AsyncIterator[None]:
        client = _create_http_client(settings)
        throttle = asyncio.Semaphore(settings.printer_max_concurrency)
        ink_store = JsonVirtualInkStore(Path(settings.data_dir) / "virtual_ink.json")
        alert_store = JsonDismissedAlertsStore(Path(settings.data_dir) / "dismissed_alerts.json")
        duplex_store = DuplexSessionStore()
        flatbed_store = FlatbedSessionStore()
        application.state.gateway = HpPrinterGateway(
            settings, client, throttle, ink_store, duplex_store, flatbed_store, alert_store
        )
        application.state.control_gateway = HpControlGateway(settings, client, throttle)
        try:
            yield
        finally:
            await client.aclose()

    return _lifespan


def _register_exception_handlers(application: FastAPI) -> None:
    @application.exception_handler(PrinterGatewayError)
    async def _handle_gateway_error(_: Request, exc: PrinterGatewayError) -> JSONResponse:
        return JSONResponse(status_code=502, content={"detail": str(exc)})

    @application.exception_handler(PrinterValidationError)
    async def _handle_validation_error(_: Request, exc: PrinterValidationError) -> JSONResponse:
        return JSONResponse(status_code=400, content={"detail": str(exc)})

    @application.exception_handler(DuplexSessionNotFoundError)
    async def _handle_duplex_missing(_: Request, exc: DuplexSessionNotFoundError) -> JSONResponse:
        return JSONResponse(status_code=404, content={"detail": str(exc)})

    @application.exception_handler(FlatbedSessionNotFoundError)
    async def _handle_flatbed_missing(_: Request, exc: FlatbedSessionNotFoundError) -> JSONResponse:
        return JSONResponse(status_code=404, content={"detail": str(exc)})

    @application.exception_handler(DuplexPageMismatchError)
    async def _handle_duplex_mismatch(_: Request, exc: DuplexPageMismatchError) -> JSONResponse:
        return JSONResponse(
            status_code=409,
            content={
                "detail": str(exc),
                "code": "duplex_page_mismatch",
                "session_id": exc.session_id,
                "odd_page_count": exc.odd_page_count,
                "even_page_count": exc.even_page_count,
            },
        )


def _register_api_routes(application: FastAPI, settings: PrinterSettings) -> None:

    @application.get("/api/auth/status", response_model=AdminAuthStatusResponse)
    async def get_admin_auth_status(request: Request) -> AdminAuthStatusResponse:
        status = _resolve_admin_lock(request).get_status(request)
        return AdminAuthStatusResponse(**status.__dict__)

    @application.post("/api/auth/login", response_model=AdminAuthStatusResponse)
    async def admin_login(
        request: Request, response: Response, payload: AdminLoginRequest
    ) -> AdminAuthStatusResponse:
        manager = _resolve_admin_lock(request)
        if not manager.credentials_configured:
            raise PrinterValidationError("PRINTER_PASSWORD is not configured in .env.")
        if not manager.verify_credentials(payload.username, payload.password):
            raise HTTPException(status_code=401, detail="Invalid admin username or password.")
        manager.set_session_cookie(request, response)
        return AdminAuthStatusResponse(
            lock_enabled=manager.lock_enabled,
            authenticated=True,
            credentials_configured=manager.credentials_configured,
            username_hint=manager.username_hint,
        )

    @application.post("/api/auth/logout", response_model=AdminAuthStatusResponse)
    async def admin_logout(request: Request, response: Response) -> AdminAuthStatusResponse:
        manager = _resolve_admin_lock(request)
        manager.clear_session_cookie(response)
        return AdminAuthStatusResponse(
            lock_enabled=manager.lock_enabled,
            authenticated=not manager.lock_enabled,
            credentials_configured=manager.credentials_configured,
            username_hint=manager.username_hint,
        )

    @application.put(
        "/api/auth/lock",
        response_model=AdminAuthStatusResponse,
        dependencies=[Depends(require_admin_access)],
    )
    async def update_admin_lock(
        request: Request, response: Response, payload: AdminLockUpdateRequest
    ) -> AdminAuthStatusResponse:
        manager = _resolve_admin_lock(request)
        enabled = await manager.set_lock_enabled(payload.enabled)
        if enabled:
            manager.set_session_cookie(request, response)
        else:
            manager.clear_session_cookie(response)
        return AdminAuthStatusResponse(
            lock_enabled=enabled,
            authenticated=True,
            credentials_configured=manager.credentials_configured,
            username_hint=manager.username_hint,
        )

    @application.put(
        "/api/ink/virtual/{station}",
        response_model=list[ConsumableItem],
        dependencies=[Depends(require_admin_access)],
    )
    async def calibrate_virtual_ink(
        request: Request, station: str, payload: VirtualInkCalibrateRequest
    ) -> list[ConsumableItem]:
        return await _resolve_gateway(request).calibrate_virtual_ink(station, payload)

    @application.delete(
        "/api/ink/virtual/{station}",
        response_model=list[ConsumableItem],
        dependencies=[Depends(require_admin_access)],
    )
    async def clear_virtual_ink(request: Request, station: str) -> list[ConsumableItem]:
        return await _resolve_gateway(request).clear_virtual_ink(station)
    
    @application.get("/api/health/live", response_model=HealthResponse)
    async def liveness() -> HealthResponse:
        return HealthResponse(status="ok")

    @application.get("/api/health/ready", response_model=HealthResponse)
    async def readiness(request: Request) -> HealthResponse:
        reachable = await _resolve_gateway(request).check_connectivity()
        return HealthResponse(status="ready" if reachable else "degraded", printer_reachable=reachable)

    @application.get("/api/dashboard", response_model=DashboardResponse)
    async def get_dashboard(request: Request) -> DashboardResponse:
        dash = await _resolve_gateway(request).fetch_dashboard()
        manager = _resolve_admin_lock(request)
        if manager.lock_enabled and not manager.is_request_authenticated(request):
            return dash.model_copy(update={"raw_snapshots": {}})
        return dash

    @application.get("/api/alerts/dismissed", response_model=DismissedAlertsState)
    async def get_dismissed_alerts(request: Request) -> DismissedAlertsState:
        return await _resolve_gateway(request).get_dismissed_alerts()

    @application.post("/api/alerts/dismiss", response_model=DismissedAlertsState)
    async def dismiss_alert(request: Request, payload: AlertDismissRequest) -> DismissedAlertsState:
        return await _resolve_gateway(request).dismiss_alert(payload.kind, payload.key)

    @application.post("/api/alerts/restore", response_model=DismissedAlertsState)
    async def restore_alerts(request: Request, payload: AlertRestoreRequest) -> DismissedAlertsState:
        return await _resolve_gateway(request).restore_alerts(payload.kind, payload.key)

    @application.get("/api/os/diagnostics", response_model=OsDiagnosticsResponse)
    async def diagnose_os_integration(request: Request) -> OsDiagnosticsResponse:
        public_host, public_scheme = _extract_public_origin(request)
        return await _resolve_gateway(request).diagnose_os_integration(public_host, public_scheme)

    @application.get("/api/docforge/status", response_model=DocForgeStatusResponse)
    async def get_docforge_status(request: Request) -> DocForgeStatusResponse:
        return await _resolve_docforge(request).get_status()

    @application.put(
        "/api/docforge/config",
        response_model=DocForgeStatusResponse,
        dependencies=[Depends(require_admin_access)],
    )
    async def update_docforge_config(
        request: Request, payload: DocForgeConfigUpdateRequest
    ) -> DocForgeStatusResponse:
        return await _resolve_docforge(request).update_config(payload)

    @application.get("/api/docforge/workspace", response_model=DocForgeWorkspaceResponse)
    async def get_docforge_workspace(request: Request) -> DocForgeWorkspaceResponse:
        return await _resolve_docforge(request).list_workspace()

    @application.get("/api/docforge/documents/{doc_id}/pdf")
    async def get_docforge_document_pdf(request: Request, doc_id: str) -> Response:
        pdf_bytes, stem = await _resolve_docforge(request).fetch_document_pdf(doc_id)
        headers = {"Content-Disposition": _build_content_disposition(stem, "pdf")}
        return Response(content=pdf_bytes, media_type="application/pdf", headers=headers)

    @application.post("/api/docforge/upload-scan", response_model=DocForgeUploadResponse)
    async def upload_scan_to_docforge(
        request: Request,
        file: UploadFile = File(...),
        title: str = Form(""),
        project_id: str = Form(""),
        folder_id: str = Form(""),
        category_id: str = Form(""),
        tags: str = Form("[]"),
        source: str = Form("scanner"),
        page_count: int | None = Form(default=None),
    ) -> DocForgeUploadResponse:
        payload = await file.read(settings.max_upload_bytes + 1)
        if not payload or len(payload) > settings.max_upload_bytes:
            raise PrinterValidationError("Scan file must be non-empty and within configured size limit.")
        parsed_tags = _parse_tag_list(tags)
        return await _resolve_docforge(request).upload_scan(
            payload=payload,
            filename=file.filename or "scan.pdf",
            content_type=file.content_type or "application/pdf",
            title=title,
            project_id=project_id.strip() or None,
            folder_id=folder_id.strip() or None,
            category_id=category_id.strip() or None,
            tags=parsed_tags,
            source=source.strip() or "scanner",
            page_count=page_count,
        )

    @application.get("/api/status/live", response_model=LiveStatusResponse)
    async def get_live_status(request: Request) -> LiveStatusResponse:
        return await _resolve_gateway(request).fetch_live_status()

    @application.get("/api/status/stream")
    async def stream_live_status(request: Request) -> StreamingResponse:
        """Push synchronous print/scan status events via Server-Sent Events."""
        gateway = _resolve_gateway(request)
        headers = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
        return StreamingResponse(_sse_status_generator(request, gateway), media_type="text/event-stream", headers=headers)

    @application.put(
        "/api/settings/quiet-mode",
        response_model=DeviceInfo,
        dependencies=[Depends(require_admin_access)],
    )
    async def update_quiet_mode(request: Request, payload: QuietModeUpdateRequest) -> DeviceInfo:
        return await _resolve_gateway(request).set_quiet_mode(payload)

    @application.get("/api/printer-icon")
    async def get_printer_icon(request: Request) -> Response:
        data, content_type = await _resolve_gateway(request).fetch_printer_icon()
        return Response(content=data, media_type=content_type, headers={"Cache-Control": "max-age=86400"})

    @application.post("/api/scan")
    async def trigger_scan(
        request: Request,
        source: str = Form("Platen"),
        color_mode: str = Form("RGB24"),
        dpi: int = Form(300),
        doc_format: str = Form("application/pdf"),
        intent: str = Form("Document"),
        content_type: str = Form("TextAndPhoto"),
        brightness: int = Form(1000),
        contrast: int = Form(1000),
        threshold: int = Form(128),
        x_offset: int = Form(0),
        y_offset: int = Form(0),
        width: int = Form(2480),
        height: int = Form(3508),
        edge_detection: bool = Form(False),
        multi_page: bool = Form(True),
        filename: str = Form(""),
    ) -> Response:
        options = ScanJobOptions(
            source=source, color_mode=color_mode, dpi=dpi, doc_format=doc_format,
            intent=intent, content_type=content_type, brightness=brightness,
            contrast=contrast, threshold=threshold, x_offset=x_offset,
            y_offset=y_offset, width=width, height=height,
            edge_detection=edge_detection, multi_page=multi_page,
            filename=filename,
        )
        gateway = _resolve_gateway(request)
        if options.source == "Feeder" and not options.multi_page:
            return await _build_separate_scan_stream(gateway, options)
        data, mime, ext = await gateway.execute_scan(options)
        headers = {"Content-Disposition": _build_content_disposition(options.filename, ext)}
        return Response(content=data, media_type=mime, headers=headers)

    @application.get("/api/scan/duplex/active", response_model=DuplexSessionInfo | None)
    async def get_active_duplex_scan(request: Request) -> DuplexSessionInfo | None:
        return await _resolve_gateway(request).get_active_duplex_session()

    @application.post("/api/scan/duplex/start", response_model=DuplexSessionInfo)
    async def start_duplex_scan(
        request: Request,
        color_mode: str = Form("RGB24"),
        dpi: int = Form(300),
        intent: str = Form("Document"),
        content_type: str = Form("TextAndPhoto"),
        brightness: int = Form(1000),
        contrast: int = Form(1000),
        threshold: int = Form(128),
        x_offset: int = Form(0),
        y_offset: int = Form(0),
        width: int = Form(2480),
        height: int = Form(3508),
        edge_detection: bool = Form(False),
        filename: str = Form(""),
    ) -> DuplexSessionInfo:
        options = ScanJobOptions(
            source="Feeder",
            color_mode=color_mode,
            dpi=dpi,
            doc_format="application/pdf",
            intent=intent,
            content_type=content_type,
            brightness=brightness,
            contrast=contrast,
            threshold=threshold,
            x_offset=x_offset,
            y_offset=y_offset,
            width=width,
            height=height,
            edge_detection=edge_detection,
            multi_page=True,
            filename=filename,
        )
        return await _resolve_gateway(request).start_duplex_scan(options)

    @application.post("/api/scan/duplex/{session_id}/complete")
    async def complete_duplex_scan(
        request: Request,
        session_id: str,
        payload: DuplexCompleteRequest,
    ) -> Response:
        data, mime, ext, resolved_name, total_pages = await _resolve_gateway(
            request
        ).complete_duplex_scan(session_id, payload)
        headers = {
            "Content-Disposition": _build_content_disposition(resolved_name, ext),
            "X-Duplex-Total-Pages": str(total_pages),
        }
        return Response(content=data, media_type=mime, headers=headers)

    @application.post("/api/scan/duplex/{session_id}/odd-only")
    async def download_duplex_odd_only(
        request: Request,
        session_id: str,
        filename: str | None = Query(default=None, max_length=120),
    ) -> Response:
        data, mime, ext, resolved_name, total_pages = await _resolve_gateway(
            request
        ).download_duplex_odd_only(session_id, filename)
        headers = {
            "Content-Disposition": _build_content_disposition(resolved_name, ext),
            "X-Duplex-Total-Pages": str(total_pages),
        }
        return Response(content=data, media_type=mime, headers=headers)

    @application.delete("/api/scan/duplex/{session_id}")
    async def cancel_duplex_scan(request: Request, session_id: str) -> dict[str, bool]:
        cancelled = await _resolve_gateway(request).cancel_duplex_scan(session_id)
        return {"cancelled": cancelled}

    @application.get("/api/scan/flatbed/active", response_model=FlatbedSessionInfo | None)
    async def get_active_flatbed_scan(request: Request) -> FlatbedSessionInfo | None:
        return await _resolve_gateway(request).get_active_flatbed_session()

    @application.post("/api/scan/flatbed/start", response_model=FlatbedSessionInfo)
    async def start_flatbed_scan(
        request: Request,
        color_mode: str = Form("RGB24"),
        dpi: int = Form(300),
        doc_format: str = Form("application/pdf"),
        intent: str = Form("Document"),
        content_type: str = Form("TextAndPhoto"),
        brightness: int = Form(1000),
        contrast: int = Form(1000),
        threshold: int = Form(128),
        x_offset: int = Form(0),
        y_offset: int = Form(0),
        width: int = Form(2480),
        height: int = Form(3508),
        edge_detection: bool = Form(False),
        filename: str = Form(""),
    ) -> FlatbedSessionInfo:
        options = ScanJobOptions(
            source="Platen",
            color_mode=color_mode,
            dpi=dpi,
            doc_format=doc_format,
            intent=intent,
            content_type=content_type,
            brightness=brightness,
            contrast=contrast,
            threshold=threshold,
            x_offset=x_offset,
            y_offset=y_offset,
            width=width,
            height=height,
            edge_detection=edge_detection,
            multi_page=True,
            filename=filename,
        )
        return await _resolve_gateway(request).start_flatbed_session(options)

    @application.post("/api/scan/flatbed/{session_id}/next", response_model=FlatbedSessionInfo)
    async def add_flatbed_page(request: Request, session_id: str) -> FlatbedSessionInfo:
        return await _resolve_gateway(request).add_flatbed_page(session_id)

    @application.delete("/api/scan/flatbed/{session_id}/last", response_model=FlatbedSessionInfo | None)
    async def remove_last_flatbed_page(request: Request, session_id: str) -> FlatbedSessionInfo | None:
        return await _resolve_gateway(request).remove_last_flatbed_page(session_id)

    @application.post("/api/scan/flatbed/{session_id}/finish")
    async def finish_flatbed_scan(
        request: Request,
        session_id: str,
        payload: FlatbedFinishRequest,
    ) -> Response:
        data, mime, ext, resolved_name, total_pages = await _resolve_gateway(
            request
        ).finish_flatbed_session(session_id, payload)
        headers = {
            "Content-Disposition": _build_content_disposition(resolved_name, ext),
            "X-Scan-Total-Pages": str(total_pages),
        }
        return Response(content=data, media_type=mime, headers=headers)

    @application.delete("/api/scan/flatbed/{session_id}")
    async def cancel_flatbed_scan(request: Request, session_id: str) -> dict[str, bool]:
        cancelled = await _resolve_gateway(request).cancel_flatbed_session(session_id)
        return {"cancelled": cancelled}

    @application.post("/api/pdf/reorganize")
    async def reorganize_scanned_pdf(
        file: UploadFile = File(...),
        operations: str = Form(...),
        filename: str = Form(""),
    ) -> Response:
        payload = await file.read(settings.max_upload_bytes + 1)
        if not payload or len(payload) > settings.max_upload_bytes:
            raise PrinterValidationError("PDF must be non-empty and within configured size limit.")
        parsed_ops = _parse_pdf_reorganize_ops(operations)
        output = await asyncio.to_thread(reorganize_pdf, payload, parsed_ops)
        headers = {
            "Content-Disposition": _build_content_disposition(filename or file.filename or "scan", "pdf"),
            "X-Scan-Total-Pages": str(len(parsed_ops)),
        }
        return Response(content=output, media_type="application/pdf", headers=headers)

    @application.post("/api/print", response_model=PrintJobResponse)
    async def trigger_print(
        request: Request,
        file: UploadFile = File(...),
        copies: int = Form(1),
        media_size: str = Form("iso_a4_210x297mm"),
        media_type: str = Form("stationery"),
        sides: str = Form("one-sided"),
        color_mode: str = Form("color"),
        quality: int = Form(4),
        orientation: int = Form(3),
        scaling: str = Form("auto"),
        page_range: str = Form(""),
    ) -> PrintJobResponse:
        payload = await file.read(settings.max_upload_bytes + 1)
        options = PrintJobOptions(
            copies=copies, media_size=media_size, media_type=media_type,
            sides=sides, color_mode=color_mode, quality=quality,
            orientation=orientation, scaling=scaling, page_range=page_range,
        )
        mime = file.content_type or "application/octet-stream"
        return await _resolve_gateway(request).submit_print_job(file.filename or "document", mime, payload, options)

    @application.get(
        "/api/raw",
        response_model=RawEndpointResponse,
        dependencies=[Depends(require_admin_access)],
    )
    async def inspect_raw(
        request: Request, path: str = Query("/DevMgmt/ProductStatusDyn.xml")
    ) -> RawEndpointResponse:
        return await _resolve_gateway(request).fetch_raw_endpoint(path)


def _register_network_proxy_routes(application: FastAPI) -> None:
    @application.post("/")
    @application.post("/ipp")
    @application.post("/ipp/")
    @application.post("/ipp/print")
    @application.post("/ipp/printer")
    @application.post("/printers/{queue:path}")
    async def ipp_network_proxy(request: Request, queue: str = "") -> Response:
        del queue
        raw_body = await request.body()
        public_host, public_scheme = _extract_public_origin(request)
        status_code, content, content_type = await _resolve_gateway(request).proxy_ipp_request(
            raw_body,
            public_host=public_host,
            public_scheme=public_scheme,
            content_encoding=request.headers.get("content-encoding"),
        )
        return Response(content=content, status_code=status_code, media_type=content_type)

    @application.get("/ipp/{subpath:path}")
    async def ipp_asset_proxy(request: Request, subpath: str) -> Response:
        status_code, content, content_type = await _resolve_gateway(request).proxy_printer_asset(
            f"/ipp/{subpath.lstrip('/')}"
        )
        return Response(content=content, status_code=status_code, media_type=content_type)

    @application.get("/images/{subpath:path}")
    async def images_asset_proxy(request: Request, subpath: str) -> Response:
        status_code, content, content_type = await _resolve_gateway(request).proxy_printer_asset(
            f"/images/{subpath.lstrip('/')}"
        )
        return Response(
            content=content,
            status_code=status_code,
            media_type=content_type,
            headers={"Cache-Control": "max-age=86400"},
        )

    @application.get("/webApps/{subpath:path}")
    async def webapps_asset_proxy(request: Request, subpath: str) -> Response:
        status_code, content, content_type = await _resolve_gateway(request).proxy_printer_asset(
            f"/webApps/{subpath.lstrip('/')}"
        )
        return Response(
            content=content,
            status_code=status_code,
            media_type=content_type,
            headers={"Cache-Control": "max-age=86400"},
        )

    @application.api_route("/eSCL", methods=["GET", "POST", "DELETE"])
    @application.api_route("/eSCL/{subpath:path}", methods=["GET", "POST", "DELETE"])
    async def escl_network_proxy(request: Request, subpath: str = "") -> Response:
        body = await request.body() if request.method == "POST" else None
        public_host, public_scheme = _extract_public_origin(request)
        status_code, content, headers = await _resolve_gateway(request).proxy_escl_request(
            request.method,
            subpath,
            body,
            request.headers.get("content-type"),
            public_host=public_host,
            public_scheme=public_scheme,
        )
        return Response(content=content, status_code=status_code, headers=headers)


def _extract_public_origin(request: Request) -> tuple[str, str]:
    forwarded_host = request.headers.get("x-forwarded-host", "").split(",")[0].strip()
    host = forwarded_host or request.headers.get("host", "").strip() or request.url.netloc
    forwarded_proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
    scheme = forwarded_proto if forwarded_proto in ("http", "https") else request.url.scheme
    return host, scheme


async def _sse_status_generator(request: Request, gateway: PrinterGateway) -> AsyncIterator[str]:
    # Loop invariant: each iteration emits one fresh LiveStatusResponse while client remains connected.
    while not await request.is_disconnected():
        snapshot = await gateway.fetch_live_status()
        yield f"data: {snapshot.model_dump_json()}\n\n"
        await asyncio.sleep(1.5)


def _resolve_gateway(request: Request) -> PrinterGateway:
    return request.app.state.gateway


def _resolve_admin_lock(request: Request) -> AdminLockManager:
    return request.app.state.admin_lock


def _resolve_docforge(request: Request) -> DocForgeClient:
    return request.app.state.docforge


def _parse_tag_list(raw_tags: str) -> list[str]:
    text = raw_tags.strip()
    if not text:
        return []
    try:
        parsed = json.loads(text)
        if isinstance(parsed, list):
            return [str(t).strip() for t in parsed if str(t).strip()]
    except json.JSONDecodeError:
        pass
    return [t.strip() for t in text.split(",") if t.strip()]


def _create_http_client(settings: PrinterSettings) -> httpx.AsyncClient:
    verify = settings.printer_ca_bundle or settings.printer_verify_tls
    auth = _resolve_auth(settings)
    limits = httpx.Limits(
        max_connections=settings.printer_max_connections,
        max_keepalive_connections=min(4, settings.printer_max_connections),
    )
    return httpx.AsyncClient(verify=verify, auth=auth, follow_redirects=True, limits=limits)


def _resolve_auth(settings: PrinterSettings) -> httpx.Auth | None:
    if not settings.has_credentials or settings.printer_password is None:
        return None
    return HpAdaptiveAuth(
        username=settings.printer_username,
        password=settings.printer_password.get_secret_value(),
        mode=settings.printer_auth_mode,
    )


def _configure_logging(level_name: str) -> None:
    level = getattr(logging, level_name.upper(), logging.INFO)
    logging.basicConfig(
        level=level,
        format='{"ts":"%(asctime)s","level":"%(levelname)s","logger":"%(name)s","msg":"%(message)s"}',
    )

_UNSAFE_FILENAME_CHARS = re.compile(r'[<>:"/\\|?*\x00-\x1f\x7f]+')
_KNOWN_SCAN_EXT = re.compile(r"\.(?:pdf|jpe?g|zip)$", re.IGNORECASE)


async def _build_separate_scan_stream(
    gateway: PrinterGateway, options: ScanJobOptions
) -> StreamingResponse:
    stream = gateway.iter_scan_pages(options)
    first_page = await anext(stream)
    stem = _sanitize_scan_stem(options.filename)
    headers = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
    return StreamingResponse(
        _ndjson_scan_generator(first_page, stream, stem),
        media_type="application/x-ndjson",
        headers=headers,
    )


async def _ndjson_scan_generator(
    first_page: tuple[int, bytes, str, str],
    stream: AsyncIterator[tuple[int, bytes, str, str]],
    stem: str,
) -> AsyncIterator[str]:
    try:
        yield _encode_scan_page_line(first_page, stem)
        # Loop invariant: each yielded line is a complete self-contained NDJSON file payload.
        async for page_item in stream:
            yield _encode_scan_page_line(page_item, stem)
    except PrinterGatewayError as exc:
        yield json.dumps({"error": str(exc)}) + "\n"
    finally:
        await stream.aclose()


def _encode_scan_page_line(page_item: tuple[int, bytes, str, str], stem: str) -> str:
    page_num, data, mime, ext = page_item
    payload = {
        "page": page_num,
        "filename": f"{stem}-{page_num:02d}.{ext}",
        "content_type": mime,
        "data": base64.b64encode(data).decode("ascii"),
    }
    return json.dumps(payload) + "\n"


def _build_content_disposition(raw_name: str, ext: str) -> str:
    stem = _sanitize_scan_stem(raw_name)
    utf8_name = f"{stem}.{ext}"
    ascii_stem = _to_ascii_stem(stem)
    encoded = quote(utf8_name, safe="")
    return f'attachment; filename="{ascii_stem}.{ext}"; filename*=UTF-8\'\'{encoded}'


def _sanitize_scan_stem(raw_name: str) -> str:
    cleaned = _UNSAFE_FILENAME_CHARS.sub(" ", raw_name).strip()
    cleaned = _KNOWN_SCAN_EXT.sub("", cleaned).strip(" .")
    cleaned = re.sub(r"\s+", " ", cleaned)[:100].strip(" .")
    return cleaned or "scan"


def _to_ascii_stem(stem: str) -> str:
    ascii_only = "".join(ch if 32 <= ord(ch) < 127 and ch not in '";\\' else "_" for ch in stem)
    return ascii_only.strip(" ._") or "scan"


def _parse_pdf_reorganize_ops(raw_json: str) -> list[tuple[int, int]]:
    try:
        items = json.loads(raw_json)
    except json.JSONDecodeError as exc:
        raise PrinterValidationError("Invalid JSON in operations payload.") from exc
    if not isinstance(items, list) or not items:
        raise PrinterValidationError("At least one page operation is required.")
    ops: list[tuple[int, int]] = []
    for item in items:
        if not isinstance(item, dict) or not isinstance(item.get("page_index"), int):
            raise PrinterValidationError("Each operation must include an integer 'page_index'.")
        raw_rot = item.get("rotation", 0)
        if not isinstance(raw_rot, int):
            raise PrinterValidationError("Page rotation must be an integer.")
        ops.append((item["page_index"], raw_rot % 360))
    return ops

app = create_app()
