"use client";

import { useEffect, useState } from "react";
import type { ControlApiClient } from "@/lib/controlApi";
import type { ControlSnapshot, FirmwareControlInfo, NetAppsConfig } from "@/types/control";

interface NetworkSecurityPanelProps {
  api: ControlApiClient;
  snapshot: ControlSnapshot;
  onRefresh: () => Promise<void>;
}

const PROTOCOL_KEYS: Array<{ key: keyof NetAppsConfig; label: string }> = [
  { key: "ipp", label: "IPP Printing" },
  { key: "escl_enabled", label: "eSCL Scanner" },
  { key: "port9100", label: "RAW Port 9100" },
  { key: "mdns", label: "mDNS / Bonjour" },
  { key: "snmp", label: "SNMP v1" },
  { key: "ws_discovery", label: "WS-Discovery" },
  { key: "ws_print", label: "WS-Print" },
  { key: "ws_scan", label: "WS-Scan" },
  { key: "llmnr", label: "LLMNR" },
  { key: "dhcpv6", label: "DHCPv6" },
  { key: "direct_print", label: "Direct Print" },
  { key: "web_scan", label: "Legacy WebScan" },
  { key: "https_redirect", label: "Force HTTPS" },
];

export function NetworkSecurityPanel({ api, snapshot, onRefresh }: NetworkSecurityPanelProps) {
  const [net, setNet] = useState<NetAppsConfig>(snapshot.net_apps);
  const [fw, setFw] = useState<FirmwareControlInfo>(snapshot.firmware);
  const [dirtyNet, setDirtyNet] = useState(false);
  const [dirtyFw, setDirtyFw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!dirtyNet) setNet(snapshot.net_apps);
    if (!dirtyFw) setFw(snapshot.firmware);
  }, [snapshot, dirtyNet, dirtyFw]);

  async function runSave(fn: () => Promise<{ message: string }>, onSuccess?: () => void) {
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

      {/* Adapters Grid */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {snapshot.adapters.map((adp) => (
          <div key={adp.name} className="min-w-0 rounded-2xl border border-slate-800 bg-slate-900/75 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <i
                  className={`fa-solid ${
                    adp.name === "Eth0"
                      ? "fa-ethernet"
                      : adp.name === "Usb0"
                        ? "fa-usb"
                        : "fa-wifi"
                  } text-sky-400`}
                />
                <span className="font-display font-semibold text-white">{adp.name}</span>
                <span className="font-mono text-[11px] text-slate-500">{adp.port_type}</span>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] ${
                  adp.connected
                    ? "bg-emerald-500/15 text-emerald-300"
                    : "bg-slate-800 text-slate-400"
                }`}
              >
                {adp.connected ? "Connected" : `Power ${adp.power}`}
              </span>
            </div>

            <dl className="divide-y divide-slate-800/70 text-xs">
              {adp.mac && <Row label="MAC" val={adp.mac} />}
              {adp.ipv4 && <Row label="IPv4" val={`${adp.ipv4}${adp.subnet_mask ? ` / ${adp.subnet_mask}` : ""}`} />}
              {adp.gateway && <Row label="Gateway / DNS" val={`${adp.gateway} · ${adp.dns || "--"}`} />}
              {adp.ipv6 && <Row label="IPv6" val={adp.ipv6} />}
              {adp.ssid && <Row label="SSID" val={adp.ssid} />}
              {adp.wps_pin && <Row label="WPS PIN" val={adp.wps_pin} />}
              {adp.rx_packets !== null && (
                <Row
                  label="Packets (RX / TX)"
                  val={`${adp.rx_packets.toLocaleString()} / ${(adp.tx_packets ?? 0).toLocaleString()} (${adp.rx_errors ?? 0} err)`}
                />
              )}
            </dl>
          </div>
        ))}
      </section>

      {/* Network Services & Hostname */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-white flex items-center gap-2">
            <i className="fa-solid fa-diagram-project text-sky-400" />
            Network Protocols &amp; Hostname
          </h2>
          <span className="font-mono text-xs text-slate-400">{net.bon_domain}</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-xs text-slate-400 min-w-0">
            <span>Hostname</span>
            <input
              type="text"
              value={net.hostname}
              onChange={(e) => {
                setNet({ ...net, hostname: e.target.value });
                setDirtyNet(true);
              }}
              className="w-full min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-400 min-w-0">
            <span>mDNS Service Name</span>
            <input
              type="text"
              value={net.service_name}
              readOnly
              className="w-full min-w-0 rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-2 font-mono text-xs text-slate-400"
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          {PROTOCOL_KEYS.map(({ key, label }) => {
            const active = Boolean(net[key]);
            return (
              <button
                key={String(key)}
                type="button"
                onClick={() => {
                  setNet({ ...net, [key]: !active });
                  setDirtyNet(true);
                }}
                className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? "border-sky-500/45 bg-sky-500/15 text-sky-200"
                    : "border-slate-800 bg-slate-950 text-slate-500"
                }`}
              >
                {label}: <span className="font-mono">{active ? "ON" : "OFF"}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => void runSave(() => api.saveNetApps(net), () => setDirtyNet(false))}
          className="rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 px-4 py-2 text-xs font-semibold text-slate-950"
        >
          Save Network Services
        </button>
      </section>

      {/* Firmware Update Locks + TLS/Security */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="min-w-0 rounded-2xl border border-slate-800 bg-slate-900/75 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2">
              <i className="fa-solid fa-shield-halved text-amber-400" />
              Firmware Update Locks
            </h2>
            <span className="font-mono text-xs text-sky-300">Mode: {fw.firmware_mode}</span>
          </div>

          <div className="flex flex-wrap gap-2">
            {(
              [
                ["web_auto_check", "Auto Check"],
                ["web_auto_update", "Auto Update"],
                ["web_lock_state", "Web Update Lock"],
                ["job_lock_state", "USB/Job Update Lock"],
              ] as const
            ).map(([field, label]) => {
              const on = fw[field];
              return (
                <button
                  key={field}
                  type="button"
                  onClick={() => {
                    setFw({ ...fw, [field]: !on });
                    setDirtyFw(true);
                  }}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-medium ${
                    on
                      ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-200"
                      : "border-slate-800 bg-slate-950 text-slate-400"
                  }`}
                >
                  {label}: <span className="font-mono">{on ? "ON" : "OFF"}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => void runSave(() => api.saveFirmware(fw), () => setDirtyFw(false))}
            className="rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 px-4 py-2 text-xs font-semibold text-slate-950"
          >
            Save Firmware Policy
          </button>
        </div>

        <div className="min-w-0 rounded-2xl border border-slate-800 bg-slate-900/75 p-5 space-y-3">
          <h2 className="font-display text-sm font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2">
            <i className="fa-solid fa-lock text-emerald-400" />
            Security &amp; CDM TLS Stack
          </h2>
          <dl className="divide-y divide-slate-800/70 text-xs">
            <Row label="Strength / CSRF" val={`${snapshot.security.encryption_strength} · CSRF ${snapshot.security.csrf_defense}`} />
            <Row label="SecureBoot / Whitelist" val={`${snapshot.security.secure_boot} / ${snapshot.security.whitelisting}`} />
            <Row label="TLS Protocols" val={snapshot.security.protocols.join(", ") || "--"} />
          </dl>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {snapshot.security.ciphers.map((c) => (
              <span key={c} className="max-w-full break-all rounded-md bg-slate-950 border border-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-400">
                {c}
              </span>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

function Row({ label, val }: { label: string; val: string }) {
  return (
    <div className="py-1.5 flex items-center justify-between gap-3">
      <dt className="text-slate-400 shrink-0">{label}</dt>
      <dd className="min-w-0 font-mono text-slate-200 text-right truncate" title={val}>
        {val}
      </dd>
    </div>
  );
}
