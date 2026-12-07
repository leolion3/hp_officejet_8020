"use client";

import { useEffect, useState } from "react";
import type { ControlApiClient } from "@/lib/controlApi";
import type { ControlSnapshot, CopyDefaults, DevicePolicy, PrintDefaults } from "@/types/control";

const CLEANING_JOBS = [
  { id: "cleaningPage", label: "Clean Printhead L1", icon: "fa-spray-can-sparkles" },
  { id: "cleaningPageLevel2", label: "Deep Clean L2", icon: "fa-droplet" },
  { id: "cleaningPageLevel3", label: "Max Clean L3", icon: "fa-fire-flame-curved" },
  { id: "ribSmearCleaningPage", label: "Clean Smear", icon: "fa-broom" },
  { id: "cleaningVerificationPage", label: "Verify Clean", icon: "fa-check-double" },
  { id: "pqDiagnosticsPage", label: "PQ Diagnostics", icon: "fa-swatchbook" },
];

const REPORT_JOBS = [
  { id: "configurationPage", label: "Printer Status" },
  { id: "extendedConfigurationPage", label: "Extended Config" },
  { id: "networkSummary", label: "Network Summary" },
  { id: "networkDiagnosticPage", label: "Network Diag" },
  { id: "wirelessNetworkPage", label: "Wireless Test" },
  { id: "eventLogReport", label: "Event Log" },
  { id: "diagnosticsPage", label: "Diagnostics" },
  { id: "demoPage", label: "Demo Page" },
  { id: "wifiDirectGuide", label: "Wi-Fi Direct Guide" },
  { id: "scantoComputerReport", label: "Scan-to-PC Report" },
];

interface MaintenancePanelProps {
  api: ControlApiClient;
  snapshot: ControlSnapshot;
  onRefresh: () => Promise<void>;
}

export function MaintenancePanel({ api, snapshot, onRefresh }: MaintenancePanelProps) {
  const [traySize, setTraySize] = useState(snapshot.tray.media_size);
  const [trayType, setTrayType] = useState(snapshot.tray.media_type);
  const [trayLock, setTrayLock] = useState(snapshot.tray.tray_lock);
  const [printCfg, setPrintCfg] = useState<PrintDefaults>(snapshot.print_defaults);
  const [copyCfg, setCopyCfg] = useState<CopyDefaults>(snapshot.copy_defaults);
  const [policy, setPolicy] = useState<DevicePolicy>(snapshot.device_policy);
  const [dirtyTray, setDirtyTray] = useState(false);
  const [dirtyPrint, setDirtyPrint] = useState(false);
  const [dirtyCopy, setDirtyCopy] = useState(false);
  const [dirtyPolicy, setDirtyPolicy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!dirtyTray) {
      setTraySize(snapshot.tray.media_size);
      setTrayType(snapshot.tray.media_type);
      setTrayLock(snapshot.tray.tray_lock);
    }
    if (!dirtyPrint) setPrintCfg(snapshot.print_defaults);
    if (!dirtyCopy) setCopyCfg(snapshot.copy_defaults);
    if (!dirtyPolicy) setPolicy(snapshot.device_policy);
  }, [snapshot, dirtyTray, dirtyPrint, dirtyCopy, dirtyPolicy]);

  async function runAction(fn: () => Promise<{ message: string }>, onSuccess?: () => void) {
    setBusy(true);
    setToast(null);
    try {
      const res = await fn();
      onSuccess?.();
      setToast({ ok: true, text: res.message });
      await onRefresh();
    } catch (err) {
      setToast({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {toast && (
        <div
          className={`rounded-xl border px-4 py-2.5 font-mono text-xs break-words ${
            toast.ok
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
              : "border-rose-500/40 bg-rose-500/10 text-rose-300"
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Printhead Maintenance & Reports */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h2 className="font-display text-base font-semibold text-white flex items-center gap-2.5">
            <i className="fa-solid fa-wrench text-sky-400" />
            Printhead Maintenance &amp; Built-In Reports
          </h2>
          <span className="rounded-md bg-slate-800 px-2.5 py-1 font-mono text-xs text-emerald-300">
            Calibration: {snapshot.calibration_state}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 mb-5">
          {CLEANING_JOBS.map((job) => (
            <button
              key={job.id}
              type="button"
              disabled={busy}
              onClick={() => void runAction(() => api.runInternalPrint(job.id))}
              className="flex items-center gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 disabled:opacity-40 px-3 py-2.5 text-left text-xs font-semibold text-sky-200 transition"
            >
              <i className={`fa-solid ${job.icon} shrink-0`} />
              <span>{job.label}</span>
            </button>
          ))}
          <button
            type="button"
            disabled={busy}
            onClick={() => void runAction(() => api.triggerCalibration())}
            className="flex items-center gap-2 rounded-xl border border-indigo-500/35 bg-indigo-500/15 hover:bg-indigo-500/25 disabled:opacity-40 px-3 py-2.5 text-left text-xs font-semibold text-indigo-200 transition"
          >
            <i className="fa-solid fa-crosshairs shrink-0" />
            <span>Align Printhead</span>
          </button>
        </div>

        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2.5">
          Internal Reports
        </h3>
        <div className="flex flex-wrap gap-2">
          {REPORT_JOBS.map((rep) => (
            <button
              key={rep.id}
              type="button"
              disabled={busy}
              onClick={() => void runAction(() => api.runInternalPrint(rep.id))}
              className="rounded-lg border border-slate-700 bg-slate-950 hover:border-sky-500/50 disabled:opacity-40 px-3 py-1.5 text-xs text-slate-300 transition"
            >
              {rep.label}
            </button>
          ))}
        </div>
      </section>

      {/* Tray + Print Defaults */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="min-w-0 rounded-2xl border border-slate-800 bg-slate-900/75 p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2">
              <i className="fa-solid fa-inbox text-sky-400" />
              Paper Tray ({snapshot.tray.name})
            </h2>
            <span
              className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] ${
                snapshot.tray.media_state === "present"
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "bg-amber-500/15 text-amber-300"
              }`}
            >
              Paper: {snapshot.tray.media_state} · {snapshot.tray.tray_state}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <SelectField
              label="Loaded Paper Size"
              value={traySize}
              options={snapshot.tray.supported_sizes.length ? snapshot.tray.supported_sizes : [traySize]}
              onChange={(v) => {
                setTraySize(v);
                setDirtyTray(true);
              }}
            />
            <SelectField
              label="Loaded Paper Type"
              value={trayType}
              options={snapshot.tray.supported_types.length ? snapshot.tray.supported_types : [trayType]}
              onChange={(v) => {
                setTrayType(v);
                setDirtyTray(true);
              }}
            />
            <SelectField
              label="Tray Lock"
              value={trayLock}
              options={["off", "on"]}
              onChange={(v) => {
                setTrayLock(v);
                setDirtyTray(true);
              }}
            />
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void runAction(() => api.saveTray(traySize, trayType, trayLock), () => setDirtyTray(false))
            }
            className="rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 px-4 py-2 text-xs font-semibold text-slate-950"
          >
            Save Tray Settings
          </button>
        </div>

        <div className="min-w-0 rounded-2xl border border-slate-800 bg-slate-900/75 p-5 space-y-3.5">
          <h2 className="font-display text-sm font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2">
            <i className="fa-solid fa-sliders text-indigo-400" />
            Persistent Print Defaults
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-xs text-slate-400 min-w-0">
              <span>Default Copies</span>
              <input
                type="number"
                min={1}
                max={99}
                value={printCfg.copies}
                onChange={(e) => {
                  setPrintCfg({ ...printCfg, copies: Math.max(1, Math.min(99, Number(e.target.value) || 1)) });
                  setDirtyPrint(true);
                }}
                className="w-full min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
              />
            </label>
            <SelectField
              label="Quality"
              value={printCfg.quality}
              options={["Draft", "Normal", "Best", "Marvelous"]}
              onChange={(v) => {
                setPrintCfg({ ...printCfg, quality: v });
                setDirtyPrint(true);
              }}
            />
            <SelectField
              label="Orientation"
              value={printCfg.orientation}
              options={["Portrait", "Landscape"]}
              onChange={(v) => {
                setPrintCfg({ ...printCfg, orientation: v });
                setDirtyPrint(true);
              }}
            />
            <SelectField
              label="Courier Font"
              value={printCfg.courier}
              options={["regular", "dark"]}
              onChange={(v) => {
                setPrintCfg({ ...printCfg, courier: v });
                setDirtyPrint(true);
              }}
            />
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void runAction(() => api.savePrintDefaults(printCfg), () => setDirtyPrint(false))
            }
            className="rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 px-4 py-2 text-xs font-semibold text-slate-950"
          >
            Save Print Defaults
          </button>
        </div>
      </section>

      {/* Copy Defaults + Device/Supply Policy */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="min-w-0 rounded-2xl border border-slate-800 bg-slate-900/75 p-5 space-y-3.5">
          <h2 className="font-display text-sm font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2">
            <i className="fa-solid fa-copy text-sky-400" />
            Photocopy Defaults
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <SelectField
              label="Output"
              value={copyCfg.output_type}
              options={["color", "monochrome"]}
              onChange={(v) => {
                setCopyCfg({ ...copyCfg, output_type: v });
                setDirtyCopy(true);
              }}
            />
            <SelectField
              label="Source"
              value={copyCfg.input_source}
              options={["Flatbed", "ADF"]}
              onChange={(v) => {
                setCopyCfg({ ...copyCfg, input_source: v });
                setDirtyCopy(true);
              }}
            />
            <SelectField
              label="Quality"
              value={copyCfg.quality}
              options={["draft", "normal", "best"]}
              onChange={(v) => {
                setCopyCfg({ ...copyCfg, quality: v });
                setDirtyCopy(true);
              }}
            />
            <SelectField
              label="Optimize"
              value={copyCfg.optimize}
              options={["AutoDetect", "Text", "Photo", "Mixed"]}
              onChange={(v) => {
                setCopyCfg({ ...copyCfg, optimize: v });
                setDirtyCopy(true);
              }}
            />
            <SelectField
              label="Sides"
              value={copyCfg.sides}
              options={["simplexToSimplex", "simplexToDuplex"]}
              onChange={(v) => {
                setCopyCfg({ ...copyCfg, sides: v });
                setDirtyCopy(true);
              }}
            />
            <SelectField
              label="Resize"
              value={copyCfg.reduce_enlarge}
              options={["original", "fitToPage", "2PagesPerSheet", "fullPage", "custom"]}
              onChange={(v) => {
                setCopyCfg({ ...copyCfg, reduce_enlarge: v });
                setDirtyCopy(true);
              }}
            />
            <label className="flex flex-col gap-1 text-xs text-slate-400 min-w-0">
              <span>Lighter / Darker ({copyCfg.lighter_darker})</span>
              <input
                type="range"
                min={0}
                max={8}
                value={copyCfg.lighter_darker}
                onChange={(e) => {
                  setCopyCfg({ ...copyCfg, lighter_darker: Number(e.target.value) });
                  setDirtyCopy(true);
                }}
                className="accent-sky-400"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-slate-400 min-w-0">
              <span>Default Copies (1–50)</span>
              <input
                type="number"
                min={1}
                max={50}
                value={copyCfg.copies}
                onChange={(e) => {
                  setCopyCfg({ ...copyCfg, copies: Math.max(1, Math.min(50, Number(e.target.value) || 1)) });
                  setDirtyCopy(true);
                }}
                className="w-full min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100"
              />
            </label>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void runAction(() => api.saveCopyDefaults(copyCfg), () => setDirtyCopy(false))
            }
            className="rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 px-4 py-2 text-xs font-semibold text-slate-950"
          >
            Save Copy Defaults
          </button>
        </div>

        <div className="min-w-0 rounded-2xl border border-slate-800 bg-slate-900/75 p-5 space-y-3.5">
          <h2 className="font-display text-sm font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2">
            <i className="fa-solid fa-bolt text-amber-400" />
            Power, Panel &amp; Supply Policy
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <SelectField
              label="Sleep Timeout"
              value={policy.power_save_timeout}
              options={["5minutes", "10minutes", "15minutes"]}
              onChange={(v) => {
                setPolicy({ ...policy, power_save_timeout: v });
                setDirtyPolicy(true);
              }}
            />
            <SelectField
              label="Auto-Off"
              value={policy.auto_off_time}
              options={["1hour", "2hours", "4hours", "8hours"]}
              onChange={(v) => {
                setPolicy({ ...policy, auto_off_time: v });
                setDirtyPolicy(true);
              }}
            />
            <SelectField
              label="Deep Sleep"
              value={policy.deep_sleep_mode}
              options={["saveMostEnergy", "fasterFirstPage"]}
              onChange={(v) => {
                setPolicy({ ...policy, deep_sleep_mode: v });
                setDirtyPolicy(true);
              }}
            />
            <SelectField
              label="Key Volume"
              value={policy.key_press_volume}
              options={["off", "soft", "medium", "loud"]}
              onChange={(v) => {
                setPolicy({ ...policy, key_press_volume: v });
                setDirtyPolicy(true);
              }}
            />
            <SelectField
              label="Screen Contrast"
              value={String(policy.control_panel_contrast)}
              options={["25", "50", "75", "100"]}
              onChange={(v) => {
                setPolicy({ ...policy, control_panel_contrast: Number(v) });
                setDirtyPolicy(true);
              }}
            />
            <SelectField
              label="Panel Access"
              value={policy.control_panel_access}
              options={["open", "mostlyRestricted"]}
              onChange={(v) => {
                setPolicy({ ...policy, control_panel_access: v });
                setDirtyPolicy(true);
              }}
            />
            <SelectField
              label="Cartridge Chip Info"
              value={policy.cartridge_chip_info}
              options={["disabled", "enabled"]}
              onChange={(v) => {
                setPolicy({ ...policy, cartridge_chip_info: v });
                setDirtyPolicy(true);
              }}
            />
            <SelectField
              label="Anti-Theft Mode"
              value={policy.anti_theft_mode}
              options={["disabled", "enabled"]}
              onChange={(v) => {
                setPolicy({ ...policy, anti_theft_mode: v });
                setDirtyPolicy(true);
              }}
            />
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void runAction(() => api.saveDevicePolicy(policy), () => setDirtyPolicy(false))
            }
            className="rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 px-4 py-2 text-xs font-semibold text-slate-950"
          >
            Save Policy
          </button>
        </div>
      </section>

      {/* Power & Reset Danger Zone */}
      <section className="rounded-2xl border border-rose-500/25 bg-slate-900/75 p-5">
        <h2 className="font-display text-sm font-semibold uppercase tracking-wider text-rose-300 flex items-center gap-2 mb-3.5">
          <i className="fa-solid fa-power-off" />
          Power Cycle &amp; Reset Controls
        </h2>
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (window.confirm("Reboot the printer now?")) void runAction(() => api.powerCycle());
            }}
            className="rounded-xl border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 px-4 py-2 text-xs font-semibold text-amber-200"
          >
            <i className="fa-solid fa-rotate-right mr-1.5" />
            Reboot Printer
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (window.confirm("Schedule partial reset on next boot?"))
                void runAction(() => api.resetOnBoot("partial"));
            }}
            className="rounded-xl border border-slate-700 bg-slate-950 hover:border-amber-500/40 px-4 py-2 text-xs text-slate-300"
          >
            Partial Reset Next Boot
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (window.confirm("Reset network settings to factory defaults?"))
                void runAction(() => api.factoryReset("network"));
            }}
            className="rounded-xl border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 px-4 py-2 text-xs font-semibold text-rose-300"
          >
            Reset Network Defaults
          </button>
        </div>
      </section>
    </div>
  );
}

function SelectField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (val: string) => void;
}) {
  const effectiveOptions = value && !options.includes(value) ? [value, ...options] : options;
  return (
    <label className="flex flex-col gap-1 text-xs text-slate-400 min-w-0">
      <span>{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
      >
        {effectiveOptions.map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
      </select>
    </label>
  );
}
