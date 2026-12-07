"use client";

import { useEffect, useState } from "react";
import type { ConsumableItem, DashboardData, QuietModePayload } from "@/types/printer";

interface SystemDetailsPanelProps {
  dashboard: DashboardData;
  quietBusy: boolean;
  quietFeedback: { ok: boolean; text: string } | null;
  onSaveQuietMode: (payload: QuietModePayload) => Promise<void>;
}

export function SystemDetailsPanel({
  dashboard,
  quietBusy,
  quietFeedback,
  onSaveQuietMode,
}: SystemDetailsPanelProps) {
  const { device, supply_system: supply, consumables, usage } = dashboard;
  const [enabled, setEnabled] = useState(device.quiet_mode_enabled);
  const [schedEnabled, setSchedEnabled] = useState(device.quiet_schedule_enabled);
  const [startTime, setStartTime] = useState(device.quiet_start_time || "22:00");
  const [stopTime, setStopTime] = useState(device.quiet_stop_time || "08:00");
  const [quietDirty, setQuietDirty] = useState(false);
  const [expandedRaw, setExpandedRaw] = useState<string | null>(null);

  useEffect(() => {
    if (quietDirty) return;
    setEnabled(device.quiet_mode_enabled);
    setSchedEnabled(device.quiet_schedule_enabled);
    setStartTime(device.quiet_start_time || "22:00");
    setStopTime(device.quiet_stop_time || "08:00");
  }, [device, quietDirty]);

  const inks = consumables.filter((c) => !c.is_printhead);

  return (
    <div className="space-y-5">
      {/* Quiet Mode Control Card */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h2 className="font-display text-base font-semibold text-white flex items-center gap-2.5">
            <i className="fa-solid fa-moon text-indigo-400" />
            Quiet Print Mode &amp; Schedule
          </h2>
          <span className="font-mono text-xs text-slate-400">
            {usage.quiet_mode_impressions ?? 0} quiet pages printed · Active now:{" "}
            {device.quiet_schedule_active ? "Yes" : "No"}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-3 flex flex-col gap-1.5">
            <span className="text-xs text-slate-400">Quiet Print Mode</span>
            <button
              type="button"
              onClick={() => {
                setEnabled((v) => !v);
                setQuietDirty(true);
              }}
              className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition ${
                enabled
                  ? "border-indigo-500 bg-indigo-500/20 text-indigo-200"
                  : "border-slate-700 bg-slate-950 text-slate-400"
              }`}
            >
              {enabled ? "Enabled" : "Disabled"}
            </button>
          </div>

          <div className="md:col-span-3 flex flex-col gap-1.5">
            <span className="text-xs text-slate-400">Scheduled Window</span>
            <button
              type="button"
              disabled={!enabled}
              onClick={() => {
                setSchedEnabled((v) => !v);
                setQuietDirty(true);
              }}
              className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition disabled:opacity-40 ${
                schedEnabled && enabled
                  ? "border-sky-500 bg-sky-500/20 text-sky-200"
                  : "border-slate-700 bg-slate-950 text-slate-400"
              }`}
            >
              {schedEnabled ? "Scheduled" : "Always On"}
            </button>
          </div>

          <label className="md:col-span-2 flex flex-col gap-1.5 text-xs text-slate-400 min-w-0">
            <span>Start (UTC)</span>
            <input
              type="time"
              value={startTime}
              disabled={!enabled || !schedEnabled}
              onChange={(e) => {
                setStartTime(e.target.value);
                setQuietDirty(true);
              }}
              className="w-full min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 disabled:opacity-40"
            />
          </label>

          <label className="md:col-span-2 flex flex-col gap-1.5 text-xs text-slate-400 min-w-0">
            <span>Stop (UTC)</span>
            <input
              type="time"
              value={stopTime}
              disabled={!enabled || !schedEnabled}
              onChange={(e) => {
                setStopTime(e.target.value);
                setQuietDirty(true);
              }}
              className="w-full min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 disabled:opacity-40"
            />
          </label>

          <div className="md:col-span-2">
            <button
              type="button"
              disabled={quietBusy}
              onClick={() => {
                setQuietDirty(false);
                void onSaveQuietMode({
                  enabled,
                  schedule_enabled: schedEnabled,
                  start_time: startTime,
                  stop_time: stopTime,
                });
              }}
              className="w-full rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 px-4 py-2.5 text-xs font-semibold text-slate-950 transition"
            >
              {quietBusy ? "Applying..." : "Apply"}
            </button>
          </div>
        </div>

        {quietFeedback && (
          <div
            className={`mt-3 rounded-xl border px-3.5 py-2 font-mono text-xs ${
              quietFeedback.ok
                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                : "border-rose-500/35 bg-rose-500/10 text-rose-300"
            }`}
          >
            {quietFeedback.text}
          </div>
        )}
      </section>

      {/* Software & Hardware Specifications */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <SpecCard
          title="Software & Firmware"
          icon="fa-code-branch"
          rows={[
            ["Firmware Build", device.firmware],
            ["Firmware Date", device.firmware_date || "--"],
            ["LEDM Schema", `${device.ledm_revision || "--"} (${device.ledm_date || "--"})`],
            ["OOBE / Admin Lock", `${device.oobe_phase || "--"} · Password ${device.password_set ? "Set" : "Unset"}`],
            ["Device Clock", device.device_timestamp || "--"],
            ["Locale / Languages", `${device.region || "--"} (${device.language}) · ${device.available_languages_count} langs`],
            ["Region Code", `Region ${device.region_id || "--"} (${device.region_attempts_remaining ?? "--"} changes left)`],
            ["Power Policy", `Save: ${device.power_save_timeout || "--"} · AutoOff: ${device.auto_off_time || "--"}`],
            ["Deep Sleep", device.deep_sleep_mode || "--"],
          ]}
        />

        <SpecCard
          title="Hardware & Memory"
          icon="fa-microchip"
          rows={[
            ["Model / SKU", `${device.model} · SKU ${device.sku || "--"}`],
            ["Product / Service ID", `${device.product_number || "--"} · Service ${device.service_id || "--"}`],
            ["Serial Number", device.serial_number || "--"],
            ["Derivative", `${device.derivative_number || "--"} (${device.derivative_status || "--"})`],
            ["Manufactured", `${device.manufacturer_date || "--"} · Series ${device.woobe_series_id || "--"}`],
            ["UUID", device.uuid || "--"],
            ["System Memory", formatMem(device.memory_available_kb, device.memory_total_kb)],
            ["DIMM RAM / ROM", `${formatKb(device.ram_capacity_kb)} RAM · ${formatKb(device.rom_capacity_kb)} ROM`],
            ["Modules", `Duplex: ${device.duplex_installed ? device.duplex_binding : "None"} · Fax: ${device.fax_installed ? "Yes" : "No"}`],
            ["Control Panel", `${device.display_type || "--"} · Contrast ${device.display_contrast ?? "--"} · ${device.control_panel_access || "--"}`],
          ]}
        />
      </section>

      {/* Extended Cartridge Inspector */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h2 className="font-display text-base font-semibold text-white flex items-center gap-2.5">
            <i className="fa-solid fa-vials text-sky-400" />
            Extended Cartridge &amp; Chip Telemetry
          </h2>
          <div className="flex flex-wrap gap-2 font-mono text-[11px] text-slate-400">
            <span>Chip Info: {supply.chip_info_mode || "--"}</span>
            <span>· Anti-Theft: {supply.anti_theft_mode || "--"}</span>
            <span>· Alignment: {supply.alignment_mode || "--"}</span>
            <span>· IK: {supply.ik_code || "--"}</span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {inks.map((item) => (
            <ExtendedCartridgeCard
              key={`${item.station}-${item.label}`}
              item={item}
              supported={supply.supported_models[item.label] || []}
              showRaw={expandedRaw === item.station}
              onToggleRaw={() =>
                setExpandedRaw((cur) => (cur === item.station ? null : item.station))
              }
            />
          ))}
        </div>
      </section>
    </div>
  );
}

function SpecCard({
  title,
  icon,
  rows,
}: {
  title: string;
  icon: string;
  rows: Array<[string, string]>;
}) {
  return (
    <div className="min-w-0 rounded-2xl border border-slate-800 bg-slate-900/75 p-5">
      <h2 className="font-display text-sm font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2 mb-3.5">
        <i className={`fa-solid ${icon} text-sky-400`} />
        {title}
      </h2>
      <dl className="divide-y divide-slate-800/80 text-xs">
        {rows.map(([label, value]) => (
          <div key={label} className="py-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <dt className="text-slate-400 shrink-0">{label}</dt>
            <dd className="min-w-0 font-mono text-slate-100 text-right break-all">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function ExtendedCartridgeCard({
  item,
  supported,
  showRaw,
  onToggleRaw,
}: {
  item: ConsumableItem;
  supported: string[];
  showRaw: boolean;
  onToggleRaw: () => void;
}) {
  const details: Array<[string, string]> = [
    ["Slot / Model", `Slot ${item.station} · ${item.product_number || "--"} (${item.family_name || "--"})`],
    ["Serial / Region", `${item.serial_number || "--"} · Region ${item.region_id || "--"}`],
    ["Manufacturer", `${item.manufacturer || "--"} (${item.manufacture_date || "--"})`],
    ["Installed / Used", `${item.install_date || "--"} · Last ${item.last_used_date || "--"}`],
    ["Capacity / Level", `${item.capacity_ml ?? "--"} mL · Reported ${item.level ?? "N/A"}% · Raw ${item.raw_level ?? "N/A"}%`],
    ["Drops (Print / Svc)", `${fmtNum(item.hp_drops)} / ${fmtNum(item.service_drops)}`],
    ["Primes (Tot / L0-2)", `${fmtNum(item.prime_events)} (${item.prime_l0 ?? "-"}/${item.prime_l1 ?? "-"}/${item.prime_l2 ?? "-"})`],
    ["Slot History", `${item.cumulative_count ?? "--"} carts · ${item.cumulative_used_ml ?? "--"} mL · Alerts ${item.post_ink_alerts ?? 0}`],
    ["Status Bits", item.status_bits || "--"],
    ["Unique ID", item.unique_id || "--"],
  ];

  if (item.virtual_gauge) {
    const vg = item.virtual_gauge;
    details.push([
      "Virtual Gauge",
      `~${vg.estimated_pct}% (${vg.remaining_ml}/${vg.capacity_ml} mL · ${vg.drops_used.toLocaleString()} drops @ ${vg.nl_per_drop} nL)`,
    ]);
  }

  return (
    <div className="min-w-0 rounded-xl border border-slate-800 bg-slate-950/70 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-display text-sm font-bold text-white">Cartridge {item.label}</span>
          <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-sky-300">
            {item.state}
          </span>
          {item.is_refilled && (
            <span className="rounded-md bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] text-amber-300">
              Refilled
            </span>
          )}
        </div>
        {supported.length > 0 && (
          <span className="font-mono text-[10px] text-slate-500">Fits: {supported.join(", ")}</span>
        )}
      </div>

      <dl className="divide-y divide-slate-800/60 text-[11px]">
        {details.map(([k, v]) => (
          <div key={k} className="py-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <dt className="text-slate-500 shrink-0">{k}</dt>
            <dd className="min-w-0 font-mono text-slate-200 text-right break-all">
              {v}
            </dd>
          </div>
        ))}
      </dl>

      {item.raw_data_hex && (
        <div className="mt-3 pt-2.5 border-t border-slate-800">
          <button
            type="button"
            onClick={onToggleRaw}
            className="text-[11px] text-sky-400 hover:text-sky-300 font-mono"
          >
            {showRaw ? "Hide Raw Chip Hex" : "Inspect Raw Chip Hex"}
          </button>
          {showRaw && (
            <pre className="mt-2 max-h-28 overflow-auto rounded-lg bg-black/60 p-2 font-mono text-[10px] text-slate-400 break-all whitespace-pre-wrap">
              {item.raw_data_hex}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

function fmtNum(val: number | null): string {
  return val === null ? "--" : val.toLocaleString();
}

function formatKb(kb: number | null): string {
  return kb === null ? "--" : `${(kb / 1024).toFixed(1)} MB`;
}

function formatMem(avail: number | null, total: number | null): string {
  if (avail === null || total === null) return "--";
  const used = total - avail;
  return `${(used / 1024).toFixed(1)} / ${(total / 1024).toFixed(0)} MB (${Math.round((used / total) * 100)}%)`;
}
