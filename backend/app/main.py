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
from fastapi import FastAPI, File, Form, Query, Request, UploadFile
from fastapi.responses import JSONResponse, Response, StreamingResponse

from app.auth import HpAdaptiveAuth
from app.config import PrinterSettings, load_settings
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
    ConsumableItem,
    DashboardResponse,
    DeviceInfo,
    DuplexCompleteRequest,
    DuplexSessionInfo,
    FlatbedFinishRequest,
    FlatbedSessionInfo,
    HealthResponse,
    LiveStatusResponse,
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
        duplex_store = DuplexSessionStore()
        flatbed_store = FlatbedSessionStore()
        application.state.gateway = HpPrinterGateway(
            settings, client, throttle, ink_store, duplex_store, flatbed_store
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

    @application.put("/api/ink/virtual/{station}", response_model=list[ConsumableItem])
    async def calibrate_virtual_ink(
        request: Request, station: str, payload: VirtualInkCalibrateRequest
    ) -> list[ConsumableItem]:
        return await _resolve_gateway(request).calibrate_virtual_ink(station, payload)

    @application.delete("/api/ink/virtual/{station}", response_model=list[ConsumableItem])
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
        return await _resolve_gateway(request).fetch_dashboard()

    @application.get("/api/status/live", response_model=LiveStatusResponse)
    async def get_live_status(request: Request) -> LiveStatusResponse:
        return await _resolve_gateway(request).fetch_live_status()

    @application.get("/api/status/stream")
    async def stream_live_status(request: Request) -> StreamingResponse:
        """Push synchronous print/scan status events via Server-Sent Events."""
        gateway = _resolve_gateway(request)
        headers = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
        return StreamingResponse(_sse_status_generator(request, gateway), media_type="text/event-stream", headers=headers)

    @application.put("/api/settings/quiet-mode", response_model=DeviceInfo)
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

    @application.get("/api/raw", response_model=RawEndpointResponse)
    async def inspect_raw(
        request: Request, path: str = Query("/DevMgmt/ProductStatusDyn.xml")
    ) -> RawEndpointResponse:
        return await _resolve_gateway(request).fetch_raw_endpoint(path)


def _register_network_proxy_routes(application: FastAPI) -> None:
    @application.post("/ipp")
    @application.post("/ipp/print")
    @application.post("/ipp/printer")
    async def ipp_network_proxy(request: Request) -> Response:
        raw_body = await request.body()
        status_code, content, content_type = await _resolve_gateway(request).proxy_ipp_request(raw_body)
        return Response(content=content, status_code=status_code, media_type=content_type)

    @application.api_route("/eSCL/{subpath:path}", methods=["GET", "POST", "DELETE"])
    async def escl_network_proxy(request: Request, subpath: str) -> Response:
        body = await request.body() if request.method == "POST" else None
        status_code, content, headers = await _resolve_gateway(request).proxy_escl_request(
            request.method, subpath, body, request.headers.get("content-type")
        )
        return Response(content=content, status_code=status_code, headers=headers)


async def _sse_status_generator(request: Request, gateway: PrinterGateway) -> AsyncIterator[str]:
    # Loop invariant: each iteration emits one fresh LiveStatusResponse while client remains connected.
    while not await request.is_disconnected():
        snapshot = await gateway.fetch_live_status()
        yield f"data: {snapshot.model_dump_json()}\n\n"
        await asyncio.sleep(1.5)


def _resolve_gateway(request: Request) -> PrinterGateway:
    return request.app.state.gateway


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
