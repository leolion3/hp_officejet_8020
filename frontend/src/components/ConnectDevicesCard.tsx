"use client";

import { useEffect, useState } from "react";

export function ConnectDevicesCard({ model }: { model: string }) {
  const [host, setHost] = useState("your-server-ip");
  const [copiedKey, setCopiedKey] = useState("");

  useEffect(() => {
    if (typeof window !== "undefined" && window.location.hostname) {
      setHost(window.location.hostname);
    }
  }, []);

  const ippUri = `ipp://${host}:631/ipp/print`;
  const ippsUri = `ipps://${host}/ipp/print`;
  const esclUri = `http://${host}:631/eSCL/`;

  async function copy(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(""), 1600);
    } catch {
      // Clipboard API unavailable in insecure context
    }
  }

  const platforms = [
    {
      name: "macOS",
      icon: "fa-brands fa-apple",
      command: `lpadmin -p HP_OfficeJet_Local -E -v "${ippUri}" -m everywhere`,
      steps: "System Settings → Printers & Scanners → Add Printer → IP tab → Protocol: IPP, Address: host:631, Queue: ipp/print, Use: AirPrint.",
    },
    {
      name: "Windows 10 / 11",
      icon: "fa-brands fa-windows",
      command: `http://${host}:631/ipp/print`,
      steps: "Settings → Bluetooth & devices → Printers & scanners → Add manually → Select a shared printer by name → paste the HTTP IPP URL above (uses Microsoft IPP Class Driver).",
    },
    {
      name: "Linux (CUPS + SANE)",
      icon: "fa-brands fa-linux",
      command: `lpadmin -p HP_OfficeJet_Local -E -v "${ippUri}" -m everywhere`,
      steps: `For scanning with sane-airscan, add "${model}" = ${esclUri}, eSCL under [devices] in /etc/sane.d/airscan.conf.`,
    },
    {
      name: "Android",
      icon: "fa-brands fa-android",
      command: ippUri,
      steps: "Settings → Connected devices → Printing → Default Print Service → Menu → Add printer → Add by IP address → enter host:631/ipp/print (or use Mopria Print Service).",
    },
    {
      name: "iPhone / iPad (iOS)",
      icon: "fa-solid fa-mobile-screen-button",
      command: ippsUri,
      steps: "Install this container's self-signed cert or print directly via the Print Dialog tab in Safari. For native AirPrint discovery across subnets, advertise _ipp._tcp via Avahi pointing to port 631.",
    },
  ];

  return (
    <section className="space-y-5">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <h2 className="font-display text-base font-semibold text-white flex items-center gap-2.5">
            <i className="fa-solid fa-network-wired text-sky-400" />
            Direct OS Printer &amp; Scanner Endpoints
          </h2>
          <span className="font-mono text-xs text-emerald-400">IPP 2.0 Everywhere + eSCL Proxy Active</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <UriTile label="IPP Print (No TLS Prompt)" uri={ippUri} copied={copiedKey === "ipp"} onCopy={() => copy("ipp", ippUri)} />
          <UriTile label="IPPS Print (TLS 443)" uri={ippsUri} copied={copiedKey === "ipps"} onCopy={() => copy("ipps", ippsUri)} />
          <UriTile label="eSCL Network Scanner" uri={esclUri} copied={copiedKey === "escl"} onCopy={() => copy("escl", esclUri)} />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {platforms.map((os) => (
          <div key={os.name} className="min-w-0 rounded-2xl border border-slate-800 bg-slate-900/75 p-5 flex flex-col justify-between gap-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-white flex items-center gap-2 mb-2">
                <i className={`${os.icon} text-sky-400`} />
                {os.name}
              </h3>
              <p className="text-xs leading-relaxed text-slate-400 break-words">{os.steps}</p>
            </div>
            <div className="min-w-0 flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2">
              <code className="min-w-0 flex-1 font-mono text-[11px] text-sky-300 truncate">{os.command}</code>
              <button
                type="button"
                onClick={() => copy(os.name, os.command)}
                className="shrink-0 text-xs text-slate-400 hover:text-white"
              >
                <i className={`fa-solid ${copiedKey === os.name ? "fa-check text-emerald-400" : "fa-copy"}`} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function UriTile({
  label,
  uri,
  copied,
  onCopy,
}: {
  label: string;
  uri: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-800 bg-slate-950/80 p-3.5">
      <div className="text-[11px] text-slate-400 mb-1">{label}</div>
      <div className="min-w-0 flex items-center justify-between gap-2">
        <code className="min-w-0 flex-1 font-mono text-xs text-sky-300 truncate">{uri}</code>
        <button type="button" onClick={onCopy} className="shrink-0 text-xs text-slate-400 hover:text-white">
          <i className={`fa-solid ${copied ? "fa-check text-emerald-400" : "fa-copy"}`} />
        </button>
      </div>
    </div>
  );
}
