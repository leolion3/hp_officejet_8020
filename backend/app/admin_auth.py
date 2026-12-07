"""Optional admin-settings lockdown backed by .env credentials and signed HttpOnly cookies."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import os
import secrets
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path

from fastapi import HTTPException, Request, Response

from app.config import PrinterSettings
from app.exceptions import PrinterValidationError

ADMIN_COOKIE_NAME = "hp_webui_admin_session"
SESSION_TTL_SEC = 12 * 3600  # 12 hours


@dataclass(frozen=True)
class AdminAuthStatus:
    """Public status describing whether admin lockdown is enabled and whether caller is authenticated."""

    lock_enabled: bool
    authenticated: bool
    credentials_configured: bool
    username_hint: str


class AdminLockManager:
    """Thread-safe persisted toggle and HMAC session verifier for optional admin lockdown."""

    def __init__(self, settings: PrinterSettings, store_path: Path) -> None:
        self._settings = settings
        self._store_path = store_path
        self._lock = asyncio.Lock()
        self._enabled, self._salt = self._load_initial_state()

    @property
    def credentials_configured(self) -> bool:
        return self._settings.has_credentials

    @property
    def lock_enabled(self) -> bool:
        return self._enabled and self.credentials_configured

    @property
    def username_hint(self) -> str:
        return self._settings.printer_username or "admin"

    def get_status(self, request: Request) -> AdminAuthStatus:
        """Compute current lock state and caller authentication status."""
        locked = self.lock_enabled
        authed = True if not locked else self.is_request_authenticated(request)
        return AdminAuthStatus(
            lock_enabled=locked,
            authenticated=authed,
            credentials_configured=self.credentials_configured,
            username_hint=self.username_hint,
        )

    def verify_credentials(self, username: str, password: str) -> bool:
        """Constant-time verification against PRINTER_USERNAME and PRINTER_PASSWORD from .env."""
        if not self.credentials_configured or self._settings.printer_password is None:
            return False
        expected_user = self._settings.printer_username.strip()
        expected_pass = self._settings.printer_password.get_secret_value()
        user_ok = hmac.compare_digest(username.strip().encode("utf-8"), expected_user.encode("utf-8"))
        pass_ok = hmac.compare_digest(password.encode("utf-8"), expected_pass.encode("utf-8"))
        return user_ok and pass_ok

    def create_session_token(self, now: int | None = None) -> str:
        """Issue an HMAC-SHA256 signed token bound to current .env password and server salt."""
        issued = int(time.time()) if now is None else now
        expires = issued + SESSION_TTL_SEC
        nonce = secrets.token_hex(8)
        payload = f"{expires}.{nonce}"
        sig = self._sign(payload)
        return f"{payload}.{sig}"

    def verify_session_token(self, token: str | None) -> bool:
        """Verify HMAC signature and expiry of a session cookie token."""
        if not token or not self.credentials_configured:
            return False
        parts = token.split(".")
        if len(parts) != 3:
            return False
        exp_str, nonce, sig = parts
        if not exp_str.isdigit() or not nonce:
            return False
        if int(exp_str) < int(time.time()):
            return False
        expected_sig = self._sign(f"{exp_str}.{nonce}")
        return hmac.compare_digest(sig.encode("ascii", errors="ignore"), expected_sig.encode("ascii"))

    def is_request_authenticated(self, request: Request) -> bool:
        """Return True if request carries a valid admin session cookie or HTTP Basic header."""
        if not self.lock_enabled:
            return True
        cookie_token = request.cookies.get(ADMIN_COOKIE_NAME)
        if self.verify_session_token(cookie_token):
            return True
        return self._verify_basic_header(request.headers.get("authorization"))

    def require_admin(self, request: Request) -> None:
        """FastAPI guard raising HTTP 401 when admin lockdown is enabled and caller is unauthenticated."""
        if not self.is_request_authenticated(request):
            raise HTTPException(
                status_code=401,
                detail="Admin authentication required to access printer settings.",
                headers={"WWW-Authenticate": 'Basic realm="HP OfficeJet Admin"'},
            )

    def set_session_cookie(self, request: Request, response: Response) -> None:
        """Attach a signed HttpOnly session cookie to the response."""
        is_https = (
            request.url.scheme == "https"
            or request.headers.get("x-forwarded-proto", "").lower() == "https"
        )
        response.set_cookie(
            key=ADMIN_COOKIE_NAME,
            value=self.create_session_token(),
            max_age=SESSION_TTL_SEC,
            httponly=True,
            samesite="lax",
            secure=is_https,
            path="/api",
        )

    def clear_session_cookie(self, response: Response) -> None:
        """Remove the admin session cookie."""
        response.delete_cookie(key=ADMIN_COOKIE_NAME, path="/api", httponly=True, samesite="lax")

    async def set_lock_enabled(self, enabled: bool) -> bool:
        """Persist admin lockdown toggle to disk; refuses enabling without PRINTER_PASSWORD."""
        if enabled and not self.credentials_configured:
            raise PrinterValidationError(
                "Configure PRINTER_PASSWORD in .env before enabling Admin Settings Lock."
            )
        async with self._lock:
            self._enabled = enabled
            await asyncio.to_thread(self._persist_sync)
            return self.lock_enabled

    def _signing_key(self) -> bytes:
        pwd = (
            self._settings.printer_password.get_secret_value()
            if self._settings.printer_password is not None
            else ""
        )
        material = f"{self._settings.printer_username}:{pwd}:{self._salt}".encode("utf-8")
        return hashlib.sha256(material).digest()

    def _sign(self, payload: str) -> str:
        return hmac.new(self._signing_key(), payload.encode("utf-8"), hashlib.sha256).hexdigest()

    def _verify_basic_header(self, auth_header: str | None) -> bool:
        if not auth_header or not auth_header.lower().startswith("basic "):
            return False
        raw_b64 = auth_header.split(" ", 1)[1].strip()
        try:
            decoded = base64.b64decode(raw_b64).decode("utf-8")
        except Exception:
            return False
        if ":" not in decoded:
            return False
        user, pwd = decoded.split(":", 1)
        return self.verify_credentials(user, pwd)

    def _load_initial_state(self) -> tuple[bool, str]:
        if self._store_path.exists():
            try:
                data = json.loads(self._store_path.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    enabled = bool(data.get("enabled", self._settings.admin_lock_enabled))
                    salt = str(data.get("salt") or secrets.token_hex(16))
                    return enabled, salt
            except (OSError, json.JSONDecodeError):
                pass
        return bool(self._settings.admin_lock_enabled), secrets.token_hex(16)

    def _persist_sync(self) -> None:
        payload = json.dumps({"enabled": self._enabled, "salt": self._salt}, indent=2)
        try:
            self._store_path.parent.mkdir(parents=True, exist_ok=True)
            fd, tmp_name = tempfile.mkstemp(dir=self._store_path.parent, suffix=".tmp")
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as handle:
                    handle.write(payload)
                os.replace(tmp_name, self._store_path)
            except OSError:
                try:
                    os.unlink(tmp_name)
                except OSError:
                    pass
                raise
        except OSError:
            # Allow in-memory toggle if DATA_DIR is read-only in a test/container environment
            pass


def require_admin_access(request: Request) -> None:
    """FastAPI dependency enforcing optional Admin Settings Lock on protected routes."""
    manager: AdminLockManager | None = getattr(request.app.state, "admin_lock", None)
    if manager is not None:
        manager.require_admin(request)
