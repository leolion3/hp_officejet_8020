"""Unit and HTTP integration tests for two-pass manual duplex ADF scanning."""

from __future__ import annotations

import asyncio
import io
import unittest

import httpx
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw
from pypdf import PdfReader, PdfWriter

from app.config import PrinterSettings
from app.duplex_store import DuplexSessionStore
from app.gateway import HpPrinterGateway
from app.ink_store import VirtualInkBaseline
from app.main import create_app
from app.media import assemble_duplex_pdf
from app.schemas import ScanJobOptions


def _make_pdf_page(width: int, height: int) -> bytes:
    """Create a 1-page PDF with distinctive dimensions so page order can be verified."""
    img = Image.new("RGB", (width, height), color=(240, 240, 240))
    buf = io.BytesIO()
    img.save(buf, format="PDF", resolution=72.0)
    return buf.getvalue()


def _make_bundled_pdf(widths: list[int], height: int = 120) -> bytes:
    """Create a single multi-page PDF mimicking HP eSCL ADF bundling all sheets into 1 response."""
    writer = PdfWriter()
    for w in widths:
        writer.append(io.BytesIO(_make_pdf_page(w, height)))
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


def _make_jpeg_page(width: int, height: int, top_color: tuple[int, int, int]) -> bytes:
    """Create a JPEG with a distinctive top band so 180-degree rotation can be verified."""
    img = Image.new("RGB", (width, height), color=(255, 255, 255))
    draw = ImageDraw.Draw(img)
    draw.rectangle([20, 20, width - 20, height // 3], fill=top_color)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=95)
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


class TestAssembleDuplexPdf(unittest.TestCase):
    def test_interleaves_reverse_even_order(self) -> None:
        # Distinct widths encode logical page numbers: 100->p1, 200->p2, 300->p3, 400->p4, 500->p5, 600->p6
        odd = [_make_pdf_page(100, 120), _make_pdf_page(300, 120), _make_pdf_page(500, 120)]
        even_reversed_feed = [_make_pdf_page(600, 120), _make_pdf_page(400, 120), _make_pdf_page(200, 120)]

        pdf_bytes, total = assemble_duplex_pdf(
            odd, even_reversed_feed, apply_edge_crop=False, reverse_even=True, rotate_even_180=False
        )

        self.assertEqual(total, 6)
        self.assertEqual(_pdf_page_widths(pdf_bytes), [100, 200, 300, 400, 500, 600])

    def test_interleaves_forward_even_order(self) -> None:
        odd = [_make_pdf_page(100, 120), _make_pdf_page(300, 120), _make_pdf_page(500, 120)]
        even_forward_feed = [_make_pdf_page(200, 120), _make_pdf_page(400, 120), _make_pdf_page(600, 120)]

        pdf_bytes, total = assemble_duplex_pdf(
            odd, even_forward_feed, apply_edge_crop=False, reverse_even=False, rotate_even_180=False
        )

        self.assertEqual(total, 6)
        self.assertEqual(_pdf_page_widths(pdf_bytes), [100, 200, 300, 400, 500, 600])

    def test_rotates_even_pdf_pages_180_degrees(self) -> None:
        odd = [_make_pdf_page(100, 120), _make_pdf_page(300, 120)]
        even = [_make_pdf_page(400, 120), _make_pdf_page(200, 120)]

        pdf_bytes, total = assemble_duplex_pdf(
            odd, even, apply_edge_crop=False, reverse_even=True, rotate_even_180=True
        )

        self.assertEqual(total, 4)
        reader = PdfReader(io.BytesIO(pdf_bytes))
        rotations = [page.rotation for page in reader.pages]
        self.assertEqual(rotations, [0, 180, 0, 180])

    def test_interleaves_mismatched_counts_without_dropping_pages(self) -> None:
        # 5-page doc: 3 odd pages (1,3,5) and 2 even pages fed reversed (4,2)
        odd = [_make_pdf_page(100, 120), _make_pdf_page(300, 120), _make_pdf_page(500, 120)]
        even = [_make_pdf_page(400, 120), _make_pdf_page(200, 120)]

        pdf_bytes, total = assemble_duplex_pdf(
            odd, even, apply_edge_crop=False, reverse_even=True, rotate_even_180=False
        )

        self.assertEqual(total, 5)
        self.assertEqual(_pdf_page_widths(pdf_bytes), [100, 200, 300, 400, 500])

    def test_edge_crop_mode_interleaves_jpegs_into_single_pdf(self) -> None:
        odd = [_make_jpeg_page(200, 260, (20, 40, 200)), _make_jpeg_page(200, 260, (200, 40, 20))]
        even = [_make_jpeg_page(200, 260, (20, 180, 40)), _make_jpeg_page(200, 260, (180, 180, 20))]

        pdf_bytes, total = assemble_duplex_pdf(
            odd, even, apply_edge_crop=True, reverse_even=True, rotate_even_180=True
        )

        self.assertEqual(total, 4)
        self.assertTrue(pdf_bytes.startswith(b"%PDF"))
        self.assertEqual(len(PdfReader(io.BytesIO(pdf_bytes)).pages), 4)


class TestDuplexSessionStore(unittest.IsolatedAsyncioTestCase):
    async def test_ttl_expiry_and_eviction(self) -> None:
        store = DuplexSessionStore(ttl_seconds=0.05, max_sessions=2)
        opts = ScanJobOptions(source="Feeder", doc_format="application/pdf")
        s1 = await store.create(opts, "application/pdf", [b"p1"])
        s2 = await store.create(opts, "application/pdf", [b"p1", b"p3"])
        s3 = await store.create(opts, "application/pdf", [b"p1"])

        # Max sessions=2 evicts oldest (s1)
        self.assertIsNone(await store.get(s1.session_id))
        self.assertIsNotNone(await store.get(s2.session_id))
        self.assertEqual((await store.get_latest()).session_id, s3.session_id)

        await asyncio.sleep(0.08)
        self.assertIsNone(await store.get(s3.session_id))
        self.assertIsNone(await store.get_latest())


class TestDuplexApiFlow(unittest.TestCase):
    def _build_mock_app(self, passes: list[list[bytes]]) -> TestClient:
        pass_queues = [list(batch) for batch in passes]
        job_counter = {"idx": 0}

        def handler(request: httpx.Request) -> httpx.Response:
            path = request.url.path
            if request.method == "POST" and path == "/eSCL/ScanJobs":
                job_id = job_counter["idx"]
                job_counter["idx"] += 1
                return httpx.Response(201, headers={"Location": f"/eSCL/ScanJobs/job-{job_id}"})
            if request.method == "GET" and path.endswith("/NextDocument"):
                job_id = int(path.split("job-")[1].split("/")[0])
                queue = pass_queues[job_id]
                if not queue:
                    return httpx.Response(404)
                return httpx.Response(200, content=queue.pop(0), headers={"Content-Type": "application/pdf"})
            if request.method == "DELETE" and "/eSCL/ScanJobs/" in path:
                return httpx.Response(200)
            return httpx.Response(404)

        settings = PrinterSettings(printer_host="127.0.0.1", printer_scheme="http", printer_port=80, printer_escl_port=80)
        app = create_app(settings)
        transport = httpx.MockTransport(handler)
        client = httpx.AsyncClient(transport=transport)
        app.state.gateway = HpPrinterGateway(
            settings,
            client,
            asyncio.Semaphore(2),
            _NoopInkStore(),
            DuplexSessionStore(),
        )
        return TestClient(app)

    def test_full_two_pass_happy_path(self) -> None:
        pass1 = [_make_pdf_page(100, 120), _make_pdf_page(300, 120), _make_pdf_page(500, 120)]
        pass2 = [_make_pdf_page(600, 120), _make_pdf_page(400, 120), _make_pdf_page(200, 120)]
        client = self._build_mock_app([pass1, pass2])

        # Pass 1: scans until ADF empty and caches odd pages
        r1 = client.post("/api/scan/duplex/start", data={"dpi": "300", "filename": "contract"})
        self.assertEqual(r1.status_code, 200)
        info = r1.json()
        self.assertEqual(info["odd_page_count"], 3)
        self.assertEqual(info["odd_page_numbers"], [1, 3, 5])

        # Active session is discoverable for UI restoration
        active = client.get("/api/scan/duplex/active")
        self.assertEqual(active.status_code, 200)
        self.assertEqual(active.json()["session_id"], info["session_id"])

        # Pass 2: scans reversed backs, merges into single ordered PDF, downloads & clears cache
        r2 = client.post(
            f"/api/scan/duplex/{info['session_id']}/complete",
            json={"reverse_even": True, "rotate_even_180": False, "filename": "contract"},
        )
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r2.headers["content-type"], "application/pdf")
        self.assertEqual(r2.headers["x-duplex-total-pages"], "6")
        self.assertIn('filename="contract.pdf"', r2.headers["content-disposition"])
        self.assertEqual(_pdf_page_widths(r2.content), [100, 200, 300, 400, 500, 600])

        # Session cleared after completion
        self.assertIsNone(client.get("/api/scan/duplex/active").json())

    def test_mismatch_preserves_cache_and_allows_combine_anyway(self) -> None:
        pass1 = [_make_pdf_page(100, 120), _make_pdf_page(300, 120), _make_pdf_page(500, 120)]
        pass2 = [_make_pdf_page(400, 120), _make_pdf_page(200, 120)]  # only 2 back sides
        client = self._build_mock_app([pass1, pass2])

        sid = client.post("/api/scan/duplex/start", data={"dpi": "150"}).json()["session_id"]

        # First complete attempt reports 409 mismatch without losing Pass 1 or Pass 2
        r_conflict = client.post(
            f"/api/scan/duplex/{sid}/complete",
            json={"reverse_even": True, "rotate_even_180": False},
        )
        self.assertEqual(r_conflict.status_code, 409)
        body = r_conflict.json()
        self.assertEqual(body["code"], "duplex_page_mismatch")
        self.assertEqual(body["odd_page_count"], 3)
        self.assertEqual(body["even_page_count"], 2)

        # User confirms "Combine Anyway" using already-cached Pass 2 pages (no 3rd scan needed)
        r_forced = client.post(
            f"/api/scan/duplex/{sid}/complete",
            json={"reverse_even": True, "rotate_even_180": False, "allow_mismatch": True, "use_cached_even": True},
        )
        self.assertEqual(r_forced.status_code, 200)
        self.assertEqual(r_forced.headers["x-duplex-total-pages"], "5")
        self.assertEqual(_pdf_page_widths(r_forced.content), [100, 200, 300, 400, 500])

    def test_odd_only_download_and_cancel(self) -> None:
        pass1 = [_make_pdf_page(100, 120), _make_pdf_page(300, 120)]
        client = self._build_mock_app([pass1, pass1])

        sid = client.post("/api/scan/duplex/start", data={"filename": "notes"}).json()["session_id"]
        r_odd = client.post(f"/api/scan/duplex/{sid}/odd-only")
        self.assertEqual(r_odd.status_code, 200)
        self.assertEqual(r_odd.headers["x-duplex-total-pages"], "2")
        self.assertEqual(_pdf_page_widths(r_odd.content), [100, 300])

        sid2 = client.post("/api/scan/duplex/start", data={"filename": "discard"}).json()["session_id"]
        r_del = client.delete(f"/api/scan/duplex/{sid2}")
        self.assertEqual(r_del.status_code, 200)
        self.assertTrue(r_del.json()["cancelled"])
        self.assertIsNone(client.get("/api/scan/duplex/active").json())

    def test_empty_pass2_preserves_pass1_for_retry_and_missing_session_404(self) -> None:
        pass1 = [_make_pdf_page(100, 120), _make_pdf_page(300, 120)]
        pass2_empty: list[bytes] = []
        pass2_retry = [_make_pdf_page(400, 120), _make_pdf_page(200, 120)]
        client = self._build_mock_app([pass1, pass2_empty, pass2_retry])

        sid = client.post("/api/scan/duplex/start", data={"filename": "retry-doc"}).json()["session_id"]

        # First Pass 2 attempt with empty ADF returns 502 but keeps Pass 1 cached
        r_fail = client.post(
            f"/api/scan/duplex/{sid}/complete",
            json={"reverse_even": True, "rotate_even_180": False},
        )
        self.assertEqual(r_fail.status_code, 502)
        self.assertEqual(client.get("/api/scan/duplex/active").json()["session_id"], sid)

        # Retry Pass 2 succeeds cleanly
        r_ok = client.post(
            f"/api/scan/duplex/{sid}/complete",
            json={"reverse_even": True, "rotate_even_180": False},
        )
        self.assertEqual(r_ok.status_code, 200)
        self.assertEqual(_pdf_page_widths(r_ok.content), [100, 200, 300, 400])

        # Unknown / completed session returns 404
        r_missing = client.post(
            f"/api/scan/duplex/{sid}/complete",
            json={"reverse_even": True, "rotate_even_180": False},
        )
        self.assertEqual(r_missing.status_code, 404)

    def test_hp_bundled_multipage_pdf_counts_and_reverses_correctly(self) -> None:
        # Mimics HP OfficeJet Pro eSCL returning ALL 5 sheets in ONE multi-page PDF when edge_detection=False
        bundled_odd = [_make_bundled_pdf([100, 300, 500, 700, 900])]
        bundled_even_reversed = [_make_bundled_pdf([1000, 800, 600, 400, 200])]
        client = self._build_mock_app([bundled_odd, bundled_even_reversed])

        r1 = client.post(
            "/api/scan/duplex/start",
            data={"dpi": "300", "edge_detection": "false", "filename": "five-sheets"},
        )
        self.assertEqual(r1.status_code, 200)
        info = r1.json()
        self.assertEqual(info["odd_page_count"], 5)
        self.assertEqual(info["odd_page_numbers"], [1, 3, 5, 7, 9])

        r2 = client.post(
            f"/api/scan/duplex/{info['session_id']}/complete",
            json={"reverse_even": True, "rotate_even_180": False, "filename": "five-sheets"},
        )
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r2.headers["x-duplex-total-pages"], "10")
        self.assertEqual(
            _pdf_page_widths(r2.content),
            [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000],
        )

    def test_hp_bundled_multipage_pdf_detects_mismatch(self) -> None:
        bundled_odd = [_make_bundled_pdf([100, 300, 500, 700, 900])]
        bundled_even_short = [_make_bundled_pdf([800, 600, 400, 200])]
        client = self._build_mock_app([bundled_odd, bundled_even_short])

        sid = client.post("/api/scan/duplex/start", data={"edge_detection": "false"}).json()["session_id"]
        r_conflict = client.post(
            f"/api/scan/duplex/{sid}/complete",
            json={"reverse_even": True, "rotate_even_180": False},
        )
        self.assertEqual(r_conflict.status_code, 409)
        body = r_conflict.json()
        self.assertEqual(body["odd_page_count"], 5)
        self.assertEqual(body["even_page_count"], 4)


if __name__ == "__main__":
    unittest.main()
