# Architecture & Protocols

This page documents the internal architecture, printer protocols, media pipelines, and state engines powering HP OfficeJet Pro 8020 Control.

---

## System Architecture

```mermaid
flowchart LR
    Client["Browser / macOS / Windows / Linux / Mobile"]
    Nginx["hp-webui-nginx\n(Ports 80 / 443 TLS / 631 IPP)"]
    API["hp-webui-api\n(Async FastAPI + Semaphore Pool)"]
    Store["State Stores\n(hp_data JSON + TTL Scan Sessions)"]
    Printer["HP OfficeJet Pro 8020\n(LAN / Isolated VLAN)"]

    Client -- "HTTPS :443 (UI + SSE + PDF.js)" --> Nginx
    Client -- "IPP :631 & eSCL" --> Nginx
    Nginx -- "/srv/http (Static Next.js + PDF.js Worker)" --> Client
    Nginx -- "/api/*, /ipp/*, /eSCL/*" --> API
    API --- Store
    API -- "LEDM XML + CDM JSON (:443)" --> Printer
    API -- "eSCL ScanJobs (:443)" --> Printer
    API -- "IPP 2.0 Print-Job (:631)" --> Printer
```

### Container Responsibilities

| Container | Runtime | Role |
| :--- | :--- | :--- |
| **`hp-webui-api`** | Python 3.12 + FastAPI + `uvicorn` + `httpx` | Async gateway with concurrency semaphore (`PRINTER_MAX_CONCURRENCY`), LEDM/CDM/eSCL/IPP protocol adapters, Pillow/pypdf media pipelines, TTL scan session caches, and atomic virtual ink persistence. |
| **`hp-webui-nginx`** | Nginx 1.27 + Static Next.js 15 Export | Serves static UI assets + self-hosted `/pdf.worker.min.js`, terminates auto-generated SAN TLS (`:443`), redirects `:80 → :443`, and reverse-proxies `/api/`, `/ipp/`, and `/eSCL/` with buffering disabled (`proxy_read_timeout 180s`). |

---

## Printer Protocols Integrated

| Subsystem | Printer Endpoints | Capability |
| :--- | :--- | :--- |
| **Telemetry & Config** | `/DevMgmt/ProductConfigDyn.xml`, `ProductStatusDyn.xml`, `ConsumableConfigDyn.xml`, `ProductUsageDyn.xml` | Hardware/software specs, Quiet Mode & schedule, power/panel policy, ink drop/microliter telemetry, lid/cover alerts |
| **Maintenance & Actions** | `/DevMgmt/InternalPrintDyn.xml`, `/Calibration/Session`, `/ProductActions/*` | Cleaning L1–L3, smear clean, alignment, built-in reports, reboot, resets |
| **Trays & Defaults** | `/DevMgmt/MediaHandlingDyn.xml`, `MediaHandlingCap.xml`, `PrintConfigDyn.xml`, `/Copy/CopyConfigDyn.xml` | Tray1 media size/type/lock, persistent print & copy defaults |
| **Network, TLS & FW** | `/IoMgmt/*`, `/DevMgmt/NetAppsDyn.xml`, `/eSCL/eSCLConfig`, `/cdm/tlsConfig/v1/*`, `/FirmwareUpdate/*` | Adapters, RX/TX stats, hostname, protocol toggles, TLS ciphers, update locks |
| **Jobs, Logs & CDM** | `/Jobs/JobList`, `/DevMgmt/ProductLogsDyn.xml`, `/WalkupScanToComp/*`, `/cdm/telemetry/v1/eventing/*` | Unified job cancellation, hardware event log, walk-up scan targets, JSON event history |
| **Print & Scan** | `:631/ipp/print`, `/eSCL/ScannerCapabilities`, `/eSCL/ScannerStatus`, `/eSCL/ScanJobs` | Binary IPP 2.0 `Print-Job` / `Get-Printer-Attributes` / `Get-Jobs`, OS network proxy, Platen & multi-page ADF scanning |

---

## Internal Subsystems

### IPP 2.0 Framing, Normalization & Proxy Rewriting
- **Print normalization (`backend/app/media.py`):** HP OfficeJet Pro IPP firmware rejects `PNG`, `WebP`, `BMP`, and `TIFF` uploads with `0x040a (client-error-document-format-not-supported)`. The backend inspects magic bytes, transcodes non-native images to EXIF-transposed RGB JPEG (`quality=92`), slices PDF page ranges (`1-3,5`) via `pypdf`, and builds an RFC 8010/8011 binary IPP 2.0 frame with full `media-col` dimensions (`mm/100`).
- **Transparent OS proxy (`backend/app/ipp.py`):** Incoming `/ipp/print` frames from macOS/Windows/Linux/Android have their binary `printer-uri` operation attribute (`0x45`) rewritten in-place to the physical printer's `ipp://` URI before forwarding, avoiding hostname/subnet mismatches.
- **Adaptive HTTP auth (`backend/app/auth.py`):** `HpAdaptiveAuth` supports explicit Basic/Digest or automatic `401 WWW-Authenticate` negotiation without cross-request mutable auth state.

### Scanning Engines, Bundled PDF Splitting & Session Stores
- **HP eSCL bundled PDF splitting (`split_pdf_pages`):** When `DocumentFormat=application/pdf` and `edge_detection=false`, HP OfficeJet Pro eSCL returns all ADF sheets inside a single multi-page PDF on the first `/NextDocument` call, followed by `404`. The backend inspects every PDF chunk and unpacks multi-page PDFs into individual 1-page PDF buffers so page counts, reverse interleaving, mismatch detection, and per-sheet NDJSON streaming stay exact.
- **Two-pass Manual Duplex (`DuplexSessionStore`, 30-min TTL, bounded max 8 sessions):**
  - Pass 1 drains the ADF until `404`, expands bundled PDFs, and caches odd pages (`1, 3, 5, …`) with the exact Pass 1 `ScanJobOptions` snapshot.
  - Pass 2 reuses Pass 1's hardware parameters, checks `len(even_pages) == len(odd_pages)` (returning `409 Conflict` while retaining both passes on mismatch for retry or `use_cached_even=true` override), optionally reverses and rotates even pages (`180°`), interleaves `1, 2, 3, 4, …`, and streams a single PDF.
- **Multi-page Flatbed (`FlatbedSessionStore`, 30-min TTL):** Stores sequential Platen scans in memory with append (`next`), undo (`DELETE .../last`), and single-file assembly (`finish`).
- **Lossless PDF Reorganizer (`/api/pdf/reorganize`):** Reorders, deletes, and updates `/Rotate` metadata (`0`/`90`/`180`/`270`) via `pypdf.PdfWriter` without re-encoding page image streams.
- **Edge Detection Auto-Crop:** Requests `image/jpeg` on the wire, applies Gaussian blur + border luma differencing to compute a padded document bounding box, and packages cropped pages into PDF or JPEG/ZIP.

### Real-Time SSE & Hardware Sensor Detection
- `GET /api/status/stream` polls IPP `Get-Printer-Attributes`, IPP `Get-Jobs`, LEDM `ProductStatusDyn.xml`, and eSCL `ScannerStatus` concurrently every `1.5s`.
- **ADF paper detection:** Watches `adf_state` (`ScannerAdfEmpty` → `ScannerAdfLoaded`) to drive walk-up auto-scan (both initial scan and Duplex Pass 2).
- **Flatbed lid detection (`scanner_lid_open`):** Aggregates eSCL `StateReason`, `AdfState`, LEDM `StatusCategory` / `Alert` IDs, and IPP `printer-state-reasons` for cover/lid/door/hatch/interlock open signals to drive multi-page flatbed lid-close auto-scan.

### Virtual Ink Calibration Engine
- **`JsonVirtualInkStore` (`backend/app/ink_store.py`):** Atomically writes per-slot baselines (`os.replace`) to `$DATA_DIR/virtual_ink.json`.
- **Per-drop calibration (`parse_ink_calibration`):** Derives channel nanoliters-per-drop dynamically by dividing PonyExpress cumulative ink microliters (`PEID 64107` Black, `PEID 64109` Color) by summed `HPDropsCount + serviceDropsCount`, clamped to `[1.0, 50.0] nL/drop` (falling back to `10.0 nL` Black / `6.0 nL` Color if unavailable).
- For any calibrated slot, `used_ml = (current_drops - baseline_drops) * nl_per_drop / 1_000_000`, computing `remaining_ml` and `estimated_pct` independently of cartridge chip telemetry.

### Self-Hosted PDF.js Frontend Pipeline
- `frontend/scripts/copy-pdf-worker.mjs` runs automatically during `predev` and `prebuild`, copying `node_modules/pdfjs-dist/build/pdf.worker.min.mjs` to `public/pdf.worker.min.js` (exported to `/srv/http/pdf.worker.min.js`).
- `frontend/src/lib/pdfjs.ts` lazy-loads `pdfjs-dist` client-side only, renders HiDPI canvases with `ResizeObserver`-driven `fit-page`, `fit-width`, and custom zoom scales, and cancels stale `RenderTask`s on rapid navigation.

### Raw XML / CDM Inspector
- For reverse engineering or debugging printer responses directly, use the **Raw XML** tab in the UI or `GET /api/raw?path=/DevMgmt/ProductStatusDyn.xml`.

![Raw XML Inspector](../screenshots/raw-xml.png){ .shot }
