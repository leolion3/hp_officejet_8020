"""Async in-memory session cache with TTL expiry for multi-page flatbed scans."""

from __future__ import annotations

import asyncio
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone

from app.schemas import FlatbedSessionInfo, ScanJobOptions

_DEFAULT_TTL_SEC = 1800.0
_DEFAULT_MAX_SESSIONS = 8


@dataclass
class FlatbedScanSession:
    """Cached multi-page flatbed scan state awaiting additional pages or final export."""

    session_id: str
    options: ScanJobOptions
    wire_format: str
    pages: list[bytes]
    created_at_mono: float
    expires_at_mono: float
    created_at_iso: str

    def to_info(self, now_mono: float | None = None) -> FlatbedSessionInfo:
        """Project cached flatbed session into a lightweight API metadata contract."""
        current = time.monotonic() if now_mono is None else now_mono
        remaining = max(0, int(round(self.expires_at_mono - current)))
        return FlatbedSessionInfo(
            session_id=self.session_id,
            page_count=len(self.pages),
            doc_format=self.options.doc_format,
            dpi=self.options.dpi,
            color_mode=self.options.color_mode,
            edge_detection=self.options.edge_detection,
            filename=self.options.filename,
            created_at=self.created_at_iso,
            expires_in_sec=remaining,
        )


class FlatbedSessionStore:
    """Concurrency-safe bounded in-memory cache for multi-page flatbed scan sessions."""

    def __init__(
        self,
        ttl_seconds: float = _DEFAULT_TTL_SEC,
        max_sessions: int = _DEFAULT_MAX_SESSIONS,
    ) -> None:
        self._ttl_seconds = ttl_seconds
        self._max_sessions = max_sessions
        self._lock = asyncio.Lock()
        self._sessions: dict[str, FlatbedScanSession] = {}

    async def create(
        self,
        options: ScanJobOptions,
        wire_format: str,
        first_page: bytes,
    ) -> FlatbedScanSession:
        """Start a new multi-page flatbed session containing page 1."""
        async with self._lock:
            now = time.monotonic()
            self._prune_expired_locked(now)
            self._evict_overflow_locked()
            session = FlatbedScanSession(
                session_id=uuid.uuid4().hex,
                options=options.model_copy(),
                wire_format=wire_format,
                pages=[first_page],
                created_at_mono=now,
                expires_at_mono=now + self._ttl_seconds,
                created_at_iso=datetime.now(timezone.utc).isoformat(),
            )
            self._sessions[session.session_id] = session
            return session

    async def get(self, session_id: str) -> FlatbedScanSession | None:
        """Retrieve a non-expired flatbed session by ID, or None."""
        async with self._lock:
            now = time.monotonic()
            self._prune_expired_locked(now)
            return self._sessions.get(session_id)

    async def get_latest(self) -> FlatbedScanSession | None:
        """Return the most recently created active flatbed session, or None."""
        async with self._lock:
            now = time.monotonic()
            self._prune_expired_locked(now)
            if not self._sessions:
                return None
            return max(self._sessions.values(), key=lambda s: s.created_at_mono)

    async def append_page(self, session_id: str, page_bytes: bytes) -> FlatbedScanSession | None:
        """Append a newly scanned flatbed page and refresh session TTL."""
        async with self._lock:
            now = time.monotonic()
            self._prune_expired_locked(now)
            session = self._sessions.get(session_id)
            if session is None:
                return None
            session.pages.append(page_bytes)
            session.expires_at_mono = now + self._ttl_seconds
            return session

    async def pop_last_page(self, session_id: str) -> tuple[bool, FlatbedScanSession | None]:
        """Remove the last scanned page; deletes session if empty. Returns (found, remaining_session)."""
        async with self._lock:
            now = time.monotonic()
            self._prune_expired_locked(now)
            session = self._sessions.get(session_id)
            if session is None:
                return False, None
            if session.pages:
                session.pages.pop()
            if not session.pages:
                self._sessions.pop(session_id, None)
                return True, None
            session.expires_at_mono = now + self._ttl_seconds
            return True, session

    async def delete(self, session_id: str) -> bool:
        """Delete a flatbed session by ID; returns True if an entry was removed."""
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
