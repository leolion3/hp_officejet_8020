"""Persistent JSON storage for dismissed active printer alerts and status categories."""

from __future__ import annotations

import asyncio
import json
import os
import tempfile
from pathlib import Path
from typing import Literal

from app.schemas import DismissedAlertsState


class JsonDismissedAlertsStore:
    """Thread-safe atomic JSON store for dismissed Overview alerts and states."""

    def __init__(self, path: Path) -> None:
        self._path = path
        self._lock = asyncio.Lock()

    async def load(self) -> DismissedAlertsState:
        """Return currently persisted dismissed state categories and alert keys."""
        async with self._lock:
            return await asyncio.to_thread(self._read_sync)

    async def dismiss(self, kind: Literal["category", "alert"], key: str) -> DismissedAlertsState:
        """Persist a dismissed category or alert key (idempotent)."""
        clean_key = key.strip()
        async with self._lock:
            state = await asyncio.to_thread(self._read_sync)
            if clean_key:
                if kind == "category":
                    if clean_key not in state.categories:
                        state.categories.append(clean_key)
                else:
                    if clean_key not in state.alerts:
                        state.alerts.append(clean_key)
                await asyncio.to_thread(self._write_sync, state)
            return state

    async def restore(
        self, kind: Literal["category", "alert"] | None = None, key: str | None = None
    ) -> DismissedAlertsState:
        """Restore a specific dismissed item, all items of a kind, or everything."""
        clean_key = key.strip() if key is not None else None
        async with self._lock:
            state = await asyncio.to_thread(self._read_sync)
            if kind is None:
                state = DismissedAlertsState()
            elif kind == "category":
                if not clean_key:
                    state.categories = []
                else:
                    state.categories = [c for c in state.categories if c != clean_key]
            else:
                if not clean_key:
                    state.alerts = []
                else:
                    state.alerts = [a for a in state.alerts if a != clean_key]
            await asyncio.to_thread(self._write_sync, state)
            return state

    def _read_sync(self) -> DismissedAlertsState:
        if not self._path.exists():
            return DismissedAlertsState()
        try:
            raw = json.loads(self._path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return DismissedAlertsState()
        if not isinstance(raw, dict):
            return DismissedAlertsState()
        cats = [str(c) for c in raw.get("categories", []) if isinstance(c, str) and c.strip()]
        alerts = [str(a) for a in raw.get("alerts", []) if isinstance(a, str) and a.strip()]
        return DismissedAlertsState(categories=cats, alerts=alerts)

    def _write_sync(self, state: DismissedAlertsState) -> None:
        payload = json.dumps(state.model_dump(), indent=2)
        try:
            self._path.parent.mkdir(parents=True, exist_ok=True)
            fd, tmp_name = tempfile.mkstemp(dir=self._path.parent, suffix=".tmp")
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as handle:
                    handle.write(payload)
                os.replace(tmp_name, self._path)
            except OSError:
                try:
                    os.unlink(tmp_name)
                except OSError:
                    pass
                raise
        except OSError:
            pass
