"""Async, stateless, throttled gateway and OS-native IPP/eSCL proxy for HP printers."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
import gzip
import logging
import re
import zlib
from datetime import datetime, timezone
from typing import Literal, Protocol
from urllib.parse import urljoin, urlparse

import httpx

from app.alert_store import JsonDismissedAlertsStore
from app.config import PrinterSettings
from app.duplex_store import DuplexSessionStore
from app.exceptions import (
    DuplexPageMismatchError,
    DuplexSessionNotFoundError,
    FlatbedSessionNotFoundError,
    PrinterGatewayError,
    PrinterValidationError,
)
from app.flatbed_store import FlatbedSessionStore
from app.ipp import (
    build_ipp_get_capabilities,
    build_ipp_get_jobs,
    build_ipp_get_printer_state,
    build_ipp_print_job,
    parse_ipp_capabilities,
    parse_ipp_jobs,
    parse_ipp_printer_state,
    parse_ipp_status,
    rewrite_ipp_printer_uri,
    rewrite_ipp_response_uris,
)
from app.media import assemble_duplex_pdf, prepare_print_document, process_scan_pages, split_pdf_pages
from app.ink_store import (
    VirtualInkBaseline,
    VirtualInkStore,
    apply_virtual_gauges,
    total_channel_drops,
)
from app.protocols import (
    build_escl_scan_xml,
    build_quiet_mode_xml,
    parse_consumables,
    parse_device_info,
    parse_ink_calibration,
    parse_scanner_capabilities,
    parse_scanner_state,
    parse_status,
    parse_supply_system,
    parse_usage,
)
from app.schemas import (
    ConsumableItem,
    DashboardResponse,
    DeviceInfo,
    DismissedAlertsState,
    DuplexCompleteRequest,
    DuplexSessionInfo,
    FlatbedFinishRequest,
    FlatbedSessionInfo,
    IppJobInfo,
    LiveStatusResponse,
    OsDiagnosticsResponse,
    PrintJobOptions,
    PrintJobResponse,
    PrinterStatus,
    QuietModeUpdateRequest,
    RawEndpointResponse,
    ScanJobOptions,
    ScannerState,
    VirtualInkCalibrateRequest,
)

logger = logging.getLogger(__name__)

_ALLOWED_SOURCES = frozenset({"Platen", "Feeder"})
_ALLOWED_COLORS = frozenset({"RGB24", "Grayscale8", "BlackAndWhite1"})
_ALLOWED_FORMATS = frozenset({"application/pdf", "image/jpeg"})
_ALLOWED_INTENTS = frozenset({"Document", "Photo", "Preview", "TextAndGraphic"})
_ALLOWED_CONTENT_TYPES = frozenset({"Photo", "Text", "TextAndPhoto"})
_ACTIVE_SCAN_STATES = frozenset({"Pending", "Processing"})
_MAX_ADF_PAGES = 50


class PrinterGateway(Protocol):
    """Public module boundary consumed by the HTTP API layer."""

    async def calibrate_virtual_ink(
        self, station: str, payload: VirtualInkCalibrateRequest
    ) -> list[ConsumableItem]: ...

    async def clear_virtual_ink(self, station: str) -> list[ConsumableItem]: ...

    async def fetch_dashboard(self) -> DashboardResponse: ...

    async def fetch_live_status(self) -> LiveStatusResponse: ...

    async def set_quiet_mode(self, payload: QuietModeUpdateRequest) -> DeviceInfo: ...

    async def execute_scan(self, options: ScanJobOptions) -> tuple[bytes, str, str]: ...

    def iter_scan_pages(
        self, options: ScanJobOptions
    ) -> AsyncIterator[tuple[int, bytes, str, str]]: ...

    async def start_duplex_scan(self, options: ScanJobOptions) -> DuplexSessionInfo: ...

    async def get_active_duplex_session(self) -> DuplexSessionInfo | None: ...

    async def complete_duplex_scan(
        self, session_id: str, payload: DuplexCompleteRequest
    ) -> tuple[bytes, str, str, str, int]: ...

    async def download_duplex_odd_only(
        self, session_id: str, filename: str | None = None
    ) -> tuple[bytes, str, str, str, int]: ...

    async def cancel_duplex_scan(self, session_id: str) -> bool: ...

    async def start_flatbed_session(self, options: ScanJobOptions) -> FlatbedSessionInfo: ...

    async def get_active_flatbed_session(self) -> FlatbedSessionInfo | None: ...

    async def add_flatbed_page(self, session_id: str) -> FlatbedSessionInfo: ...

    async def remove_last_flatbed_page(self, session_id: str) -> FlatbedSessionInfo | None: ...

    async def finish_flatbed_session(
        self, session_id: str, payload: FlatbedFinishRequest
    ) -> tuple[bytes, str, str, str, int]: ...

    async def cancel_flatbed_session(self, session_id: str) -> bool: ...

    async def submit_print_job(
        self, filename: str, mime_type: str, payload: bytes, options: PrintJobOptions
    ) -> PrintJobResponse: ...

    async def proxy_ipp_request(
        self,
        raw_ipp_body: bytes,
        public_host: str = "",
        public_scheme: str = "http",
        content_encoding: str | None = None,
    ) -> tuple[int, bytes, str]: ...

    async def proxy_printer_asset(self, path: str) -> tuple[int, bytes, str]: ...

    async def proxy_escl_request(
        self,
        method: str,
        subpath: str,
        body: bytes | None,
        content_type: str | None,
        public_host: str = "",
        public_scheme: str = "http",
    ) -> tuple[int, bytes, dict[str, str]]: ...

    async def diagnose_os_integration(
        self, public_host: str = "", public_scheme: str = "http"
    ) -> OsDiagnosticsResponse: ...

    async def get_dismissed_alerts(self) -> DismissedAlertsState: ...

    async def dismiss_alert(
        self, kind: Literal["category", "alert"], key: str
    ) -> DismissedAlertsState: ...

    async def restore_alerts(
        self, kind: Literal["category", "alert"] | None = None, key: str | None = None
    ) -> DismissedAlertsState: ...

    async def fetch_raw_endpoint(self, path: str) -> RawEndpointResponse: ...

    async def fetch_printer_icon(self) -> tuple[bytes, str]: ...

    async def check_connectivity(self) -> bool: ...


class HpPrinterGateway:
    """Stateless async client with connection pooling and concurrency throttling."""

    def __init__(
        self,
        settings: PrinterSettings,
        client: httpx.AsyncClient,
        throttle: asyncio.Semaphore,
        ink_store: VirtualInkStore,
        duplex_store: DuplexSessionStore | None = None,
        flatbed_store: FlatbedSessionStore | None = None,
        alert_store: JsonDismissedAlertsStore | None = None,
    ) -> None:
        self._settings = settings
        self._client = client
        self._throttle = throttle
        self._ink_store = ink_store
        self._duplex_store = duplex_store or DuplexSessionStore()
        self._flatbed_store = flatbed_store or FlatbedSessionStore()
        self._alert_store = alert_store

    async def fetch_dashboard(self) -> DashboardResponse:
        """Auto-fetch all 6 LEDM and eSCL XML resources concurrently with virtual ink baselines.

        Hoare Triple:
            {P}: Gateway configured with valid local printer URLs and ink_store.
            C:   Issue throttled parallel GETs, load virtual baselines & dismissed alerts, merge telemetry.
            {Q}: Returns complete DashboardResponse with extended device/supply telemetry.
        """
        targets = self._dashboard_targets()
        results, baselines, dismissed = await asyncio.gather(
            asyncio.gather(*(self._fetch_optional_text(base, path) for base, path in targets)),
            self._ink_store.load_all(),
            self.get_dismissed_alerts(),
        )
        return self._assemble_dashboard(targets, list(results), baselines, dismissed)

    async def get_dismissed_alerts(self) -> DismissedAlertsState:
        """Return persisted dismissed alert keys and status categories."""
        if self._alert_store is None:
            return DismissedAlertsState()
        return await self._alert_store.load()

    async def dismiss_alert(
        self, kind: Literal["category", "alert"], key: str
    ) -> DismissedAlertsState:
        """Persist dismissal of a single status category or alert key."""
        if self._alert_store is None:
            return DismissedAlertsState()
        return await self._alert_store.dismiss(kind, key)

    async def restore_alerts(
        self, kind: Literal["category", "alert"] | None = None, key: str | None = None
    ) -> DismissedAlertsState:
        """Restore one or all dismissed status categories and alerts."""
        if self._alert_store is None:
            return DismissedAlertsState()
        return await self._alert_store.restore(kind, key)

    async def fetch_live_status(self) -> LiveStatusResponse:
        """Concurrently query IPP print queue, LEDM status, and eSCL scanner status.

        Hoare Triple:
            {P}: Printer reachable over LAN.
            C:   Run IPP Get-Printer-Attributes, IPP Get-Jobs, ProductStatusDyn, and ScannerStatus.
            {Q}: Returns LiveStatusResponse with live print/scan engine states and active jobs.
        """
        ipp_state, ipp_jobs, status_res, scan_res = await asyncio.gather(
            self._query_ipp_state(),
            self._query_ipp_jobs(),
            self._fetch_optional_text(self._settings.base_url, "/DevMgmt/ProductStatusDyn.xml"),
            self._fetch_optional_text(self._settings.escl_base_url, "/eSCL/ScannerStatus"),
        )
        status = parse_status(status_res[0])
        scanner = parse_scanner_state(scan_res[0])
        active_scans = [j for j in scanner.recent_jobs if j.state in _ACTIVE_SCAN_STATES]
        return LiveStatusResponse(
            timestamp=datetime.now(timezone.utc).isoformat(),
            printer_state=ipp_state["state"],
            printer_reasons=ipp_state["reasons"],
            accepting_jobs=ipp_state["accepting_jobs"],
            queued_job_count=ipp_state["queued_job_count"],
            active_print_jobs=ipp_jobs,
            status_categories=status.categories,
            scanner_state=scanner.scanner_state,
            scanner_reasons=scanner.state_reasons,
            scanner_lid_open=_detect_scanner_lid_open(scanner, status, ipp_state["reasons"]),
            adf_state=scanner.adf_state,
            active_scan_jobs=active_scans,
        )

    async def set_quiet_mode(self, payload: QuietModeUpdateRequest) -> DeviceInfo:
        """Write Quiet Print Mode and optional schedule to LEDM ProductConfigDyn.

        Hoare Triple:
            {P}: payload validated by QuietModeUpdateRequest.
            C:   PUT XML to /DevMgmt/ProductConfigDyn.xml and re-read DeviceInfo.
            {Q}: Returns updated DeviceInfo or raises PrinterGatewayError on non-2xx.
        """
        url = f"{self._settings.base_url}/DevMgmt/ProductConfigDyn.xml"
        xml_body = build_quiet_mode_xml(payload)
        response = await self._send_request("PUT", url, xml_body, "text/xml", self._settings.default_timeout_sec)
        if response.status_code not in (200, 204):
            raise PrinterGatewayError(f"Printer rejected Quiet Mode update (HTTP {response.status_code}).")
        updated_xml, _ = await self._fetch_optional_text(self._settings.base_url, "/DevMgmt/ProductConfigDyn.xml")
        return parse_device_info(updated_xml)

    async def execute_scan(self, options: ScanJobOptions) -> tuple[bytes, str, str]:
        """Execute a Platen or combined multi-page ADF scan into a single output file.

        Hoare Triple:
            {P}: options is a ScanJobOptions instance.
            C:   Create eSCL job, fetch 1 page (Platen) or all ADF pages until 404, process output.
            {Q}: Returns (payload_bytes, mime_type, extension) with no dangling printer job.
        """
        self._validate_scan_options(options)
        wire_format = "image/jpeg" if options.edge_detection else options.doc_format
        job_url = await self._create_escl_job(build_escl_scan_xml(options, wire_format))
        pages = await self._collect_and_finalize_pages(job_url, options.source == "Feeder")
        return await asyncio.to_thread(
            process_scan_pages, pages, options.doc_format, options.edge_detection
        )

    async def iter_scan_pages(
        self, options: ScanJobOptions
    ) -> AsyncIterator[tuple[int, bytes, str, str]]:
        """Drain the entire ADF stack and yield each sheet as its own processed file.

        Hoare Triple:
            {P}: options is a ScanJobOptions instance.
            C:   Create one eSCL job, yield (page_num, data, mime, ext) per sheet until 404,
                 and DELETE the job only if interrupted before the feeder is exhausted.
            {Q}: Yields >= 1 processed page tuples; printer scanner job is cleanly closed.
        """
        self._validate_scan_options(options)
        wire_format = "image/jpeg" if options.edge_detection else options.doc_format
        job_url = await self._create_escl_job(build_escl_scan_xml(options, wire_format))
        exhausted = False
        yielded = 0
        try:
            # Loop invariant: yielded equals the number of sheets already delivered to caller.
            for _ in range(_MAX_ADF_PAGES):
                raw_chunk = await self._fetch_next_document(job_url)
                if raw_chunk is None:
                    exhausted = True
                    break
                individual_pages = await asyncio.to_thread(split_pdf_pages, [raw_chunk])
                for single_raw in individual_pages:
                    data, mime, ext = await self._process_single_page(single_raw, options)
                    yielded += 1
                    yield yielded, data, mime, ext
            if yielded == 0:
                raise PrinterGatewayError("Scanner returned no image data (check paper in flatbed/ADF).")
        finally:
            await self._cancel_if_needed(job_url, not exhausted)

    async def start_duplex_scan(self, options: ScanJobOptions) -> DuplexSessionInfo:
        """Execute Pass 1 of a manual double-sided ADF scan and cache odd pages (1, 3, 5, ...).

        Hoare Triple:
            {P}: options specifies valid ADF scan parameters.
            C:   Drain ADF until empty (404), expand any bundled multi-page PDF chunks into
                 individual pages, and cache odd pages in DuplexSessionStore.
            {Q}: Returns DuplexSessionInfo metadata with exact odd page count and session ID.
        """
        normalized = options.model_copy(
            update={"source": "Feeder", "doc_format": "application/pdf", "multi_page": True}
        )
        self._validate_scan_options(normalized)
        wire_format = "image/jpeg" if normalized.edge_detection else "application/pdf"
        job_url = await self._create_escl_job(build_escl_scan_xml(normalized, wire_format))
        raw_odd = await self._collect_and_finalize_pages(job_url, is_feeder=True)
        odd_pages = await asyncio.to_thread(split_pdf_pages, raw_odd)
        session = await self._duplex_store.create(normalized, wire_format, odd_pages)
        return session.to_info()

    async def get_active_duplex_session(self) -> DuplexSessionInfo | None:
        """Return metadata for the most recent unexpired manual duplex session, if any."""
        session = await self._duplex_store.get_latest()
        return session.to_info() if session is not None else None

    async def complete_duplex_scan(
        self, session_id: str, payload: DuplexCompleteRequest
    ) -> tuple[bytes, str, str, str, int]:
        """Execute Pass 2 (even pages), interleave in reading order, and build a single PDF.

        Hoare Triple:
            {P}: session_id references a live DuplexScanSession with >= 1 cached odd page.
            C:   Scan back sides (or reuse cached mismatch pages), split any bundled PDFs into
                 per-page entries, validate counts unless allow_mismatch is True, interleave
                 odd/even pages into one PDF, and clear cache.
            {Q}: Returns (pdf_bytes, "application/pdf", "pdf", filename, total_pages).
        """
        session = await self._duplex_store.get(session_id)
        if session is None:
            raise DuplexSessionNotFoundError(
                "Duplex scan session expired or not found. Start Pass 1 again."
            )
        if payload.use_cached_even:
            if not session.even_pages:
                raise PrinterValidationError("No cached back-side pages available for this session.")
            even_pages = session.even_pages
        else:
            job_url = await self._create_escl_job(
                build_escl_scan_xml(session.options, session.wire_format)
            )
            raw_even = await self._collect_and_finalize_pages(job_url, is_feeder=True)
            even_pages = await asyncio.to_thread(split_pdf_pages, raw_even)
            if len(even_pages) != len(session.odd_pages) and not payload.allow_mismatch:
                await self._duplex_store.set_even_pages(session_id, even_pages)
                raise DuplexPageMismatchError(session_id, len(session.odd_pages), len(even_pages))

        pdf_bytes, total_pages = await asyncio.to_thread(
            assemble_duplex_pdf,
            session.odd_pages,
            even_pages,
            session.options.edge_detection,
            payload.reverse_even,
            payload.rotate_even_180,
        )
        await self._duplex_store.delete(session_id)
        resolved_name = payload.filename if payload.filename is not None else session.options.filename
        return pdf_bytes, "application/pdf", "pdf", resolved_name, total_pages

    async def download_duplex_odd_only(
        self, session_id: str, filename: str | None = None
    ) -> tuple[bytes, str, str, str, int]:
        """Package cached Pass 1 (odd) pages into a PDF and clear the pending duplex session."""
        session = await self._duplex_store.get(session_id)
        if session is None:
            raise DuplexSessionNotFoundError(
                "Duplex scan session expired or not found. Start Pass 1 again."
            )
        pdf_bytes, total_pages = await asyncio.to_thread(
            assemble_duplex_pdf,
            session.odd_pages,
            [],
            session.options.edge_detection,
            False,
            False,
        )
        await self._duplex_store.delete(session_id)
        resolved_name = filename if filename is not None else session.options.filename
        return pdf_bytes, "application/pdf", "pdf", resolved_name, total_pages

    async def cancel_duplex_scan(self, session_id: str) -> bool:
        """Discard a pending manual duplex session and free its cached page buffers."""
        return await self._duplex_store.delete(session_id)

    async def start_flatbed_session(self, options: ScanJobOptions) -> FlatbedSessionInfo:
        """Scan page 1 on the flatbed glass and open a multi-page flatbed session."""
        normalized = options.model_copy(update={"source": "Platen", "multi_page": True})
        self._validate_scan_options(normalized)
        wire_format = "image/jpeg" if normalized.edge_detection else normalized.doc_format
        job_url = await self._create_escl_job(build_escl_scan_xml(normalized, wire_format))
        pages = await self._collect_and_finalize_pages(job_url, is_feeder=False)
        session = await self._flatbed_store.create(normalized, wire_format, pages[0])
        return session.to_info()

    async def get_active_flatbed_session(self) -> FlatbedSessionInfo | None:
        """Return metadata for the most recent unexpired multi-page flatbed session, if any."""
        session = await self._flatbed_store.get_latest()
        return session.to_info() if session is not None else None

    async def add_flatbed_page(self, session_id: str) -> FlatbedSessionInfo:
        """Scan the next flatbed sheet and append it to an active multi-page flatbed session."""
        session = await self._flatbed_store.get(session_id)
        if session is None:
            raise FlatbedSessionNotFoundError(
                "Flatbed multi-page session expired or not found. Start a new scan."
            )
        job_url = await self._create_escl_job(
            build_escl_scan_xml(session.options, session.wire_format)
        )
        pages = await self._collect_and_finalize_pages(job_url, is_feeder=False)
        updated = await self._flatbed_store.append_page(session_id, pages[0])
        if updated is None:
            raise FlatbedSessionNotFoundError("Flatbed multi-page session expired while scanning.")
        return updated.to_info()

    async def remove_last_flatbed_page(self, session_id: str) -> FlatbedSessionInfo | None:
        """Remove the last scanned flatbed page; closes the session if no pages remain."""
        found, updated = await self._flatbed_store.pop_last_page(session_id)
        if not found:
            raise FlatbedSessionNotFoundError("Flatbed multi-page session expired or not found.")
        return updated.to_info() if updated is not None else None

    async def finish_flatbed_session(
        self, session_id: str, payload: FlatbedFinishRequest
    ) -> tuple[bytes, str, str, str, int]:
        """Combine all cached flatbed pages into a single output file and close the session."""
        session = await self._flatbed_store.get(session_id)
        if session is None:
            raise FlatbedSessionNotFoundError(
                "Flatbed multi-page session expired or not found."
            )
        page_count = len(session.pages)
        data, mime, ext = await asyncio.to_thread(
            process_scan_pages,
            session.pages,
            session.options.doc_format,
            session.options.edge_detection,
        )
        await self._flatbed_store.delete(session_id)
        resolved_name = payload.filename if payload.filename is not None else session.options.filename
        return data, mime, ext, resolved_name, page_count

    async def cancel_flatbed_session(self, session_id: str) -> bool:
        """Discard a pending multi-page flatbed session and free its cached page buffers."""
        return await self._flatbed_store.delete(session_id)

    async def submit_print_job(
        self, filename: str, mime_type: str, payload: bytes, options: PrintJobOptions
    ) -> PrintJobResponse:
        """Normalize document format, apply PDF page range, and transmit via IPP 2.0."""
        self._validate_print_payload(payload)
        norm_bytes, norm_mime = await asyncio.to_thread(
            prepare_print_document, filename, mime_type, payload, options.page_range
        )
        frame = build_ipp_print_job(self._settings.ipp_url, filename, norm_mime, norm_bytes, options)
        response, _ = await self._forward_ipp_frame(frame, self._settings.print_timeout_sec)
        code, status_name = parse_ipp_status(response.content)
        return PrintJobResponse(
            accepted=code <= 0x0002,
            ipp_status_hex=f"0x{code:04x}",
            ipp_status_name=status_name,
            normalized_format=norm_mime,
            bytes_sent=len(norm_bytes),
        )

    async def proxy_ipp_request(
        self,
        raw_ipp_body: bytes,
        public_host: str = "",
        public_scheme: str = "http",
        content_encoding: str | None = None,
    ) -> tuple[int, bytes, str]:
        """Forward an OS-native binary IPP request with request & response URI rewriting.

        Handles gzip/deflate request bodies from macOS CUPS, automatic HTTPS fallback if the
        physical printer enforces TLS (HTTP 426 / 301), and rewrites printer-hosted response URIs
        (printer-uri-supported, printer-icons, printer-strings-uri, job-uri) back to the proxy.
        """
        decoded_body = _decompress_ipp_body(raw_ipp_body, content_encoding)
        response, _ = await self._forward_ipp_frame(decoded_body, self._settings.print_timeout_sec)
        content = response.content
        if response.status_code == 200 and content and public_host:
            ipp_netloc, ipps_netloc, http_scheme, http_netloc = _resolve_public_netlocs(
                public_host, public_scheme, self._settings.public_ipp_port
            )
            content = rewrite_ipp_response_uris(
                content,
                self._settings.printer_host,
                ipp_netloc,
                ipps_netloc,
                http_scheme,
                http_netloc,
            )
        return response.status_code, content, response.headers.get("content-type", "application/ipp")

    async def proxy_printer_asset(self, path: str) -> tuple[int, bytes, str]:
        """Proxy read-only printer assets (IPP localization strings, printer icons) for OS drivers."""
        clean_path = self._sanitize_path(path)
        url = f"{self._settings.base_url}{clean_path}"
        response = await self._send_request("GET", url, None, None, self._settings.default_timeout_sec)
        return response.status_code, response.content, response.headers.get("content-type", "application/octet-stream")

    async def proxy_escl_request(
        self,
        method: str,
        subpath: str,
        body: bytes | None,
        content_type: str | None,
        public_host: str = "",
        public_scheme: str = "http",
    ) -> tuple[int, bytes, dict[str, str]]:
        """Forward an OS-native eSCL/AirScan request directly to the physical scanner."""
        clean_sub = self._sanitize_path(f"/eSCL/{subpath.lstrip('/')}" if subpath else "/eSCL")
        url = f"{self._settings.escl_base_url}{clean_sub}"
        response = await self._send_request(
            method, url, body or None, content_type, self._settings.scan_timeout_sec
        )
        content = response.content
        resp_ctype = response.headers.get("content-type", "text/xml")
        if public_host and content and "xml" in resp_ctype.lower():
            content = _rewrite_escl_xml_host(
                content, self._settings.printer_host, public_scheme, public_host
            )
        return response.status_code, content, self._extract_escl_headers(response)

    async def diagnose_os_integration(
        self, public_host: str = "", public_scheme: str = "http"
    ) -> OsDiagnosticsResponse:
        """Run a live IPP Get-Printer-Attributes + eSCL Capabilities check through the proxy pipeline."""
        escl_res = await self._fetch_optional_text(self._settings.escl_base_url, "/eSCL/ScannerCapabilities")
        escl_caps = parse_scanner_capabilities(escl_res[0]) if escl_res[0] else None
        escl_ok = bool(escl_res[0] and escl_caps and escl_caps.version)

        probe_frame = build_ipp_get_capabilities(self._settings.ipp_url)
        try:
            response, transport_url = await self._forward_ipp_frame(probe_frame, self._settings.default_timeout_sec)
        except PrinterGatewayError as exc:
            return OsDiagnosticsResponse(
                ipp_reachable=False,
                ipp_transport=self._settings.ipp_url,
                escl_reachable=escl_ok,
                escl_version=escl_caps.version if escl_caps else "",
                public_ipp_port=self._settings.public_ipp_port,
                error=str(exc),
            )

        body = response.content
        if response.status_code == 200 and body and public_host:
            ipp_netloc, ipps_netloc, http_scheme, http_netloc = _resolve_public_netlocs(
                public_host, public_scheme, self._settings.public_ipp_port
            )
            body = rewrite_ipp_response_uris(
                body,
                self._settings.printer_host,
                ipp_netloc,
                ipps_netloc,
                http_scheme,
                http_netloc,
            )

        if response.status_code != 200 or not body:
            return OsDiagnosticsResponse(
                ipp_reachable=False,
                ipp_transport=transport_url,
                escl_reachable=escl_ok,
                escl_version=escl_caps.version if escl_caps else "",
                public_ipp_port=self._settings.public_ipp_port,
                error=f"Printer IPP returned HTTP {response.status_code}.",
            )

        parsed = parse_ipp_capabilities(body)
        code = int(parsed["status_code"])
        return OsDiagnosticsResponse(
            ipp_reachable=code <= 0x0002,
            ipp_status_hex=f"0x{code:04x}",
            ipp_status_name=str(parsed["status_name"]),
            ipp_transport=transport_url,
            make_and_model=str(parsed["make_and_model"]),
            airprint_ready=bool(parsed["airprint_ready"]),
            everywhere_ready=bool(parsed["everywhere_ready"]),
            ipp_versions=list(parsed["ipp_versions"]),
            document_formats=list(parsed["document_formats"]),
            urf_supported=list(parsed["urf_supported"]),
            rewritten_printer_uris=list(parsed["printer_uris"]),
            rewritten_icons=list(parsed["printer_icons"]),
            rewritten_strings_uri=str(parsed["strings_uri"]),
            escl_reachable=escl_ok,
            escl_version=escl_caps.version if escl_caps else "",
            public_ipp_port=self._settings.public_ipp_port,
        )

    async def _forward_ipp_frame(
        self, frame: bytes, timeout: float
    ) -> tuple[httpx.Response, str]:
        """Send an IPP binary frame, automatically falling back to HTTPS/IPPS on 426/3xx or HTTP error."""
        primary_url = self._settings.ipp_url
        primary_frame = rewrite_ipp_printer_uri(frame, primary_url)
        fallback_url = f"https://{self._settings.printer_host}:{self._settings.printer_port}/ipp/print"
        can_fallback = self._settings.printer_ipp_scheme == "http" and fallback_url != primary_url
        try:
            response = await self._send_request(
                "POST", primary_url, primary_frame, "application/ipp", timeout, follow_redirects=False
            )
        except PrinterGatewayError:
            if not can_fallback:
                raise
            logger.info("Plain HTTP IPP failed; falling back to %s", fallback_url)
            fb_frame = rewrite_ipp_printer_uri(frame, fallback_url)
            fb_res = await self._send_request(
                "POST", fallback_url, fb_frame, "application/ipp", timeout, follow_redirects=False
            )
            return fb_res, fallback_url

        if can_fallback and response.status_code in (301, 302, 307, 308, 426):
            logger.info("Printer returned HTTP %s on %s; retrying via %s", response.status_code, primary_url, fallback_url)
            fb_frame = rewrite_ipp_printer_uri(frame, fallback_url)
            fb_res = await self._send_request(
                "POST", fallback_url, fb_frame, "application/ipp", timeout, follow_redirects=False
            )
            return fb_res, fallback_url
        return response, primary_url

    async def fetch_raw_endpoint(self, path: str) -> RawEndpointResponse:
        """Fetch raw response from any local printer path for diagnostics/reversing."""
        clean_path = self._sanitize_path(path)
        url = f"{self._settings.base_url}{clean_path}"
        response = await self._send_request("GET", url, None, None, self._settings.default_timeout_sec)
        return RawEndpointResponse(
            path=clean_path,
            status_code=response.status_code,
            content_type=response.headers.get("content-type", "text/plain"),
            body=response.text,
        )

    async def fetch_printer_icon(self) -> tuple[bytes, str]:
        """Fetch the printer's embedded PNG icon advertised in eSCL IconURI."""
        url = f"{self._settings.base_url}/images/printer.png"
        response = await self._send_request("GET", url, None, None, self._settings.default_timeout_sec)
        if response.status_code != 200 or not response.content:
            raise PrinterGatewayError(f"Printer icon unavailable (HTTP {response.status_code}).")
        return response.content, response.headers.get("content-type", "image/png")

    async def check_connectivity(self) -> bool:
        """Verify basic HTTP/HTTPS reachability to the configured printer host."""
        try:
            response = await self._send_request("GET", self._settings.base_url, None, None, 3.0)
            return response.status_code < 500
        except PrinterGatewayError:
            return False

    async def _query_ipp_state(self) -> dict[str, object]:
        try:
            frame = build_ipp_get_printer_state(self._settings.ipp_url)
            res, _ = await self._forward_ipp_frame(frame, 5.0)
            return parse_ipp_printer_state(res.content) if res.status_code == 200 else self._empty_ipp_state()
        except PrinterGatewayError:
            return self._empty_ipp_state()

    async def _query_ipp_jobs(self) -> list[IppJobInfo]:
        try:
            frame = build_ipp_get_jobs(self._settings.ipp_url)
            res, _ = await self._forward_ipp_frame(frame, 5.0)
            return parse_ipp_jobs(res.content) if res.status_code == 200 else []
        except PrinterGatewayError:
            return []

    @staticmethod
    def _empty_ipp_state() -> dict[str, object]:
        return {"state": "Unknown", "reasons": [], "accepting_jobs": True, "queued_job_count": 0}

    def _dashboard_targets(self) -> tuple[tuple[str, str], ...]:
        base, escl = self._settings.base_url, self._settings.escl_base_url
        return (
            (base, "/DevMgmt/ProductConfigDyn.xml"),
            (base, "/DevMgmt/ProductStatusDyn.xml"),
            (base, "/DevMgmt/ConsumableConfigDyn.xml"),
            (base, "/DevMgmt/ProductUsageDyn.xml"),
            (escl, "/eSCL/ScannerStatus"),
            (escl, "/eSCL/ScannerCapabilities"),
        )

    def _assemble_dashboard(
        self,
        targets: tuple[tuple[str, str], ...],
        results: list[tuple[str, str | None]],
        baselines: dict[str, VirtualInkBaseline],
        dismissed: DismissedAlertsState,
    ) -> DashboardResponse:
        bodies = {path: body for (_, path), (body, _) in zip(targets, results)}
        snapshots = {path: body for path, body in bodies.items() if body}
        errors = [err for _, err in results if err is not None]
        consumable_xml = bodies["/DevMgmt/ConsumableConfigDyn.xml"]
        usage_xml = bodies["/DevMgmt/ProductUsageDyn.xml"]
        consumables = apply_virtual_gauges(
            parse_consumables(consumable_xml, usage_xml),
            baselines,
            parse_ink_calibration(usage_xml),
        )
        return DashboardResponse(
            printer_url=self._settings.base_url,
            fetched_at=datetime.now(timezone.utc).isoformat(),
            device=parse_device_info(bodies["/DevMgmt/ProductConfigDyn.xml"]),
            supply_system=parse_supply_system(consumable_xml),
            status=parse_status(bodies["/DevMgmt/ProductStatusDyn.xml"]),
            consumables=consumables,
            usage=parse_usage(usage_xml),
            scanner=parse_scanner_state(bodies["/eSCL/ScannerStatus"]),
            capabilities=parse_scanner_capabilities(bodies["/eSCL/ScannerCapabilities"]),
            dismissed_alerts=dismissed,
            public_ipp_port=self._settings.public_ipp_port,
            raw_snapshots=snapshots,
            errors=errors,
        )

    async def calibrate_virtual_ink(
        self, station: str, payload: VirtualInkCalibrateRequest
    ) -> list[ConsumableItem]:
        """Record current printer drop counts as the virtual gauge baseline for a slot.

        Hoare Triple:
            {P}: station identifies an ink slot; payload has valid starting_pct and optional capacity_ml.
            C:   Fetch live ConsumableConfigDyn & ProductUsageDyn, save slot baseline, recompute gauges.
            {Q}: Returns updated list of ConsumableItem with virtual_gauge populated.
        """
        consumables, calibration = await self._fetch_fresh_consumables()
        target = self._require_ink_slot(consumables, station)
        baseline = VirtualInkBaseline(
            station=target.station,
            label=target.label,
            baseline_drops=total_channel_drops(target),
            capacity_ml=payload.capacity_ml or target.capacity_ml or 10.4,
            starting_pct=payload.starting_pct,
            calibrated_at=datetime.now(timezone.utc).isoformat(),
        )
        baselines = await self._ink_store.save_slot(baseline)
        return apply_virtual_gauges(consumables, baselines, calibration)

    async def clear_virtual_ink(self, station: str) -> list[ConsumableItem]:
        """Clear a slot's virtual ink override and return fresh chip telemetry.

        Hoare Triple:
            {P}: station is a slot identifier string.
            C:   Delete persisted slot baseline and re-fetch live consumables.
            {Q}: Returns updated list of ConsumableItem without virtual_gauge on that slot.
        """
        consumables, calibration = await self._fetch_fresh_consumables()
        self._require_ink_slot(consumables, station)
        baselines = await self._ink_store.delete_slot(station)
        return apply_virtual_gauges(consumables, baselines, calibration)


    async def _fetch_fresh_consumables(self) -> tuple[list[ConsumableItem], tuple[float, float]]:
        cfg_res, usage_res = await asyncio.gather(
            self._fetch_optional_text(self._settings.base_url, "/DevMgmt/ConsumableConfigDyn.xml"),
            self._fetch_optional_text(self._settings.base_url, "/DevMgmt/ProductUsageDyn.xml"),
        )
        if not cfg_res[0] or not usage_res[0]:
            raise PrinterGatewayError("Unable to read live cartridge counters from printer.")
        return parse_consumables(cfg_res[0], usage_res[0]), parse_ink_calibration(usage_res[0])

    @staticmethod
    def _require_ink_slot(consumables: list[ConsumableItem], station: str) -> ConsumableItem:
        match = next((c for c in consumables if not c.is_printhead and c.station == station), None)
        if match is None:
            raise PrinterValidationError(f"Unknown ink cartridge slot '{station}'.")
        return match
    

    async def _create_escl_job(self, xml_body: bytes) -> str:
        url = f"{self._settings.escl_base_url}/eSCL/ScanJobs"
        response = await self._send_request("POST", url, xml_body, "text/xml", 25.0)
        location = response.headers.get("location")
        if response.status_code not in (200, 201) or not location:
            raise PrinterGatewayError(f"eSCL rejected scan job (HTTP {response.status_code}).")
        return urljoin(f"{self._settings.escl_base_url}/", location).rstrip("/")

    async def _collect_and_finalize_pages(self, job_url: str, is_feeder: bool) -> list[bytes]:
        needs_cancel = True
        try:
            pages, exhausted = await self._collect_scan_pages(job_url, is_feeder)
            needs_cancel = is_feeder and not exhausted
            return pages
        finally:
            await self._cancel_if_needed(job_url, needs_cancel)

    async def _collect_scan_pages(self, job_url: str, is_feeder: bool) -> tuple[list[bytes], bool]:
        pages: list[bytes] = []
        limit = _MAX_ADF_PAGES if is_feeder else 1
        exhausted = False
        # Loop invariant: pages contains fetched pages 1..len(pages); exhausted is True iff 404 received.
        for _ in range(limit):
            page = await self._fetch_next_document(job_url)
            if page is None:
                exhausted = True
                break
            pages.append(page)
        if not pages:
            raise PrinterGatewayError("Scanner returned no image data (check paper in flatbed/ADF).")
        return pages, exhausted

    async def _process_single_page(
        self, raw_page: bytes, options: ScanJobOptions
    ) -> tuple[bytes, str, str]:
        return await asyncio.to_thread(
            process_scan_pages, [raw_page], options.doc_format, options.edge_detection
        )

    async def _cancel_if_needed(self, job_url: str, needs_cancel: bool) -> None:
        if not needs_cancel:
            return
        try:
            await self._send_request("DELETE", job_url, None, None, 10.0)
        except PrinterGatewayError as exc:
            logger.warning("Failed to cancel eSCL job %s: %s", job_url, exc)

    async def _fetch_next_document(self, job_url: str) -> bytes | None:
        response = await self._send_request(
            "GET", f"{job_url}/NextDocument", None, None, self._settings.scan_timeout_sec
        )
        if response.status_code == 404:
            return None
        if response.status_code != 200 or not response.content:
            raise PrinterGatewayError(f"eSCL NextDocument failed (HTTP {response.status_code}).")
        return response.content

    async def _fetch_optional_text(self, base: str, path: str) -> tuple[str, str | None]:
        try:
            response = await self._send_request("GET", f"{base}{path}", None, None, self._settings.default_timeout_sec)
        except PrinterGatewayError as exc:
            logger.warning("Printer fetch failed for %s: %s", path, exc)
            return "", f"{path}: {exc}"
        return (response.text, None) if response.status_code == 200 else ("", f"{path}: HTTP {response.status_code}")

    async def _send_request(
        self,
        method: str,
        url: str,
        content: bytes | None,
        content_type: str | None,
        timeout: float,
        follow_redirects: bool | None = None,
    ) -> httpx.Response:
        headers = {"Content-Type": content_type} if content_type else {}
        kwargs: dict[str, object] = {"content": content, "headers": headers, "timeout": timeout}
        if follow_redirects is not None:
            kwargs["follow_redirects"] = follow_redirects
        try:
            async with self._throttle:
                return await self._client.request(method, url, **kwargs)  # type: ignore[arg-type]
        except httpx.HTTPError as exc:
            raise PrinterGatewayError(f"Printer request failed ({url}): {exc}") from exc

    @staticmethod
    def _extract_escl_headers(response: httpx.Response) -> dict[str, str]:
        headers: dict[str, str] = {"Content-Type": response.headers.get("content-type", "text/xml")}
        location = response.headers.get("location")
        if location:
            headers["Location"] = urlparse(location).path or location
        return headers

    def _validate_print_payload(self, payload: bytes) -> None:
        if not payload or len(payload) > self._settings.max_upload_bytes:
            raise PrinterValidationError("Print file must be non-empty and within configured size limit.")

    @staticmethod
    def _validate_scan_options(options: ScanJobOptions) -> None:
        max_dpi = 300 if options.source == "Feeder" else 1200
        valid = (
            options.source in _ALLOWED_SOURCES
            and options.color_mode in _ALLOWED_COLORS
            and options.doc_format in _ALLOWED_FORMATS
            and options.intent in _ALLOWED_INTENTS
            and options.content_type in _ALLOWED_CONTENT_TYPES
            and 75 <= options.dpi <= max_dpi
        )
        if not valid:
            raise PrinterValidationError(f"Invalid scan parameters (max {max_dpi} PPI for {options.source}).")

    @staticmethod
    def _sanitize_path(path: str) -> str:
        if not path.startswith("/") or ".." in path or "://" in path:
            raise PrinterValidationError("Path must start with '/' and remain relative to printer host.")
        return path


def _detect_scanner_lid_open(
    scanner: ScannerState, status: PrinterStatus, ipp_reasons: list[object]
) -> bool:
    """Detect flatbed/scanner cover or lid open state across eSCL, LEDM, and IPP signals."""
    tokens: list[str] = [
        *scanner.state_reasons,
        scanner.adf_state,
        *status.categories,
        *(alert.alert_id for alert in status.alerts),
        *(str(r) for r in ipp_reasons),
    ]
    for raw in tokens:
        lower = raw.lower()
        if "open" not in lower:
            continue
        if any(k in lower for k in ("cover", "lid", "door", "hatch", "platen", "interlock")):
            return True
    return False


def _decompress_ipp_body(raw_body: bytes, content_encoding: str | None) -> bytes:
    """Decompress gzip/deflate IPP frames sent by macOS CUPS before URI rewriting."""
    if not raw_body or not content_encoding:
        return raw_body
    encoding = content_encoding.split(",")[0].strip().lower()
    if encoding in ("gzip", "x-gzip"):
        try:
            return gzip.decompress(raw_body)
        except OSError as exc:
            raise PrinterValidationError("Invalid gzip-compressed IPP payload.") from exc
    if encoding == "deflate":
        try:
            return zlib.decompress(raw_body)
        except zlib.error as exc:
            raise PrinterValidationError("Invalid deflate-compressed IPP payload.") from exc
    return raw_body


def _extract_bare_host(netloc: str) -> str:
    """Extract hostname without port from a Host header (handles IPv6 brackets)."""
    cleaned = netloc.strip()
    if cleaned.startswith("["):
        end = cleaned.find("]")
        return cleaned[: end + 1] if end != -1 else cleaned
    return cleaned.split(":", 1)[0]


def _resolve_public_netlocs(
    public_host: str, public_scheme: str, public_ipp_port: int
) -> tuple[str, str, str, str]:
    """Compute proxy netlocs for ipp://, ipps://, and http(s):// URIs in IPP responses."""
    cleaned = public_host.strip()
    bare_host = _extract_bare_host(cleaned)
    scheme = "https" if public_scheme.lower() == "https" else "http"
    if scheme == "https":
        ipp_netloc = f"{bare_host}:{public_ipp_port}"
        ipps_netloc = cleaned
    else:
        ipp_netloc = cleaned if ":" in cleaned else f"{bare_host}:{public_ipp_port}"
        ipps_netloc = bare_host
    return ipp_netloc, ipps_netloc, scheme, cleaned


def _rewrite_escl_xml_host(
    xml_bytes: bytes, printer_host: str, public_scheme: str, public_host: str
) -> bytes:
    """Rewrite printer-hosted HTTP/HTTPS URLs (e.g., IconURI) inside eSCL XML responses."""
    if not printer_host or not public_host:
        return xml_bytes
    try:
        text = xml_bytes.decode("utf-8")
    except UnicodeDecodeError:
        return xml_bytes
    scheme = "https" if public_scheme.lower() == "https" else "http"
    pattern = re.compile(rf"https?://{re.escape(printer_host)}(?::\d+)?(?=/|<)", re.IGNORECASE)
    updated = pattern.sub(f"{scheme}://{public_host}", text)
    return updated.encode("utf-8")
