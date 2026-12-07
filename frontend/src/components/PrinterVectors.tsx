"use client";

import type { PrintJobOptions } from "@/types/printer";

export function OfficeJetVector({
  sku,
  online,
  adfLoaded,
  hasAlerts,
}: {
  sku: string;
  online: boolean;
  adfLoaded: boolean;
  hasAlerts: boolean;
}) {
  const glow = !online ? "#ef4444" : hasAlerts ? "#f59e0b" : "#38bdf8";

  return (
    <svg
      viewBox="0 0 280 175"
      className="w-full max-w-[260px] h-auto drop-shadow-[0_14px_28px_rgba(0,0,0,0.65)]"
      aria-label="HP OfficeJet Pro hardware schematic"
    >
      <defs>
        <linearGradient id="ojTop" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#334155" />
          <stop offset="100%" stopColor="#1e293b" />
        </linearGradient>
        <linearGradient id="ojBody" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f1f5f9" />
          <stop offset="100%" stopColor="#cbd5e1" />
        </linearGradient>
        <linearGradient id="ojBase" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1e293b" />
          <stop offset="100%" stopColor="#0f172a" />
        </linearGradient>
      </defs>

      <path d="M52 24 L228 24 L240 44 L40 44 Z" fill="url(#ojTop)" stroke="#475569" strokeWidth="1.2" />
      <rect x="84" y="16" width="112" height="8" rx="3" fill={adfLoaded ? "#38bdf8" : "#475569"} />
      {adfLoaded && <rect x="96" y="8" width="88" height="12" rx="2" fill="#f8fafc" opacity="0.95" />}

      <rect x="26" y="44" width="228" height="14" rx="4" fill="#1e293b" stroke="#475569" strokeWidth="1" />
      <line x1="34" y1="58" x2="246" y2="58" stroke="#38bdf8" strokeWidth="1.5" opacity="0.45" />

      <rect x="20" y="58" width="240" height="58" rx="7" fill="url(#ojBody)" />
      <circle cx="140" cy="86" r="13" fill="#0f172a" opacity="0.9" />
      <text x="140" y="90" textAnchor="middle" fill="#38bdf8" fontSize="9" fontWeight="700" fontFamily="Space Grotesk">
        {sku || "8020"}
      </text>

      <rect x="34" y="68" width="46" height="32" rx="4" fill="#090d16" stroke="#334155" strokeWidth="1.5" />
      <rect x="38" y="72" width="38" height="24" rx="2" fill={glow} opacity="0.2" />
      <circle cx="46" cy="80" r="3" fill={glow} />
      <rect x="53" y="78" width="18" height="3" rx="1.5" fill={glow} opacity="0.85" />
      <rect x="43" y="87" width="25" height="3" rx="1.5" fill="#94a3b8" opacity="0.65" />

      <circle cx="208" cy="86" r="3.2" fill="#06b6d4" />
      <circle cx="219" cy="86" r="3.2" fill="#ec4899" />
      <circle cx="230" cy="86" r="3.2" fill="#facc15" />
      <circle cx="241" cy="86" r="3.2" fill="#475569" />

      <rect x="24" y="116" width="232" height="44" rx="6" fill="url(#ojBase)" stroke="#334155" strokeWidth="1" />
      <rect x="58" y="122" width="164" height="10" rx="2" fill="#020617" />
      <rect x="76" y="126" width="128" height="16" rx="2" fill="#e2e8f0" opacity="0.88" />
      <rect x="64" y="146" width="152" height="8" rx="3" fill="#334155" />
      <rect x="40" y="160" width="22" height="6" rx="2" fill="#0f172a" />
      <rect x="218" y="160" width="22" height="6" rx="2" fill="#0f172a" />
    </svg>
  );
}

export function PrintSheetVector({ options }: { options: PrintJobOptions }) {
  const isLandscape = options.orientation === 4;
  const isDuplex = options.sides !== "one-sided";
  const isMono = options.colorMode === "monochrome";
  const sheetW = isLandscape ? 112 : 82;
  const sheetH = isLandscape ? 82 : 112;
  const x = (150 - sheetW) / 2;
  const y = (130 - sheetH) / 2;

  return (
    <svg viewBox="0 0 150 130" className="w-full max-w-[165px] h-auto">
      {isDuplex && (
        <rect
          x={x + 8}
          y={y + 6}
          width={sheetW}
          height={sheetH}
          rx="5"
          fill="#1e293b"
          stroke="#475569"
          strokeWidth="1.2"
          strokeDasharray="4 3"
        />
      )}
      <rect x={x} y={y} width={sheetW} height={sheetH} rx="5" fill="#f8fafc" stroke="#38bdf8" strokeWidth="1.5" />
      <rect
        x={x + 10}
        y={y + 12}
        width={sheetW - 20}
        height="14"
        rx="2"
        fill={isMono ? "#64748b" : "#38bdf8"}
        opacity="0.85"
      />
      <rect x={x + 10} y={y + 33} width={sheetW - 28} height="5" rx="2" fill="#94a3b8" />
      <rect x={x + 10} y={y + 43} width={sheetW - 22} height="5" rx="2" fill="#cbd5e1" />
      <rect x={x + 10} y={y + 53} width={sheetW - 34} height="5" rx="2" fill="#cbd5e1" />
      {!isLandscape && (
        <rect
          x={x + 10}
          y={y + 68}
          width={sheetW - 20}
          height="28"
          rx="3"
          fill={isMono ? "#94a3b8" : "#ec4899"}
          opacity="0.28"
        />
      )}
      {isDuplex && (
        <path
          d={
            options.sides === "two-sided-long-edge"
              ? `M${x - 6} ${y + 16} L${x - 6} ${y + sheetH - 16}`
              : `M${x + 16} ${y - 6} L${x + sheetW - 16} ${y - 6}`
          }
          stroke="#38bdf8"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

export function ScanBedVector({
  source,
  maxWidth,
  maxHeight,
  xOffset,
  yOffset,
  width,
  height,
  edgeDetection,
  feederCapacity = 35,
  duplex = false,
}: {
  source: "Platen" | "Feeder";
  maxWidth: number;
  maxHeight: number;
  xOffset: number;
  yOffset: number;
  width: number;
  height: number;
  edgeDetection: boolean;
  feederCapacity?: number;
  duplex?: boolean;
}) {
  const frameW = 104;
  const frameH = source === "Feeder" ? 156 : 140;
  const rx = (xOffset / maxWidth) * frameW;
  const ry = (yOffset / maxHeight) * frameH;
  const rw = Math.max(8, Math.min(frameW - rx, (width / maxWidth) * frameW));
  const rh = Math.max(8, Math.min(frameH - ry, (height / maxHeight) * frameH));

  return (
    <svg viewBox="0 0 136 184" className="w-full max-w-[146px] h-auto">
      <rect x="16" y="14" width={frameW} height={frameH} rx="6" fill="#0f172a" stroke="#334155" strokeWidth="1.5" />
      {source === "Feeder" && (
        <path
          d="M40 6 L96 6 L104 14 L32 14 Z"
          fill={duplex ? "#10b981" : "#38bdf8"}
          opacity="0.35"
          stroke={duplex ? "#10b981" : "#38bdf8"}
          strokeWidth="1"
        />
      )}
      <line x1="16" y1={14 + frameH / 2} x2={16 + frameW} y2={14 + frameH / 2} stroke="#1e293b" strokeDasharray="3 3" />
      <line x1={16 + frameW / 2} y1="14" x2={16 + frameW / 2} y2={14 + frameH} stroke="#1e293b" strokeDasharray="3 3" />
      {source === "Feeder" && duplex && (
        <rect
          x={Math.min(16 + frameW - rw, 16 + rx + 5)}
          y={Math.min(14 + frameH - rh, 14 + ry + 5)}
          width={Math.max(8, rw - 5)}
          height={Math.max(8, rh - 5)}
          rx="2"
          fill="rgba(16, 185, 129, 0.08)"
          stroke="#10b981"
          strokeWidth="1.2"
          strokeDasharray="4 3"
        />
      )}
      <rect
        x={16 + rx}
        y={14 + ry}
        width={rw}
        height={rh}
        rx="2"
        fill="rgba(56, 189, 248, 0.16)"
        stroke={edgeDetection ? "#22c55e" : "#38bdf8"}
        strokeWidth="1.6"
        strokeDasharray={edgeDetection ? "5 3" : undefined}
      />
      <text x="68" y="178" textAnchor="middle" fill="#94a3b8" fontSize="9" fontFamily="JetBrains Mono">
        {source === "Feeder"
          ? duplex
            ? `ADF DUPLEX · ${feederCapacity}P`
            : `ADF · ${feederCapacity} SHEETS`
          : "FLATBED GLASS"}
      </text>
    </svg>
  );
}
