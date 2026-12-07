"""Unit and HTTP integration tests for multi-page flatbed scanning and lid-open detection."""

from __future__ import annotations

import asyncio
import io
import unittest

import httpx
from fastapi.testclient import TestClient
from PIL import Image
from pypdf import PdfReader

from app.config import PrinterSettings
from app.duplex_store import DuplexSessionStore
from app.flatbed_store import FlatbedSessionStore
from app.gateway import HpPrinterGateway, _detect_scanner_lid_open
from app.ink_store import VirtualInkBaseline
from app.main import create_app
from app.protocols import parse_scanner_state
from app.schemas import AlertEntry, PrinterStatus, ScannerState


def _make_pdf_page(width: int, height: int = 120) -> bytes:
    img = Image.new("RGB", (width, height), color=(240, 240, 240))
    buf = io.BytesIO()
    img.save(buf, format="PDF", resolution=72.0)
    return buf.getvalue()


def _pdf_page_widths(pdf_bytes: bytes) -> list[int]:
    reader = PdfReader(io.BytesIO(pdf_bytes))
    return [round(float(page.mediabox.width)) for page in reader.pages]


class _NoopInkStore:
    async def load_all(self) -> dict[str, VirtualInkBaseline]:
        return {}

    async def save_slot(self, baseline: VirtualInkBaseline) -> dict[str, VirtualInkBaseline]:
        return {baseline.station: baseline}

    async def delete_slot(self, station: str) -> dict[str, VirtualInkBaseline]:
        return {}


class TestFlatbedMultiPageApi(unittest.TestCase):
    def _build_mock_client(self, pages: list[bytes]) -> TestClient:
        queue = list(pages)

        def handler(request: httpx.Request) -> httpx.Response:
            path = request.url.path
            if request.method == "POST" and path == "/eSCL/ScanJobs":
                return httpx.Response(201, headers={"Location": "/eSCL/ScanJobs/fb-job"})
            if request.method == "GET" and path.endswith("/NextDocument"):
                if not queue:
                    return httpx.Response(404)
                return httpx.Response(
                    200, content=queue.pop(0), headers={"Content-Type": "application/pdf"}
                )
            if request.method == "DELETE" and "/eSCL/ScanJobs/" in path:
                return httpx.Response(200)
            return httpx.Response(404)

        settings = PrinterSettings(
            printer_host="127.0.0.1", printer_scheme="http", printer_port=80, printer_escl_port=80
        )
        app = create_app(settings)
        client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        app.state.gateway = HpPrinterGateway(
            settings,
            client,
            asyncio.Semaphore(2),
            _NoopInkStore(),
            DuplexSessionStore(),
            FlatbedSessionStore(),
        )
        return TestClient(app)

    def test_flatbed_start_next_undo_and_finish_pdf(self) -> None:
        client = self._build_mock_client(
            [_make_pdf_page(100), _make_pdf_page(200), _make_pdf_page(999), _make_pdf_page(300)]
        )

        # Page 1
        r1 = client.post(
            "/api/scan/flatbed/start",
            data={"dpi": "300", "doc_format": "application/pdf", "filename": "book-pages"},
        )
        self.assertEqual(r1.status_code, 200)
        info = r1.json()
        sid = info["session_id"]
        self.assertEqual(info["page_count"], 1)

        # Active session discoverable
        self.assertEqual(client.get("/api/scan/flatbed/active").json()["session_id"], sid)

        # Page 2 and accidental Page 3 (width 999)
        self.assertEqual(client.post(f"/api/scan/flatbed/{sid}/next").json()["page_count"], 2)
        self.assertEqual(client.post(f"/api/scan/flatbed/{sid}/next").json()["page_count"], 3)

        # Undo accidental Page 3
        r_undo = client.delete(f"/api/scan/flatbed/{sid}/last")
        self.assertEqual(r_undo.status_code, 200)
        self.assertEqual(r_undo.json()["page_count"], 2)

        # Scan replacement Page 3 (width 300)
        self.assertEqual(client.post(f"/api/scan/flatbed/{sid}/next").json()["page_count"], 3)

        # Finish and download single 3-page PDF
        r_done = client.post(f"/api/scan/flatbed/{sid}/finish", json={"filename": "book-pages"})
        self.assertEqual(r_done.status_code, 200)
        self.assertEqual(r_done.headers["content-type"], "application/pdf")
        self.assertEqual(r_done.headers["x-scan-total-pages"], "3")
        self.assertIn('filename="book-pages.pdf"', r_done.headers["content-disposition"])
        self.assertEqual(_pdf_page_widths(r_done.content), [100, 200, 300])

        # Session cleared after finish
        self.assertIsNone(client.get("/api/scan/flatbed/active").json())

    def test_flatbed_cancel_and_404(self) -> None:
        client = self._build_mock_client([_make_pdf_page(100)])
        sid = client.post("/api/scan/flatbed/start", data={"dpi": "150"}).json()["session_id"]
        self.assertTrue(client.delete(f"/api/scan/flatbed/{sid}").json()["cancelled"])
        self.assertEqual(client.post(f"/api/scan/flatbed/{sid}/next").status_code, 404)


class TestScannerLidDetection(unittest.TestCase):
    def test_detects_lid_open_across_escl_ledm_and_ipp(self) -> None:
        escl_xml = (
            "<ScannerStatus>"
            "<State>Stopped</State>"
            "<StateReasons><StateReason>CoverOpen</StateReason></StateReasons>"
            "<AdfState>ScannerAdfEmpty</AdfState>"
            "</ScannerStatus>"
        )
        parsed = parse_scanner_state(escl_xml)
        self.assertEqual(parsed.state_reasons, ["CoverOpen"])
        self.assertTrue(_detect_scanner_lid_open(parsed, PrinterStatus(), []))

        closed = ScannerState(scanner_state="Idle", state_reasons=[], adf_state="ScannerAdfEmpty")
        self.assertFalse(_detect_scanner_lid_open(closed, PrinterStatus(categories=["ready"]), []))
        self.assertTrue(_detect_scanner_lid_open(closed, PrinterStatus(categories=["doorOpen"]), []))
        self.assertTrue(
            _detect_scanner_lid_open(
                closed,
                PrinterStatus(alerts=[AlertEntry(alert_id="scannerCoverOpen")]),
                [],
            )
        )
        self.assertTrue(_detect_scanner_lid_open(closed, PrinterStatus(), ["cover-open"]))


if __name__ == "__main__":
    unittest.main()
