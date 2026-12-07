"""Tests for persistent dismissable alerts/states and macOS/OS IPP & eSCL proxying."""

from __future__ import annotations

import gzip
import struct
import tempfile
import unittest
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from app.config import PrinterSettings
from app.ipp import (
    _TAG_BOOLEAN,
    _TAG_CHARSET,
    _TAG_END,
    _TAG_ENUM,
    _TAG_KEYWORD,
    _TAG_LANG,
    _TAG_MIME,
    _TAG_OPERATION,
    _TAG_PRINTER,
    _TAG_URI,
    _encode_int,
    _encode_raw,
    _encode_str,
    build_ipp_get_capabilities,
    parse_ipp_capabilities,
    rewrite_ipp_printer_uri,
    rewrite_ipp_response_uris,
)
from app.main import create_app


def _build_mock_hp_ipp_response(printer_host: str = "192.168.4.217") -> bytes:
    """Build a realistic HP OfficeJet Pro 8020 Get-Printer-Attributes IPP 2.0 response."""
    op_group = b"".join(
        [
            _encode_str(_TAG_CHARSET, "attributes-charset", "utf-8"),
            _encode_str(_TAG_LANG, "attributes-natural-language", "en"),
        ]
    )
    printer_group = b"".join(
        [
            _encode_str(0x41, "printer-make-and-model", "HP OfficeJet Pro 8020 series"),
            _encode_int(_TAG_ENUM, "printer-state", 3),
            _encode_str(_TAG_URI, "printer-uri-supported", f"ipp://{printer_host}/ipp/print"),
            _encode_str(_TAG_URI, "", f"ipps://{printer_host}/ipp/print"),
            _encode_str(_TAG_KEYWORD, "uri-security-supported", "none"),
            _encode_str(_TAG_KEYWORD, "", "tls"),
            _encode_str(_TAG_KEYWORD, "ipp-versions-supported", "1.1"),
            _encode_str(_TAG_KEYWORD, "", "2.0"),
            _encode_str(_TAG_MIME, "document-format-supported", "application/pdf"),
            _encode_str(_TAG_MIME, "", "image/urf"),
            _encode_str(_TAG_MIME, "", "image/pwg-raster"),
            _encode_str(_TAG_MIME, "", "image/jpeg"),
            _encode_str(_TAG_KEYWORD, "urf-supported", "CP1"),
            _encode_str(_TAG_KEYWORD, "", "V1.4"),
            _encode_str(_TAG_KEYWORD, "", "RS300-600"),
            _encode_str(_TAG_URI, "printer-icons", f"http://{printer_host}/images/printer.png"),
            _encode_str(_TAG_URI, "", f"http://{printer_host}/webApps/images/printer-small.png"),
            _encode_str(_TAG_URI, "printer-strings-uri", f"http://{printer_host}/ipp/strings/en.strings"),
            _encode_raw(_TAG_BOOLEAN, "color-supported", b"\x01"),
            _encode_str(_TAG_KEYWORD, "sides-supported", "one-sided"),
            _encode_str(_TAG_KEYWORD, "", "two-sided-long-edge"),
        ]
    )
    return (
        b"\x02\x00"  # IPP 2.0
        + b"\x00\x00"  # successful-ok
        + b"\x00\x00\x00\x01"  # request-id
        + bytes([_TAG_OPERATION])
        + op_group
        + bytes([_TAG_PRINTER])
        + printer_group
        + bytes([_TAG_END])
    )


class IppRewriterUnitTests(unittest.TestCase):
    def test_rewrite_response_uris_replaces_printer_ip_everywhere(self) -> None:
        raw = _build_mock_hp_ipp_response("192.168.4.217")
        rewritten = rewrite_ipp_response_uris(
            raw,
            printer_host="192.168.4.217",
            public_ipp_netloc="nas.local:6310",
            public_ipps_netloc="nas.local",
            public_http_scheme="http",
            public_http_netloc="nas.local:6310",
        )
        caps = parse_ipp_capabilities(rewritten)
        self.assertEqual(caps["status_code"], 0)
        self.assertTrue(caps["airprint_ready"])
        self.assertTrue(caps["everywhere_ready"])
        self.assertEqual(
            caps["printer_uris"],
            ["ipp://nas.local:6310/ipp/print", "ipps://nas.local/ipp/print"],
        )
        self.assertEqual(
            caps["printer_icons"],
            [
                "http://nas.local:6310/images/printer.png",
                "http://nas.local:6310/webApps/images/printer-small.png",
            ],
        )
        self.assertEqual(caps["strings_uri"], "http://nas.local:6310/ipp/strings/en.strings")

    def test_rewrite_request_rewrites_job_uri_as_well(self) -> None:
        attrs = b"".join(
            [
                _encode_str(_TAG_CHARSET, "attributes-charset", "utf-8"),
                _encode_str(_TAG_LANG, "attributes-natural-language", "en"),
                _encode_str(_TAG_URI, "job-uri", "ipp://nas.local:6310/ipp/print/job-42"),
            ]
        )
        frame = b"\x02\x00\x00\x09\x00\x00\x00\x01" + bytes([_TAG_OPERATION]) + attrs + bytes([_TAG_END])
        rewritten = rewrite_ipp_printer_uri(frame, "http://192.168.4.217:631/ipp/print")
        self.assertIn(b"ipp://192.168.4.217:631/ipp/print/job-42", rewritten)
        self.assertNotIn(b"nas.local", rewritten)


class OsProxyAndDismissedAlertsApiTests(unittest.TestCase):
    def _build_client(self, data_dir: str, force_https_on_ipp: bool = False) -> tuple[TestClient, list[tuple[str, str]]]:
        seen: list[tuple[str, str]] = []
        ipp_resp = _build_mock_hp_ipp_response("192.168.4.217")

        def handler(request: httpx.Request) -> httpx.Response:
            seen.append((request.method, str(request.url)))
            path = request.url.path
            if path == "/ipp/print" and request.method == "POST":
                if force_https_on_ipp and request.url.scheme == "http":
                    return httpx.Response(426, text="Upgrade Required")
                # Verify incoming printer-uri was rewritten to upstream printer
                self.assertIn(b"192.168.4.217", request.content)
                return httpx.Response(200, content=ipp_resp, headers={"Content-Type": "application/ipp"})
            if path == "/ipp/strings/en.strings":
                return httpx.Response(200, text='"media-type.stationery" = "Plain Paper";\n', headers={"Content-Type": "text/plain"})
            if path in ("/images/printer.png", "/webApps/images/printer-small.png"):
                return httpx.Response(200, content=b"\x89PNG\r\n\x1a\n", headers={"Content-Type": "image/png"})
            if path == "/eSCL/ScannerCapabilities":
                xml = (
                    '<?xml version="1.0" encoding="UTF-8"?>'
                    '<scan:ScannerCapabilities xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03" '
                    'xmlns:pwg="http://www.pwg.org/schemas/2010/12/sm">'
                    "<pwg:Version>2.63</pwg:Version>"
                    "<pwg:IconURI>http://192.168.4.217/images/printer.png</pwg:IconURI>"
                    "</scan:ScannerCapabilities>"
                )
                return httpx.Response(200, text=xml, headers={"Content-Type": "text/xml"})
            if path == "/DevMgmt/ProductStatusDyn.xml":
                xml = (
                    '<?xml version="1.0" encoding="UTF-8"?>'
                    '<psdyn:ProductStatusDyn xmlns:psdyn="http://www.hp.com/schemas/imaging/con/ledm/productstatusdyn/2007/10/31" '
                    'xmlns:ad="http://www.hp.com/schemas/imaging/con/dictionaries/1.0/">'
                    "<psdyn:Status><psdyn:StatusCategory>ready</psdyn:StatusCategory></psdyn:Status>"
                    "<psdyn:Status><psdyn:StatusCategory>nonHPChipDetected</psdyn:StatusCategory></psdyn:Status>"
                    "<psdyn:AlertTable><psdyn:Alert>"
                    "<ad:AlertID>nonHPChipDetected</ad:AlertID>"
                    "<ad:Severity>Warning</ad:Severity>"
                    "<ad:AlertDetailsMarkerColor>Black</ad:AlertDetailsMarkerColor>"
                    "<ad:AlertDetailsConsumableStation>1</ad:AlertDetailsConsumableStation>"
                    "</psdyn:Alert></psdyn:AlertTable>"
                    "</psdyn:ProductStatusDyn>"
                )
                return httpx.Response(200, text=xml, headers={"Content-Type": "text/xml"})
            return httpx.Response(200, text="<root/>", headers={"Content-Type": "text/xml"})

        settings = PrinterSettings(
            printer_host="192.168.4.217",
            printer_password="secret",
            admin_lock_enabled=True,
            public_ipp_port=6310,
            data_dir=data_dir,
        )
        app = create_app(settings)
        client = TestClient(app)
        client.__enter__()
        app.state.gateway._client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        return client, seen

    def test_dismissed_alerts_persist_across_restart_even_when_admin_locked(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            client, _ = self._build_client(tmp)
            try:
                res1 = client.post(
                    "/api/alerts/dismiss",
                    json={"kind": "category", "key": "nonHPChipDetected"},
                )
                self.assertEqual(res1.status_code, 200)
                self.assertIn("nonHPChipDetected", res1.json()["categories"])

                alert_key = "nonHPChipDetected|Black|1|"
                res2 = client.post(
                    "/api/alerts/dismiss",
                    json={"kind": "alert", "key": alert_key},
                )
                self.assertEqual(res2.status_code, 200)
                self.assertIn(alert_key, res2.json()["alerts"])
            finally:
                client.__exit__(None, None, None)

            # Simulate full app restart with a brand-new FastAPI instance pointing at same DATA_DIR
            restarted, _ = self._build_client(tmp)
            try:
                dash = restarted.get("/api/dashboard")
                self.assertEqual(dash.status_code, 200)
                body = dash.json()
                self.assertEqual(body["public_ipp_port"], 6310)
                self.assertEqual(body["dismissed_alerts"]["categories"], ["nonHPChipDetected"])
                self.assertEqual(body["dismissed_alerts"]["alerts"], ["nonHPChipDetected|Black|1|"])

                restored = restarted.post("/api/alerts/restore", json={"kind": "alert", "key": "nonHPChipDetected|Black|1|"})
                self.assertEqual(restored.status_code, 200)
                self.assertEqual(restored.json()["alerts"], [])
                self.assertEqual(restored.json()["categories"], ["nonHPChipDetected"])

                restored_all = restarted.post("/api/alerts/restore", json={})
                self.assertEqual(restored_all.status_code, 200)
                self.assertEqual(restored_all.json(), {"categories": [], "alerts": []})
            finally:
                restarted.__exit__(None, None, None)

    def test_ipp_proxy_handles_gzip_https_fallback_and_rewrites_assets(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            client, seen = self._build_client(tmp, force_https_on_ipp=True)
            try:
                req_frame = build_ipp_get_capabilities("ipp://ha.local:6310/ipp/print")
                gz_body = gzip.compress(req_frame)
                res = client.post(
                    "/ipp/print",
                    content=gz_body,
                    headers={
                        "Content-Type": "application/ipp",
                        "Content-Encoding": "gzip",
                        "Host": "ha.local:6310",
                        "X-Forwarded-Proto": "http",
                    },
                )
                self.assertEqual(res.status_code, 200)
                caps = parse_ipp_capabilities(res.content)
                self.assertTrue(caps["airprint_ready"])
                self.assertIn("ipp://ha.local:6310/ipp/print", caps["printer_uris"])
                self.assertEqual(caps["strings_uri"], "http://ha.local:6310/ipp/strings/en.strings")
                # Confirmed fallback hit HTTPS after HTTP 426
                self.assertTrue(any(u.startswith("https://192.168.4.217") and u.endswith("/ipp/print") for _, u in seen))

                # Bare "/" and "/ipp" and "/printers/HP" all proxy IPP cleanly
                for path in ("/", "/ipp", "/printers/HP_OfficeJet"):
                    r = client.post(
                        path,
                        content=req_frame,
                        headers={"Content-Type": "application/ipp", "Host": "ha.local:6310"},
                    )
                    self.assertEqual(r.status_code, 200, f"Path {path} failed")

                # Driver asset GET endpoints work through proxy
                s_res = client.get("/ipp/strings/en.strings")
                self.assertEqual(s_res.status_code, 200)
                self.assertIn("Plain Paper", s_res.text)

                i_res = client.get("/images/printer.png")
                self.assertEqual(i_res.status_code, 200)
                self.assertTrue(i_res.content.startswith(b"\x89PNG"))

                # eSCL XML rewrites printer IconURI to proxy host
                e_res = client.get(
                    "/eSCL/ScannerCapabilities",
                    headers={"Host": "ha.local:6310", "X-Forwarded-Proto": "http"},
                )
                self.assertEqual(e_res.status_code, 200)
                self.assertIn("http://ha.local:6310/images/printer.png", e_res.text)
                self.assertNotIn("192.168.4.217", e_res.text)

                # Live OS diagnostics endpoint works unauthenticated
                d_res = client.get(
                    "/api/os/diagnostics",
                    headers={"Host": "ha.local:8443", "X-Forwarded-Proto": "https"},
                )
                self.assertEqual(d_res.status_code, 200)
                diag = d_res.json()
                self.assertTrue(diag["ipp_reachable"])
                self.assertTrue(diag["airprint_ready"])
                self.assertTrue(diag["everywhere_ready"])
                self.assertTrue(diag["escl_reachable"])
                self.assertEqual(diag["escl_version"], "2.63")
                self.assertIn("ipp://ha.local:6310/ipp/print", diag["rewritten_printer_uris"])
                self.assertIn("ipps://ha.local:8443/ipp/print", diag["rewritten_printer_uris"])
            finally:
                client.__exit__(None, None, None)


if __name__ == "__main__":
    unittest.main()
