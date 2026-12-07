"""Async in-memory session cache with TTL expiry for two-pass manual duplex ADF scans."""

from __future__ import annotations

import asyncio
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone

from app.schemas import DuplexSessionInfo, ScanJobOptions

_DEFAULT_TTL_SEC = 1800.0
_DEFAULT_MAX_SESSIONS = 8


@dataclass
class DuplexScanSession:
    """Cached Pass 1 (odd pages) and optional tentative Pass 2 pages for a manual duplex scan."""

    session_id: str
    options: ScanJobOptions
    wire_format: str
    odd_pages: list[bytes]
    created_at_mono: float
    expires_at_mono: float
    created_at_iso: str
    even_pages: list[bytes] | None = None

    def to_info(self, now_mono: float | None = None) -> DuplexSessionInfo:
        """Project cached session state into a lightweight API metadata contract."""
        current = time.monotonic() if now_mono is None else now_mono
        remaining = max(0, int(round(self.expires_at_mono - current)))
        return DuplexSessionInfo(
            session_id=self.session_id,
            odd_page_count=len(self.odd_pages),
            odd_page_numbers=[idx * 2 + 1 for idx in range(len(self.odd_pages))],
            even_page_count=len(self.even_pages) if self.even_pages else 0,
            filename=self.options.filename,
            dpi=self.options.dpi,
            color_mode=self.options.color_mode,
            edge_detection=self.options.edge_detection,
            created_at=self.created_at_iso,
            expires_in_sec=remaining,
        )


class DuplexSessionStore:
    """Concurrency-safe bounded in-memory cache for pending manual duplex ADF jobs."""

    def __init__(
        self,
        ttl_seconds: float = _DEFAULT_TTL_SEC,
        max_sessions: int = _DEFAULT_MAX_SESSIONS,
    ) -> None:
        self._ttl_seconds = ttl_seconds
        self._max_sessions = max_sessions
        self._lock = asyncio.Lock()
        self._sessions: dict[str, DuplexScanSession] = {}

    async def create(
        self,
        options: ScanJobOptions,
        wire_format: str,
        odd_pages: list[bytes],
    ) -> DuplexScanSession:
        """Create and cache a new manual duplex session containing Pass 1 odd pages.

        Hoare Triple:
            {P}: odd_pages is a non-empty list of scanned page payloads.
            C:   Prune expired/overflow sessions, store new session under a fresh UUID.
            {Q}: Session is retrievable until deleted or TTL expires.
        """
        async with self._lock:
            now = time.monotonic()
            self._prune_expired_locked(now)
            self._evict_overflow_locked()
            session = DuplexScanSession(
                session_id=uuid.uuid4().hex,
                options=options.model_copy(),
                wire_format=wire_format,
                odd_pages=list(odd_pages),
                created_at_mono=now,
                expires_at_mono=now + self._ttl_seconds,
                created_at_iso=datetime.now(timezone.utc).isoformat(),
            )
            self._sessions[session.session_id] = session
            return session

    async def get(self, session_id: str) -> DuplexScanSession | None:
        """Retrieve a non-expired duplex session by ID, or None if absent/expired."""
        async with self._lock:
            now = time.monotonic()
            self._prune_expired_locked(now)
            return self._sessions.get(session_id)

    async def get_latest(self) -> DuplexScanSession | None:
        """Return the most recently created active duplex session, or None."""
        async with self._lock:
            now = time.monotonic()
            self._prune_expired_locked(now)
            if not self._sessions:
                return None
            return max(self._sessions.values(), key=lambda s: s.created_at_mono)

    async def set_even_pages(
        self, session_id: str, even_pages: list[bytes]
    ) -> DuplexScanSession | None:
        """Attach tentatively scanned Pass 2 pages (e.g., on page-count mismatch) and refresh TTL."""
        async with self._lock:
            now = time.monotonic()
            self._prune_expired_locked(now)
            session = self._sessions.get(session_id)
            if session is None:
                return None
            session.even_pages = list(even_pages)
            session.expires_at_mono = now + self._ttl_seconds
            return session

    async def delete(self, session_id: str) -> bool:
        """Delete a duplex session by ID; returns True if an entry was removed."""
        async with self._lock:
            return self._sessions.pop(session_id, None) is not None

    def _prune_expired_locked(self, now: float) -> None:
        expired = [sid for sid, sess in self._sessions.items() if sess.expires_at_mono <= now]
        for sid in expired:
            self._sessions.pop(sid, None)

    def _evict_overflow_locked(self) -> None:
        while len(self._sessions) >= self._max_sessions:
            oldest_id = min(
                self._sessions,
                key=lambda sid: self._sessions[sid].created_at_mono,
            )
            self._sessions.pop(oldest_id, None)
