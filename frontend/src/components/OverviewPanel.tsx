"use client";

import { useState } from "react";
import { OfficeJetVector } from "@/components/PrinterVectors";
import type {
  AlertEntry,
  ConsumableItem,
  DashboardData,
  VirtualInkCalibratePayload,
} from "@/types/printer";

export function buildAlertKey(alert: AlertEntry): string {
  return [alert.alert_id, alert.color, alert.slot, alert.error_code]
    .map((part) => (part || "").trim())
    .join("|");
}

const INK_THEME: Record<string, { name: string; bar: string; ring: string }> = {
  C: { name: "Cyan", bar: "bg-cyan-400", ring: "border-cyan-500/30" },
  M: { name: "Magenta", bar: "bg-pink-500", ring: "border-pink-500/30" },
  Y: { name: "Yellow", bar: "bg-yellow-400", ring: "border-yellow-500/30" },
  K: { name: "Black", bar: "bg-slate-300", ring: "border-slate-600/50" },
};

interface OverviewPanelProps {
  dashboard: DashboardData;
  isOnline: boolean;
  errors: string[];
  compact?: boolean;
  liveScannerState?: string;
  liveAdfState?: string;
  canEditAdmin?: boolean;
  onCalibrateInk: (station: string, payload: VirtualInkCalibratePayload) => Promise<void>;
  onClearVirtualInk: (station: string) => Promise<void>;
  onDismissAlert: (kind: "category" | "alert", key: string) => Promise<void>;
  onRestoreAlerts: (kind?: "category" | "alert", key?: string) => Promise<void>;
}

export function OverviewPanel({
  dashboard,
  isOnline,
  errors,
  compact = false,
  liveScannerState,
  liveAdfState,
  canEditAdmin = true,
  onCalibrateInk,
  onClearVirtualInk,
  onDismissAlert,
  onRestoreAlerts,
}: OverviewPanelProps) {
  const [usePhoto, setUsePhoto] = useState(false);
  const [showDismissed, setShowDismissed] = useState(false);
  const [dismissBusyKey, setDismissBusyKey] = useState("");
  const { device, consumables, status, usage, scanner } = dashboard;
  const dismissedCategories = new Set(dashboard.dismissed_alerts?.categories ?? []);
  const dismissedAlerts = new Set(dashboard.dismissed_alerts?.alerts ?? []);
  const visibleCategories = status.categories.filter((cat) => !dismissedCategories.has(cat));
  const hiddenCategories = status.categories.filter((cat) => dismissedCategories.has(cat));
  const visibleAlerts = status.alerts.filter((alert) => !dismissedAlerts.has(buildAlertKey(alert)));
  const hiddenAlerts = status.alerts.filter((alert) => dismissedAlerts.has(buildAlertKey(alert)));
  const totalDismissedStored = dismissedCategories.size + dismissedAlerts.size;
  const totalDismissedActive = hiddenCategories.length + hiddenAlerts.length;
  const inks = consumables.filter((c) => !c.is_printhead);
  const printheads = consumables.filter((c) => c.is_printhead);
  const effectiveScannerState = liveScannerState || scanner.scanner_state;
  const effectiveAdfState = liveAdfState || scanner.adf_state;
  const adfLoaded = effectiveAdfState.toLowerCase().includes("loaded");
  const ramUsedPct = computeRamPercent(device.memory_available_kb, device.memory_total_kb);

  async function handleDismiss(kind: "category" | "alert", key: string) {
    setDismissBusyKey(`${kind}:${key}`);
    try {
      await onDismissAlert(kind, key);
    } finally {
      setDismissBusyKey("");
    }
  }

  async function handleRestore(kind?: "category" | "alert", key?: string) {
    setDismissBusyKey(`restore:${kind ?? "all"}:${key ?? "all"}`);
    try {
      await onRestoreAlerts(kind, key);
      if (!kind) setShowDismissed(false);
    } finally {
      setDismissBusyKey("");
    }
  }

  const topGridClass = compact
    ? "grid grid-cols-1 gap-4"
    : "grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-12 gap-5";
  const metricGridClass = compact
    ? "grid grid-cols-2 sm:grid-cols-4 gap-2.5"
    : "grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-3";

  return (
    <div className="space-y-4">
      <section className={topGridClass}>
        {/* Column 1: Hardware Unit */}
        <div
          className={`${compact ? "" : "xl:col-span-3"} rounded-2xl border border-slate-800 bg-slate-900/75 p-4 flex flex-col justify-between gap-3`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-widest text-slate-400">
              Hardware Unit
            </span>
            <button
              type="button"
              onClick={() => setUsePhoto((prev) => !prev)}
              className="text-xs text-sky-400 hover:text-sky-300 inline-flex items-center gap-1"
            >
              <i className={`fa-solid ${usePhoto ? "fa-vector-square" : "fa-image"}`} />
              <span>{usePhoto ? "Vector" : "Photo"}</span>
            </button>
          </div>

          <div className="flex items-center justify-center py-1">
            {usePhoto ? (
              <img
                src="/api/printer-icon"
                alt={device.model}
                onError={() => setUsePhoto(false)}
                className="max-h-[145px] w-auto object-contain drop-shadow-[0_12px_24px_rgba(0,0,0,0.6)]"
              />
            ) : (
              <OfficeJetVector
                sku={device.sku}
                online={isOnline}
                adfLoaded={adfLoaded}
                hasAlerts={visibleAlerts.length > 0}
              />
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <HardwareBadge icon="fa-copy" label="Duplex" value={device.duplex_installed ? "Installed" : "None"} />
            <HardwareBadge
              icon="fa-moon"
              label="Quiet"
              value={device.quiet_mode_enabled ? device.quiet_schedule || "On" : "Off"}
            />
            <HardwareBadge icon="fa-barcode" label="Serial" value={device.serial_number || "--"} mono />
            <HardwareBadge
              icon="fa-memory"
              label="RAM"
              value={ramUsedPct !== null ? `${ramUsedPct}%` : "--"}
              mono
            />
          </div>
        </div>

        {/* Column 2: Ink Tanks & Printhead */}
        <div
          className={`${compact ? "" : "xl:col-span-5"} rounded-2xl border border-slate-800 bg-slate-900/75 p-4 sm:p-5 flex flex-col justify-between`}
        >
          <div className="flex items-center justify-between mb-3.5">
            <h2 className="font-display text-sm font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2">
              <i className="fa-solid fa-droplet text-sky-400" />
              Ink Tanks &amp; Printhead
            </h2>
            {usage.total_ink_used_ml !== null && (
              <span className="font-mono text-xs text-slate-400">
                Lifetime: {usage.total_ink_used_ml} mL
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {inks.map((item, idx) => (
              <InkCartridgeCard
                key={`${item.station || item.label}-${idx}`}
                item={item}
                canCalibrate={canEditAdmin}
                onCalibrate={onCalibrateInk}
                onClear={onClearVirtualInk}
              />
            ))}
          </div>

          {printheads.length > 0 && (
            <div className="mt-3.5 pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              {printheads.map((head, idx) => (
                <div key={`${head.label}-${idx}`} className="flex items-center gap-2 text-slate-300">
                  <i className="fa-solid fa-microchip text-emerald-400" />
                  <span>Printhead ({head.label})</span>
                  <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-emerald-300 font-medium">
                    {head.state.toUpperCase()}
                  </span>
                  {head.install_date && (
                    <span className="font-mono text-slate-500">{head.install_date}</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Column 3: Active Alerts & State */}
        <div
          className={`${compact ? "" : "lg:col-span-2 xl:col-span-4"} rounded-2xl border border-slate-800 bg-slate-900/75 p-4 sm:p-5 flex flex-col justify-between`}
        >
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3.5">
              <h2 className="font-display text-sm font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2">
                <i className="fa-solid fa-bell text-amber-400" />
                Active Alerts &amp; State
              </h2>
              {totalDismissedStored > 0 && (
                <button
                  type="button"
                  onClick={() => setShowDismissed((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950/70 hover:border-slate-500 px-2 py-1 font-mono text-[10px] text-slate-400 hover:text-slate-200 transition"
                >
                  <i className={`fa-solid ${showDismissed ? "fa-eye-slash" : "fa-eye"} text-[9px]`} />
                  <span>
                    {totalDismissedActive > 0
                      ? `${totalDismissedActive} dismissed`
                      : `${totalDismissedStored} saved`}
                  </span>
                </button>
              )}
            </div>

            {visibleCategories.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-3">
                {visibleCategories.map((cat) => (
                  <span
                    key={cat}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800/80 pl-2.5 pr-1.5 py-0.5 text-xs text-slate-300"
                  >
                    <span className="break-words">{humanize(cat)}</span>
                    <button
                      type="button"
                      disabled={dismissBusyKey === `category:${cat}`}
                      onClick={() => void handleDismiss("category", cat)}
                      title={`Dismiss "${humanize(cat)}" state`}
                      aria-label={`Dismiss ${humanize(cat)} state`}
                      className="rounded-full p-0.5 text-slate-500 hover:bg-slate-700 hover:text-slate-100 disabled:opacity-40 transition"
                    >
                      <i className="fa-solid fa-xmark text-[10px]" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div className="space-y-2">
              {visibleAlerts.length === 0 ? (
                <p className="text-xs text-emerald-400">
                  {hiddenAlerts.length > 0
                    ? "All active hardware alerts dismissed."
                    : "No active hardware alerts."}
                </p>
              ) : (
                visibleAlerts.map((alert, idx) => {
                  const key = buildAlertKey(alert);
                  return (
                    <div
                      key={`${key}-${idx}`}
                      className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-amber-200 break-words">{humanize(alert.alert_id)}</p>
                        <p className="text-amber-300/75 mt-0.5 break-words">
                          {[alert.color, alert.slot ? `Slot ${alert.slot}` : "", alert.error_code]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="rounded-md bg-slate-950/60 px-2 py-0.5 font-mono text-[10px] text-amber-300">
                          {alert.severity}
                        </span>
                        <button
                          type="button"
                          disabled={dismissBusyKey === `alert:${key}`}
                          onClick={() => void handleDismiss("alert", key)}
                          title="Dismiss alert (persists across restarts)"
                          aria-label={`Dismiss ${humanize(alert.alert_id)} alert`}
                          className="rounded-md p-1 text-amber-300/70 hover:bg-amber-500/20 hover:text-amber-100 disabled:opacity-40 transition"
                        >
                          <i className="fa-solid fa-xmark text-[11px]" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {showDismissed && totalDismissedStored > 0 && (
              <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/75 p-3 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                    Dismissed Items (Persisted)
                  </span>
                  <button
                    type="button"
                    disabled={Boolean(dismissBusyKey)}
                    onClick={() => void handleRestore()}
                    className="rounded-md border border-slate-700 bg-slate-900 hover:border-sky-500/50 px-2 py-0.5 text-[10px] font-medium text-sky-300 disabled:opacity-40 transition"
                  >
                    Restore All
                  </button>
                </div>

                {(dashboard.dismissed_alerts?.categories ?? []).length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {(dashboard.dismissed_alerts?.categories ?? []).map((cat) => (
                      <button
                        key={`rest-cat-${cat}`}
                        type="button"
                        disabled={Boolean(dismissBusyKey)}
                        onClick={() => void handleRestore("category", cat)}
                        title="Click to restore state badge"
                        className="inline-flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-900 hover:border-sky-500/50 px-2.5 py-0.5 text-[11px] text-slate-400 hover:text-slate-200 transition"
                      >
                        <i className="fa-solid fa-rotate-left text-[9px] text-sky-400" />
                        <span className="break-words">{humanize(cat)}</span>
                      </button>
                    ))}
                  </div>
                )}

                {(dashboard.dismissed_alerts?.alerts ?? []).length > 0 && (
                  <div className="space-y-1.5">
                    {(dashboard.dismissed_alerts?.alerts ?? []).map((rawKey) => {
                      const [idPart, colorPart, slotPart, codePart] = rawKey.split("|");
                      const detail = [colorPart, slotPart ? `Slot ${slotPart}` : "", codePart]
                        .filter(Boolean)
                        .join(" · ");
                      return (
                        <div
                          key={`rest-alert-${rawKey}`}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1.5"
                        >
                          <div className="min-w-0 flex-1">
                            <span className="text-slate-300 break-words">
                              {humanize(idPart || rawKey)}
                            </span>
                            {detail && (
                              <span className="ml-1.5 font-mono text-[10px] text-slate-500 break-words">
                                {detail}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={Boolean(dismissBusyKey)}
                            onClick={() => void handleRestore("alert", rawKey)}
                            className="shrink-0 text-[10px] font-medium text-sky-400 hover:text-sky-300 disabled:opacity-40"
                          >
                            Restore
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {errors.length > 0 && (
            <div className="mt-3 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 font-mono text-xs text-rose-300 space-y-1 break-words">
              {errors.map((err, idx) => (
                <div key={`${idx}-${err}`}>{err}</div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Full-width 8-tile Telemetry Strip */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 sm:p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-display text-sm font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2">
            <i className="fa-solid fa-chart-column text-indigo-400" />
            Lifetime Telemetry
          </h2>
          <span className="font-mono text-xs text-slate-400">
            Scanner: {effectiveScannerState} · ADF: {effectiveAdfState.replace(/^ScannerAdf/i, "")}
          </span>
        </div>

        <div className={metricGridClass}>
          <MetricTile icon="fa-file-lines" label="Total Pages" value={usage.total_impressions} />
          <MetricTile icon="fa-palette" label="Color" value={usage.color_impressions} />
          <MetricTile icon="fa-circle-half-stroke" label="Mono" value={usage.monochrome_impressions} />
          <MetricTile icon="fa-book-open" label="Duplex" value={usage.duplex_sheets} />
          <MetricTile icon="fa-expand" label="Total Scans" value={usage.scans} />
          <MetricTile icon="fa-layer-group" label="ADF Scans" value={usage.adf_scans} />
          <MetricTile icon="fa-square" label="Flatbed" value={usage.flatbed_scans} />
          <MetricTile icon="fa-triangle-exclamation" label="Paper Jams" value={usage.jams} />
        </div>
      </section>
    </div>
  );
}

function InkCartridgeCard({
  item,
  canCalibrate,
  onCalibrate,
  onClear,
}: {
  item: ConsumableItem;
  canCalibrate: boolean;
  onCalibrate: (station: string, payload: VirtualInkCalibratePayload) => Promise<void>;
  onClear: (station: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState("");
  const [capInput, setCapInput] = useState(String(item.virtual_gauge?.capacity_ml ?? item.capacity_ml ?? 10.4));
  const [pctInput, setPctInput] = useState("100");

  const key = item.label.trim().charAt(0).toUpperCase();
  const theme = INK_THEME[key] ?? { name: item.label, bar: "bg-sky-400", ring: "border-slate-700" };
  const vg = item.virtual_gauge;
  const displayPct = vg ? vg.estimated_pct : item.level;
  const unreported = displayPct === null;

  function openEditor() {
    setCapInput(String(vg?.capacity_ml ?? item.capacity_ml ?? 10.4));
    setPctInput(vg ? String(vg.estimated_pct) : "100");
    setErrMsg("");
    setEditing((prev) => !prev);
  }

  async function handleSave() {
    const capacity = Number(capInput);
    const rawPct = pctInput.trim() === "" ? NaN : Number(pctInput);
    if (!Number.isFinite(rawPct) || rawPct < 0 || rawPct > 100) {
      setErrMsg("Enter a percentage between 0 and 100.");
      return;
    }
    const startingPct = Math.round(rawPct);
    if (!Number.isFinite(capacity) || capacity <= 0.5) {
      setErrMsg("Enter a valid mL capacity.");
      return;
    }
    setSaving(true);
    setErrMsg("");
    try {
      await onCalibrate(item.station, { capacity_ml: capacity, starting_pct: startingPct });
      setEditing(false);
    } catch (error) {
      setErrMsg(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  async function handleClear() {
    setSaving(true);
    setErrMsg("");
    try {
      await onClear(item.station);
      setEditing(false);
    } catch (error) {
      setErrMsg(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={`rounded-xl border ${theme.ring} bg-slate-950/70 p-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${theme.bar}`} />
          <span className="text-sm font-semibold text-slate-100 break-words">{theme.name}</span>
          {item.product_number && (
            <span className="font-mono text-[10px] text-slate-500">{item.product_number}</span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {vg && (
            <span
              className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-sky-300"
              title={`Drop-tracked (${vg.nl_per_drop} nL/count · ${vg.used_ml} mL used since swap)`}
            >
              EST
            </span>
          )}
          <span className="font-mono text-sm font-semibold text-white">
            {unreported ? "N/A" : `${vg ? "~" : ""}${displayPct}%`}
          </span>
          {item.station && canCalibrate && (
            <button
              type="button"
              onClick={openEditor}
              title="Mark cartridge swapped or calibrate virtual ink level"
              className={`rounded-md p-1 text-[11px] transition ${
                editing
                  ? "bg-sky-500/20 text-sky-300"
                  : "text-slate-500 hover:bg-slate-800 hover:text-sky-300"
              }`}
            >
              <i className="fa-solid fa-arrows-rotate" />
            </button>
          )}
        </div>
      </div>

      <div className={`h-2 w-full overflow-hidden rounded-full bg-slate-800 ${unreported ? "ink-hatch" : ""}`}>
        <div
          className={`h-full rounded-full transition-all duration-300 ${theme.bar}`}
          style={{ width: `${Math.max(0, Math.min(100, displayPct ?? 0))}%` }}
        />
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-400">
        <span>
          {humanize(item.state)}
          {!vg && item.raw_level !== null ? ` · Raw ${item.raw_level}%` : ""}
        </span>
        <span className="font-mono text-slate-500">
          {vg
            ? `${vg.remaining_ml.toFixed(1)}/${vg.capacity_ml.toFixed(1)} mL`
            : item.capacity_ml
              ? `${item.capacity_ml} mL`
              : ""}
          {item.hp_drops ? ` · ${(item.hp_drops / 1_000_000).toFixed(1)}M` : ""}
        </span>
      </div>

      {editing && (
        <div className="mt-2.5 pt-2.5 border-t border-slate-800 space-y-2 text-[11px]">
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1 text-slate-400">
              <span>Current %</span>
              <input
                type="number"
                min={0}
                max={100}
                value={pctInput}
                onChange={(e) => setPctInput(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-100"
              />
            </label>
            <label className="flex flex-col gap-1 text-slate-400">
              <span>Tank (mL)</span>
              <input
                type="number"
                min={1}
                max={250}
                step="0.1"
                value={capInput}
                onChange={(e) => setCapInput(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-100"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-50 px-2.5 py-1 font-semibold text-slate-950"
            >
              {saving ? "Saving..." : "Save Baseline"}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => setPctInput("100")}
              className="rounded-lg border border-slate-700 bg-slate-900 hover:border-slate-500 px-2 py-1 text-slate-300"
            >
              100% Full
            </button>
            {vg && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleClear()}
                className="ml-auto rounded-lg border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 px-2 py-1 text-rose-300"
              >
                Use Chip
              </button>
            )}
          </div>
          {errMsg && <p className="font-mono text-[10px] text-rose-300">{errMsg}</p>}
        </div>
      )}
    </div>
  );
}

function HardwareBadge({
  icon,
  label,
  value,
  mono,
}: {
  icon: string;
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
      <div className="text-[10px] uppercase tracking-wider text-slate-500 flex flex-wrap items-center gap-1">
        <i className={`fa-solid ${icon} text-sky-400/80 shrink-0`} />
        <span>{label}</span>
      </div>
      <div className={`mt-0.5 text-slate-200 ${mono ? "font-mono break-all" : "font-medium break-words"}`}>
        {value}
      </div>
    </div>
  );
}

function MetricTile({ icon, label, value }: { icon: string; label: string; value: number | null }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5">
      <div className="flex items-center justify-between text-slate-500 text-[11px] mb-0.5">
        <span>{label}</span>
        <i className={`fa-solid ${icon} text-slate-600`} />
      </div>
      <div className="font-mono text-base font-bold text-white">
        {value === null ? "--" : value.toLocaleString()}
      </div>
    </div>
  );
}

function computeRamPercent(avail: number | null, total: number | null): number | null {
  if (avail === null || total === null || total <= 0) return null;
  return Math.round(((total - avail) / total) * 100);
}

function humanize(token: string): string {
  const spaced = token.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/HP/g, "HP ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).trim();
}
