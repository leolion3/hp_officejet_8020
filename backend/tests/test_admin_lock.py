"""Unit and HTTP integration tests for optional Admin Settings Lock."""

from __future__ import annotations

import asyncio
import base64
import tempfile
import unittest
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from app.config import PrinterSettings
from app.control_gateway import HpControlGateway
from app.duplex_store import DuplexSessionStore
from app.flatbed_store import FlatbedSessionStore
from app.gateway import HpPrinterGateway
from app.ink_store import VirtualInkBaseline
from app.main import create_app


class _NoopInkStore:
    async def load_all(self) -> dict[str, VirtualInkBaseline]:
        return {}

    async def save_slot(self, baseline: VirtualInkBaseline) -> dict[str, VirtualInkBaseline]:
        return {baseline.station: baseline}

    async def delete_slot(self, station: str) -> dict[str, VirtualInkBaseline]:
        return {}


class TestAdminSettingsLock(unittest.TestCase):
    def _make_client(
        self,
        tmp_dir: str,
        *,
        password: str | None = "secret-pin-123",
        lock_enabled: bool = False,
    ) -> TestClient:
        def handler(request: httpx.Request) -> httpx.Response:
            path = request.url.path
            if path == "/DevMgmt/ProductConfigDyn.xml":
                return httpx.Response(200, text="<ProductConfigDyn><MakeAndModel>HP 8024</MakeAndModel></ProductConfigDyn>")
            if path == "/DevMgmt/ProductStatusDyn.xml":
                return httpx.Response(200, text="<ProductStatusDyn><StatusCategory>ready</StatusCategory></ProductStatusDyn>")
            return httpx.Response(200, text="<Empty/>")

        settings = PrinterSettings(
            printer_host="127.0.0.1",
            printer_scheme="http",
            printer_port=80,
            printer_escl_port=80,
            printer_username="admin",
            printer_password=password,
            admin_lock_enabled=lock_enabled,
            data_dir=tmp_dir,
        )
        app = create_app(settings)
        http_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        throttle = asyncio.Semaphore(2)
        app.state.gateway = HpPrinterGateway(
            settings,
            http_client,
            throttle,
            _NoopInkStore(),
            DuplexSessionStore(),
            FlatbedSessionStore(),
        )
        app.state.control_gateway = HpControlGateway(settings, http_client, throttle)
        return TestClient(app)

    def test_off_by_default_and_allows_all_routes(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            client = self._make_client(tmp, lock_enabled=False)
            status = client.get("/api/auth/status").json()
            self.assertFalse(status["lock_enabled"])
            self.assertTrue(status["authenticated"])
            self.assertTrue(status["credentials_configured"])

            # Control & raw routes accessible when lock is OFF
            self.assertEqual(client.get("/api/control/snapshot").status_code, 200)
            self.assertEqual(client.get("/api/raw?path=/DevMgmt/ProductStatusDyn.xml").status_code, 200)

    def test_locked_blocks_admin_routes_but_keeps_overview_and_scan_open(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            client = self._make_client(tmp, lock_enabled=True)

            status = client.get("/api/auth/status").json()
            self.assertTrue(status["lock_enabled"])
            self.assertFalse(status["authenticated"])

            # Overview / Live Status / Scan / Print remain open unauthenticated
            dash_res = client.get("/api/dashboard")
            self.assertEqual(dash_res.status_code, 200)
            self.assertEqual(dash_res.json()["raw_snapshots"], {})
            self.assertEqual(client.get("/api/status/live").status_code, 200)
            self.assertEqual(client.get("/api/scan/duplex/active").status_code, 200)
            self.assertEqual(client.get("/api/scan/flatbed/active").status_code, 200)

            # Admin settings & control endpoints return 401 when unauthenticated
            self.assertEqual(client.get("/api/control/snapshot").status_code, 401)
            self.assertEqual(client.get("/api/raw?path=/DevMgmt/ProductStatusDyn.xml").status_code, 401)
            self.assertEqual(
                client.put("/api/settings/quiet-mode", json={"enabled": True}).status_code,
                401,
            )
            self.assertEqual(
                client.put("/api/ink/virtual/1", json={"starting_pct": 100}).status_code,
                401,
            )
            self.assertEqual(
                client.put("/api/auth/lock", json={"enabled": False}).status_code,
                401,
            )

            # Wrong password rejected with 401
            bad_login = client.post(
                "/api/auth/login", json={"username": "admin", "password": "wrong"}
            )
            self.assertEqual(bad_login.status_code, 401)

            # Correct .env credentials set HttpOnly cookie and unlock admin endpoints
            ok_login = client.post(
                "/api/auth/login", json={"username": "admin", "password": "secret-pin-123"}
            )
            self.assertEqual(ok_login.status_code, 200)
            self.assertTrue(ok_login.json()["authenticated"])
            self.assertEqual(client.get("/api/control/snapshot").status_code, 200)
            self.assertEqual(client.get("/api/raw?path=/DevMgmt/ProductStatusDyn.xml").status_code, 200)
            self.assertTrue(len(client.get("/api/dashboard").json()["raw_snapshots"]) > 0)

            # Logout re-locks admin routes
            client.post("/api/auth/logout")
            self.assertEqual(client.get("/api/control/snapshot").status_code, 401)

            # Basic Auth header also works for CLI automation
            basic = base64.b64encode(b"admin:secret-pin-123").decode("ascii")
            self.assertEqual(
                client.get("/api/control/snapshot", headers={"Authorization": f"Basic {basic}"}).status_code,
                200,
            )

    def test_toggle_lock_persists_and_requires_configured_password(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            # Without PRINTER_PASSWORD, enabling lock is refused cleanly (400)
            no_pwd = self._make_client(tmp, password=None, lock_enabled=False)
            self.assertEqual(no_pwd.put("/api/auth/lock", json={"enabled": True}).status_code, 400)

        with tempfile.TemporaryDirectory() as tmp:
            client = self._make_client(tmp, lock_enabled=False)
            res = client.put("/api/auth/lock", json={"enabled": True})
            self.assertEqual(res.status_code, 200)
            self.assertTrue(res.json()["lock_enabled"])
            self.assertTrue(res.json()["authenticated"])  # stays signed in after enabling

            # Persisted file exists and new app instance boots locked
            self.assertTrue((Path(tmp) / "admin_lock.json").exists())
            restarted = self._make_client(tmp, lock_enabled=False)
            self.assertTrue(restarted.get("/api/auth/status").json()["lock_enabled"])
            self.assertFalse(restarted.get("/api/auth/status").json()["authenticated"])


if __name__ == "__main__":
    unittest.main()
