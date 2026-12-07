"""Tests for DocForge Studio integration (Print-from & Scan-to DocForge)."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from app.config import PrinterSettings
from app.main import create_app


class DocForgeIntegrationTests(unittest.TestCase):
    def _make_app(
        self,
        data_dir: str,
        *,
        direct_pdf: bool = True,
        scan_import: bool = True,
        admin_lock: bool = False,
        docforge_url: str = "http://docforge.local:3000",
        docforge_api_key: str | None = "df-secret-key",
    ) -> tuple[TestClient, list[tuple[str, str]]]:
        seen: list[tuple[str, str]] = []

        def handler(request: httpx.Request) -> httpx.Response:
            seen.append((request.method, str(request.url)))
            path = request.url.path
            if path == "/api/health":
                return httpx.Response(
                    200,
                    json={
                        "status": "ok",
                        "edition": "internal",
                        "demoMode": False,
                        "capabilities": {
                            "directPdf": direct_pdf,
                            "scanImport": scan_import,
                        },
                    },
                )
            if path == "/api/auth/login":
                return httpx.Response(
                    200,
                    json={"ok": True},
                    headers={"Set-Cookie": "docforge_session=test-tok; Path=/"},
                )
            if path == "/api/documents":
                return httpx.Response(
                    200,
                    json={
                        "documents": [
                            {
                                "id": "doc-1",
                                "title": "Invoice 2026",
                                "docType": "form",
                                "tags": ["invoice"],
                                "projectId": "p1",
                                "folderId": "f1",
                                "updatedAt": "2026-12-07T10:00:00Z",
                            }
                        ]
                    },
                )
            if path == "/api/workspace-meta":
                return httpx.Response(
                    200,
                    json={
                        "meta": {
                            "projects": [{"id": "p1", "name": "Ops", "color": "#38bdf8", "status": "active"}],
                            "folders": [{"id": "f1", "name": "Invoices", "parentId": None, "projectId": "p1"}],
                            "tags": [{"id": "t1", "name": "scanned", "color": "#38bdf8"}],
                            "categories": [{"id": "c1", "name": "Finance", "color": "#34d399"}],
                        }
                    },
                )
            if path == "/api/documents/doc-1/pdf":
                if not direct_pdf:
                    return httpx.Response(404, json={"error": "Not found"})
                return httpx.Response(
                    200,
                    content=b"%PDF-1.4\n%direct\n%%EOF",
                    headers={
                        "Content-Type": "application/pdf",
                        "Content-Disposition": 'inline; filename="Invoice 2026.pdf"',
                    },
                )
            if path == "/api/documents/doc-1":
                return httpx.Response(
                    200,
                    json={
                        "document": {
                            "id": "doc-1",
                            "title": "Invoice 2026",
                            "content": "# Invoice 2026",
                            "cssTemplateId": "css-corporate",
                            "applyBranding": True,
                        }
                    },
                )
            if path == "/api/render":
                return httpx.Response(
                    200,
                    content=b"%PDF-1.4\n%rendered-fallback\n%%EOF",
                    headers={"Content-Type": "application/pdf"},
                )
            if path == "/api/documents/import-scan":
                if not scan_import:
                    return httpx.Response(404, json={"error": "Not found"})
                return httpx.Response(
                    201,
                    json={
                        "document": {"id": "scan-99", "title": "Signed Contract"},
                        "openUrl": "/?doc=scan-99",
                    },
                )
            return httpx.Response(404, json={"error": "unknown"})

        settings = PrinterSettings(
            printer_host="127.0.0.1",
            printer_password="admin-password",
            admin_lock_enabled=admin_lock,
            docforge_url=docforge_url,
            docforge_api_key=docforge_api_key,
            data_dir=data_dir,
        )
        app = create_app(settings)
        app.state.docforge._transport = httpx.MockTransport(handler)
        client = TestClient(app)
        client.__enter__()
        return client, seen

    def test_status_workspace_direct_pdf_and_scan_upload(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            client, _ = self._make_app(tmp, direct_pdf=True, scan_import=True)
            try:
                status = client.get("/api/docforge/status")
                self.assertEqual(status.status_code, 200)
                st = status.json()
                self.assertTrue(st["configured"])
                self.assertTrue(st["reachable"])
                self.assertTrue(st["direct_pdf_supported"])
                self.assertTrue(st["scan_import_supported"])

                ws = client.get("/api/docforge/workspace")
                self.assertEqual(ws.status_code, 200)
                body = ws.json()
                self.assertEqual(len(body["documents"]), 1)
                self.assertEqual(body["documents"][0]["title"], "Invoice 2026")
                self.assertEqual(body["projects"][0]["name"], "Ops")

                pdf_res = client.get("/api/docforge/documents/doc-1/pdf")
                self.assertEqual(pdf_res.status_code, 200)
                self.assertEqual(pdf_res.headers["content-type"], "application/pdf")
                self.assertIn(b"%direct", pdf_res.content)

                up = client.post(
                    "/api/docforge/upload-scan",
                    files={"file": ("contract.pdf", b"%PDF-1.4\n%scan\n%%EOF", "application/pdf")},
                    data={
                        "title": "Signed Contract",
                        "project_id": "p1",
                        "folder_id": "f1",
                        "tags": json.dumps(["scanned", "signed"]),
                        "source": "adf-duplex",
                        "page_count": "4",
                    },
                )
                self.assertEqual(up.status_code, 200)
                up_body = up.json()
                self.assertTrue(up_body["ok"])
                self.assertEqual(up_body["document_id"], "scan-99")
                self.assertEqual(up_body["open_url"], "http://docforge.local:3000/?doc=scan-99")
            finally:
                client.__exit__(None, None, None)

    def test_fallback_render_and_missing_scan_import_error(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            client, seen = self._make_app(tmp, direct_pdf=False, scan_import=False)
            try:
                pdf_res = client.get("/api/docforge/documents/doc-1/pdf")
                self.assertEqual(pdf_res.status_code, 200)
                self.assertIn(b"%rendered-fallback", pdf_res.content)
                self.assertTrue(any(u.endswith("/api/render") for _, u in seen))

                up = client.post(
                    "/api/docforge/upload-scan",
                    files={"file": ("scan.pdf", b"%PDF-1.4\n%%EOF", "application/pdf")},
                    data={"title": "Scan"},
                )
                self.assertEqual(up.status_code, 502)
                self.assertIn("DOCFORGE_API_SPEC.md", up.json()["detail"])
            finally:
                client.__exit__(None, None, None)

    def test_config_update_persists_and_respects_admin_lock(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            client, _ = self._make_app(tmp, admin_lock=True, docforge_url="")
            try:
                # Unauthenticated config write is blocked when Admin Lock is ON
                blocked = client.put("/api/docforge/config", json={"url": "http://docforge.local:3000"})
                self.assertEqual(blocked.status_code, 401)

                # Login as admin and save config
                login = client.post("/api/auth/login", json={"username": "admin", "password": "admin-password"})
                self.assertEqual(login.status_code, 200)

                saved = client.put(
                    "/api/docforge/config",
                    json={"url": "http://docforge.local:3000", "api_key": "new-key"},
                )
                self.assertEqual(saved.status_code, 200)
                self.assertTrue(saved.json()["configured"])
                self.assertTrue(saved.json()["has_api_key"])
            finally:
                client.__exit__(None, None, None)

            # Verify persisted config survives restart
            restarted, _ = self._make_app(tmp, admin_lock=False, docforge_url="", docforge_api_key=None)
            try:
                st = restarted.get("/api/docforge/status").json()
                self.assertEqual(st["url"], "http://docforge.local:3000")
                self.assertTrue(st["has_api_key"])
            finally:
                restarted.__exit__(None, None, None)


if __name__ == "__main__":
    unittest.main()
