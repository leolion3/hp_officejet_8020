"""Regression tests for backend audit fixes (XML escaping, zero-value parsing, telemetry errors, tiny crop)."""

from __future__ import annotations

import asyncio
import io
import unittest
import xml.etree.ElementTree as ET

import httpx
from PIL import Image

from app.config import PrinterSettings
from app.control_gateway import HpControlGateway
from app.control_parsers import (
    build_net_apps_xml,
    build_walkup_destination_xml,
    parse_calibration_state,
    parse_copy_defaults,
    parse_device_policy,
)
from app.control_schemas import NetAppsConfig, WalkupCreateRequest
from app.exceptions import PrinterGatewayError, PrinterValidationError
from app.main import create_app
from app.media import process_scan_pages, reorganize_pdf
from app.protocols import parse_scanner_capabilities
from fastapi.testclient import TestClient
from pypdf import PdfReader, PdfWriter


class TestBackendAuditFixes(unittest.TestCase):
    def test_xml_builders_escape_special_characters(self) -> None:
        req = WalkupCreateRequest(name="Leo's Mac & <Studio>", hostname="host&1", shortcut="SavePDF")
        xml_bytes = build_walkup_destination_xml(req)
        root = ET.fromstring(xml_bytes)
        texts = [node.text for node in root.iter() if node.text]
        self.assertIn("Leo's Mac & <Studio>", texts)
        self.assertIn("host&1", texts)

        _, io_xml, _ = build_net_apps_xml(NetAppsConfig(hostname="hp<office>&1"))
        io_root = ET.fromstring(io_xml)
        io_texts = [node.text for node in io_root.iter() if node.text]
        self.assertIn("hp<office>&1", io_texts)

    def test_zero_values_not_overwritten_by_defaults(self) -> None:
        copy_xml = "<CopyConfigDyn><DefaultLighterDarker>0</DefaultLighterDarker></CopyConfigDyn>"
        self.assertEqual(parse_copy_defaults(copy_xml).lighter_darker, 0)

        prod_xml = "<ProductConfigDyn><Contrast>0</Contrast></ProductConfigDyn>"
        self.assertEqual(parse_device_policy(prod_xml, "").control_panel_contrast, 0)

        caps_xml = (
            "<ScannerCapabilities>"
            "<BrightnessSupport><Min>0</Min><Max>2000</Max><Normal>0</Normal></BrightnessSupport>"
            "</ScannerCapabilities>"
        )
        caps = parse_scanner_capabilities(caps_xml)
        self.assertEqual(caps.brightness.min, 0)
        self.assertEqual(caps.brightness.normal, 0)

    def test_calibration_state_xml_parser_handles_malformed_and_valid_xml(self) -> None:
        self.assertEqual(parse_calibration_state(""), "Unknown")
        self.assertEqual(parse_calibration_state("<State/>"), "Unknown")
        self.assertEqual(parse_calibration_state("garbage > only"), "Unknown")
        self.assertEqual(parse_calibration_state("<CalibrationState><State>idle</State></CalibrationState>"), "idle")

    def test_auto_crop_handles_tiny_images_without_index_error(self) -> None:
        img = Image.new("RGB", (2, 2), color=(255, 255, 255))
        buf = io.BytesIO()
        img.save(buf, format="JPEG")
        data, mime, ext = process_scan_pages([buf.getvalue()], "image/jpeg", apply_edge_crop=True)
        self.assertEqual(mime, "image/jpeg")
        self.assertEqual(ext, "jpg")
        self.assertTrue(len(data) > 0)

    def test_reorganize_pdf_reorders_deletes_and_rotates_pages(self) -> None:
        writer = PdfWriter()
        for w in (100, 200, 300):
            img = Image.new("RGB", (w, 120), color=(240, 240, 240))
            buf = io.BytesIO()
            img.save(buf, format="PDF", resolution=72.0)
            writer.append(io.BytesIO(buf.getvalue()))
        src = io.BytesIO()
        writer.write(src)

        out = reorganize_pdf(src.getvalue(), [(2, 90), (0, 180)])
        reader = PdfReader(io.BytesIO(out))
        self.assertEqual(len(reader.pages), 2)
        self.assertEqual([round(float(p.mediabox.width)) for p in reader.pages], [300, 100])
        self.assertEqual([p.rotation for p in reader.pages], [90, 180])

        app = create_app(PrinterSettings(printer_host="127.0.0.1"))
        client = TestClient(app)
        res = client.post(
            "/api/pdf/reorganize",
            files={"file": ("scan.pdf", src.getvalue(), "application/pdf")},
            data={
                "operations": '[{"page_index": 2, "rotation": 180}, {"page_index": 1, "rotation": 0}]',
                "filename": "reordered",
            },
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.headers["x-scan-total-pages"], "2")
        self.assertIn('filename="reordered.pdf"', res.headers["content-disposition"])
        res_reader = PdfReader(io.BytesIO(res.content))
        self.assertEqual([round(float(p.mediabox.width)) for p in res_reader.pages], [300, 200])
        self.assertEqual([p.rotation for p in res_reader.pages], [180, 0])


class TestControlGatewayValidation(unittest.IsolatedAsyncioTestCase):
    async def test_cdm_telemetry_handles_invalid_json_cleanly(self) -> None:
        def handler(_: httpx.Request) -> httpx.Response:
            return httpx.Response(200, text="<html>not json</html>")

        settings = PrinterSettings(printer_host="127.0.0.1", printer_scheme="http", printer_port=80)
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            gw = HpControlGateway(settings, client, asyncio.Semaphore(2))
            with self.assertRaises(PrinterGatewayError):
                await gw.fetch_cdm_telemetry("supply")

    async def test_walkup_uuid_rejects_query_or_path_injection(self) -> None:
        def handler(_: httpx.Request) -> httpx.Response:
            return httpx.Response(200)

        settings = PrinterSettings(printer_host="127.0.0.1", printer_scheme="http", printer_port=80)
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            gw = HpControlGateway(settings, client, asyncio.Semaphore(2))
            for bad in ("../foo", "abc?x=1", "abc#frag", "bad uuid"):
                with self.assertRaises(PrinterValidationError):
                    await gw.delete_walkup_destination(bad)


if __name__ == "__main__":
    unittest.main()
