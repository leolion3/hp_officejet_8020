"""Async JSON persistence and drop-based virtual ink gauge calculations."""

from __future__ import annotations

import asyncio
import json
import os
import tempfile
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Protocol

from app.schemas import ConsumableItem, VirtualInkGauge

DEFAULT_BLACK_NL_PER_DROP = 10.0
DEFAULT_COLOR_NL_PER_DROP = 6.0


@dataclass(frozen=True)
class VirtualInkBaseline:
    """Persisted drop-counter baseline recorded when a cartridge is swapped or calibrated."""

    station: str
    label: str
    baseline_drops: int
    capacity_ml: float
    starting_pct: int
    calibrated_at: str


class VirtualInkStore(Protocol):
    """Public persistence boundary consumed by the printer gateway."""

    async def load_all(self) -> dict[str, VirtualInkBaseline]: ...

    async def save_slot(self, baseline: VirtualInkBaseline) -> dict[str, VirtualInkBaseline]: ...

    async def delete_slot(self, station: str) -> dict[str, VirtualInkBaseline]: ...


class JsonVirtualInkStore:
    """Thread-safe, atomic JSON file store for virtual ink baselines."""

    def __init__(self, store_path: Path) -> None:
        self._store_path = store_path
        self._lock = asyncio.Lock()

    async def load_all(self) -> dict[str, VirtualInkBaseline]:
        """Load all persisted virtual ink baselines from disk.

        Hoare Triple:
            {P}: store_path is a valid filesystem path (file may not yet exist).
            C:   Acquire async lock and deserialize JSON off the event loop.
            {Q}: Returns station-keyed dict of valid VirtualInkBaseline entries.
        """
        async with self._lock:
            return await asyncio.to_thread(self._read_records_sync)

    async def save_slot(self, baseline: VirtualInkBaseline) -> dict[str, VirtualInkBaseline]:
        """Persist or overwrite a single cartridge slot baseline atomically.

        Hoare Triple:
            {P}: baseline contains valid station, drops >= 0, capacity_ml > 0, pct in 0..100.
            C:   Read existing map, upsert baseline.station, write atomically via os.replace.
            {Q}: Baseline is durable on disk; returns full updated baseline map.
        """
        async with self._lock:
            return await asyncio.to_thread(self._save_slot_sync, baseline)

    async def delete_slot(self, station: str) -> dict[str, VirtualInkBaseline]:
        """Remove a slot's virtual baseline so the UI falls back to chip telemetry.

        Hoare Triple:
            {P}: station is a non-empty slot identifier string.
            C:   Read existing map, pop station if present, write atomically.
            {Q}: Station no longer exists on disk; returns remaining baseline map.
        """
        async with self._lock:
            return await asyncio.to_thread(self._delete_slot_sync, station)

    def _save_slot_sync(self, baseline: VirtualInkBaseline) -> dict[str, VirtualInkBaseline]:
        records = self._read_records_sync()
        records[baseline.station] = baseline
        self._write_records_sync(records)
        return records

    def _delete_slot_sync(self, station: str) -> dict[str, VirtualInkBaseline]:
        records = self._read_records_sync()
        records.pop(station, None)
        self._write_records_sync(records)
        return records

    def _read_records_sync(self) -> dict[str, VirtualInkBaseline]:
        if not self._store_path.exists():
            return {}
        try:
            raw = json.loads(self._store_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {}
        return _parse_baseline_map(raw) if isinstance(raw, dict) else {}

    def _write_records_sync(self, records: dict[str, VirtualInkBaseline]) -> None:
        self._store_path.parent.mkdir(parents=True, exist_ok=True)
        serialized = json.dumps({k: asdict(v) for k, v in records.items()}, indent=2)
        fd, tmp_name = tempfile.mkstemp(dir=self._store_path.parent, suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                handle.write(serialized)
            os.replace(tmp_name, self._store_path)
        except OSError:
            _unlink_quietly(tmp_name)
            raise


def apply_virtual_gauges(
    consumables: list[ConsumableItem],
    baselines: dict[str, VirtualInkBaseline],
    calibration: tuple[float, float],
) -> list[ConsumableItem]:
    """Attach computed VirtualInkGauge estimates to calibrated ink consumables.

    Hoare Triple:
        {P}: consumables is a parsed list; calibration holds positive (black_nl, color_nl).
        C:   Compute remaining mL and percentage from drop deltas for each calibrated slot.
        {Q}: Returns new list with virtual_gauge attached to matching non-printhead items.
    """
    return [_attach_gauge_if_calibrated(item, baselines, calibration) for item in consumables]


def total_channel_drops(item: ConsumableItem) -> int:
    """Return combined print and service drop counts for a cartridge channel."""
    return (item.hp_drops or 0) + (item.service_drops or 0)


def _attach_gauge_if_calibrated(
    item: ConsumableItem,
    baselines: dict[str, VirtualInkBaseline],
    calibration: tuple[float, float],
) -> ConsumableItem:
    baseline = None if item.is_printhead else baselines.get(item.station)
    if baseline is None:
        return item
    gauge = _compute_virtual_gauge(item, baseline, calibration)
    return item.model_copy(update={"virtual_gauge": gauge})


def _compute_virtual_gauge(
    item: ConsumableItem,
    baseline: VirtualInkBaseline,
    calibration: tuple[float, float],
) -> VirtualInkGauge:
    black_nl, color_nl = calibration
    nl_per_drop = black_nl if item.label.upper() == "K" else color_nl
    drops_used = max(0, total_channel_drops(item) - baseline.baseline_drops)
    used_ml = round((drops_used * nl_per_drop) / 1_000_000.0, 2)
    starting_ml = baseline.capacity_ml * (baseline.starting_pct / 100.0)
    remaining_ml = round(max(0.0, starting_ml - used_ml), 2)
    pct_ratio = (remaining_ml / baseline.capacity_ml) * 100.0 if baseline.capacity_ml > 0 else 0.0
    estimated_pct = int(round(max(0.0, min(100.0, pct_ratio))))
    return VirtualInkGauge(
        estimated_pct=estimated_pct,
        remaining_ml=remaining_ml,
        used_ml=used_ml,
        capacity_ml=baseline.capacity_ml,
        starting_pct=baseline.starting_pct,
        drops_used=drops_used,
        nl_per_drop=round(nl_per_drop, 2),
        calibrated_at=baseline.calibrated_at,
    )


def _parse_baseline_map(raw: dict[str, object]) -> dict[str, VirtualInkBaseline]:
    candidates = (_coerce_baseline(station, entry) for station, entry in raw.items())
    return {item.station: item for item in candidates if item is not None}


def _coerce_baseline(station: str, entry: object) -> VirtualInkBaseline | None:
    if not isinstance(entry, dict):
        return None
    try:
        return VirtualInkBaseline(
            station=str(entry.get("station", station)),
            label=str(entry.get("label", "")),
            baseline_drops=int(entry["baseline_drops"]),
            capacity_ml=float(entry["capacity_ml"]),
            starting_pct=int(entry["starting_pct"]),
            calibrated_at=str(entry.get("calibrated_at", "")),
        )
    except (KeyError, TypeError, ValueError):
        return None


def _unlink_quietly(path: str) -> None:
    try:
        os.unlink(path)
    except OSError:
        pass
