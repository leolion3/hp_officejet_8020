# API Reference

The backend exposes a FastAPI HTTP API under `/api/*` alongside OS-native `/ipp/*` and `/eSCL/*` network proxy routes. FastAPI also serves interactive OpenAPI docs internally on port `8000` (`/docs` and `/openapi.json`).

## Conventions & Error Codes

| HTTP Status | Meaning | Response Body |
| :---: | :--- | :--- |
| `200 OK` | Request succeeded | JSON payload, binary file (`application/pdf`, `image/jpeg`, `application/zip`), SSE stream, or NDJSON stream |
| `400 Bad Request` | Invalid parameter, out-of-range DPI/page range, or disallowed path/UUID | `{"detail": "..."}` |
| `401 Unauthorized` | Admin Settings Lock is enabled and caller has no valid admin session or Basic Auth header | `{"detail": "Admin authentication required to access printer settings."}` |
| `404 Not Found` | Expired or unknown duplex/flatbed scan session | `{"detail": "..."}` |
| `409 Conflict` | Manual duplex Pass 2 page count did not match Pass 1 (both passes stay cached) | `{"detail": "...", "code": "duplex_page_mismatch", "session_id": "...", "odd_page_count": 5, "even_page_count": 4}` |
| `422 Unprocessable Entity` | Pydantic request validation failure | FastAPI standard validation payload |
| `502 Bad Gateway` | Printer unreachable, timed out, or rejected the upstream request | `{"detail": "..."}` |

---

## Health, Telemetry & Diagnostics

### `GET /api/health/live`
Liveness probe (no printer network call).

```json
{"status": "ok", "printer_reachable": null}
```

### `GET /api/health/ready`
Checks live HTTP(S) reachability to the configured `PRINTER_HOST`.

```json
{"status": "ready", "printer_reachable": true}
```

### `GET /api/dashboard`
Concurrently fetches all 6 core LEDM and eSCL XML resources, merges persisted virtual ink baselines and dismissed alerts, and returns a `DashboardResponse` containing `device`, `supply_system`, `status`, `consumables`, `usage`, `scanner`, `capabilities`, `dismissed_alerts`, `public_ipp_port`, `raw_snapshots`, and `errors`.

### `GET /api/alerts/dismissed`
Returns persisted dismissed state categories and alert keys (`{"categories": [...], "alerts": [...]}`).

### `POST /api/alerts/dismiss`
Persists dismissal of an active state category or hardware alert in `$DATA_DIR/dismissed_alerts.json`.

- **JSON body:** `{"kind": "category" | "alert", "key": "..."}`
- **Response:** Updated `DismissedAlertsState`.

### `POST /api/alerts/restore`
Restores a single dismissed item (`{"kind": "alert", "key": "..."}`), all items of a kind (`{"kind": "category"}`), or every dismissed item (`{}`).

### `GET /api/os/diagnostics`
Runs a live IPP `Get-Printer-Attributes` probe (with full proxy URI rewriting and HTTPS fallback) plus an eSCL `ScannerCapabilities` check to verify macOS AirPrint (`image/urf` + `urf-supported`), IPP Everywhere, and eSCL readiness.

### `GET /api/status/live`
Returns a single real-time `LiveStatusResponse` snapshot combining IPP print engine state/jobs, LEDM status categories, and eSCL scanner/ADF/lid state:

```json
{
  "timestamp": "2026-12-07T20:15:00+00:00",
  "printer_state": "Idle",
  "printer_reasons": [],
  "accepting_jobs": true,
  "queued_job_count": 0,
  "active_print_jobs": [],
  "status_categories": ["ready"],
  "scanner_state": "Idle",
  "scanner_reasons": [],
  "scanner_lid_open": false,
  "adf_state": "ScannerAdfEmpty",
  "active_scan_jobs": []
}
```

### `GET /api/status/stream`
Server-Sent Events (`text/event-stream`) stream emitting one `LiveStatusResponse` JSON frame every `1.5` seconds (`data: {...}\n\n`).

### `GET /api/printer-icon`
Proxies the printer's embedded `/images/printer.png` asset (`Cache-Control: max-age=86400`).

### `GET /api/raw`
Fetches an arbitrary relative path on the printer host for diagnostics.

- **Query parameter:** `path` (default `/DevMgmt/ProductStatusDyn.xml`; must start with `/`, cannot contain `..` or `://`).
- **Response:** `{"path": "...", "status_code": 200, "content_type": "text/xml", "body": "..."}`

---

## Printing

### `POST /api/print`
Normalizes the uploaded file (slices PDF page ranges or transcodes PNG/WebP/BMP/TIFF → RGB JPEG) and submits an IPP 2.0 `Print-Job`.

- **Content-Type:** `multipart/form-data`
- **Form fields:**

| Field | Type | Default | Values / Bounds |
| :--- | :--- | :--- | :--- |
| `file` | file | *(required)* | PDF, JPEG, PNG, WebP, BMP, TIFF (`<= MAX_UPLOAD_BYTES`) |
| `copies` | int | `1` | `1..99` |
| `media_size` | string | `iso_a4_210x297mm` | PWG media keyword (`iso_a4_210x297mm`, `na_letter_8.5x11in`, etc.) |
| `media_type` | string | `stationery` | `stationery`, `stationery-heavyweight`, `photographic-matte`, `photographic-glossy`, `photographic-semi-gloss`, `cardstock`, `envelope` |
| `sides` | string | `one-sided` | `one-sided`, `two-sided-long-edge`, `two-sided-short-edge` |
| `color_mode` | string | `color` | `color`, `monochrome` |
| `quality` | int | `4` | `3` (Draft), `4` (Normal), `5` (High) |
| `orientation` | int | `3` | `3` (Portrait), `4` (Landscape) |
| `scaling` | string | `auto` | `auto`, `fit`, `fill`, `none` |
| `page_range` | string | `""` | Optional 1-based PDF slice spec, e.g. `1-3,5` |

- **Example:**
  ```bash
  curl -sk -X POST https://localhost/api/print \
    -F "file=@invoice.pdf" \
    -F "sides=two-sided-long-edge" \
    -F "color_mode=monochrome" \
    -F "page_range=1-2"
  ```
- **Response:**
  ```json
  {
    "accepted": true,
    "ipp_status_hex": "0x0000",
    "ipp_status_name": "successful-ok",
    "normalized_format": "application/pdf",
    "bytes_sent": 84210
  }
  ```

---

## Scanning & PDF Reorganization

### Shared Scan Form Fields
Used by `POST /api/scan`, `POST /api/scan/duplex/start`, and `POST /api/scan/flatbed/start`:

| Field | Type | Default | Allowed Values / Bounds |
| :--- | :--- | :--- | :--- |
| `source` | string | `Platen` | `Platen` or `Feeder` *(forced to `Feeder` on duplex, `Platen` on flatbed)* |
| `color_mode` | string | `RGB24` | `RGB24`, `Grayscale8`, `BlackAndWhite1` |
| `dpi` | int | `300` | `75..1200` (Platen), `75..300` (Feeder) |
| `doc_format` | string | `application/pdf` | `application/pdf`, `image/jpeg` *(forced to `application/pdf` on duplex)* |
| `intent` | string | `Document` | `Document`, `Photo`, `Preview`, `TextAndGraphic` |
| `content_type` | string | `TextAndPhoto` | `TextAndPhoto`, `Text`, `Photo` |
| `brightness` | int | `1000` | `0..2000` |
| `contrast` | int | `1000` | `0..2000` |
| `threshold` | int | `128` | `0..255` (applied when `color_mode=BlackAndWhite1`) |
| `x_offset`, `y_offset` | int | `0`, `0` | `1/300 in` coordinates (`0..2550`, `0..4200`) |
| `width`, `height` | int | `2480`, `3508` | `1/300 in` dimensions (`8..2550`, `8..4200`) |
| `edge_detection` | bool | `false` | Software auto-crop on wire JPEGs |
| `multi_page` | bool | `true` | `POST /api/scan` only: `false` with `source=Feeder` streams separate files over NDJSON |
| `filename` | string | `""` | Optional sanitized output stem (defaults to `scan`) |

### `POST /api/scan`
Executes a single-pass Platen or ADF scan.

- When `source=Feeder` and `multi_page=false`: returns `application/x-ndjson`, streaming one JSON object per physical page:
  ```json
  {"page": 1, "filename": "scan-01.pdf", "content_type": "application/pdf", "data": "<base64>"}
  ```
- Otherwise: returns the combined binary file (`application/pdf`, `image/jpeg`, or `application/zip`) with `Content-Disposition`.

---

### Two-Pass Manual Duplex ADF (`/api/scan/duplex/*`)

#### `GET /api/scan/duplex/active`
Returns the latest unexpired `DuplexSessionInfo` or `null`.

#### `POST /api/scan/duplex/start`
Drains the ADF until empty, splits bundled PDFs into per-page entries, caches Pass 1 odd pages (`1, 3, 5, …`), and returns session metadata:

```json
{
  "session_id": "435bb70984ec441ea55eb180b35597bc",
  "odd_page_count": 5,
  "odd_page_numbers": [1, 3, 5, 7, 9],
  "even_page_count": 0,
  "filename": "contract",
  "dpi": 300,
  "color_mode": "RGB24",
  "edge_detection": false,
  "created_at": "2026-12-07T20:15:00+00:00",
  "expires_in_sec": 1800
}
```

#### `POST /api/scan/duplex/{session_id}/complete`
Scans Pass 2 (or reuses cached mismatch pages), interleaves odd & even pages into one ordered PDF, clears the session, and returns `application/pdf` with header `X-Duplex-Total-Pages`.

- **JSON body (`DuplexCompleteRequest`):**
  ```json
  {
    "reverse_even": true,
    "rotate_even_180": false,
    "allow_mismatch": false,
    "use_cached_even": false,
    "filename": "contract"
  }
  ```
- Returns `409 Conflict` (`code: "duplex_page_mismatch"`) if Pass 2 page count differs from Pass 1 and `allow_mismatch=false`. Re-call with `{"allow_mismatch": true, "use_cached_even": true}` to combine immediately without re-scanning, or reload paper and call again to retry Pass 2.

#### `POST /api/scan/duplex/{session_id}/odd-only`
Optional query `?filename=...`. Packages cached Pass 1 pages as a PDF, clears the session, and returns `application/pdf`.

#### `DELETE /api/scan/duplex/{session_id}`
Discards a pending duplex session. Response: `{"cancelled": true}`.

---

### Multi-Page Flatbed (`/api/scan/flatbed/*`)

#### `GET /api/scan/flatbed/active`
Returns the latest unexpired `FlatbedSessionInfo` or `null`.

#### `POST /api/scan/flatbed/start`
Scans Page 1 on the Platen glass and opens a multi-page flatbed session (`FlatbedSessionInfo` with `page_count: 1`).

#### `POST /api/scan/flatbed/{session_id}/next`
Scans the next page on the Platen glass using the session's original scan settings and returns updated `FlatbedSessionInfo`.

#### `DELETE /api/scan/flatbed/{session_id}/last`
Removes the most recently scanned page (undo). Returns updated `FlatbedSessionInfo`, or `null` if the last remaining page was removed and the session closed.

#### `POST /api/scan/flatbed/{session_id}/finish`
JSON body: `{"filename": "book-pages"}` (optional). Combines all cached pages into one PDF/ZIP, closes the session, and returns the binary file with `X-Scan-Total-Pages`.

#### `DELETE /api/scan/flatbed/{session_id}`
Discards the flatbed session. Response: `{"cancelled": true}`.

---

### `POST /api/pdf/reorganize`
Reorders, removes, and/or losslessly rotates pages of an existing PDF using `pypdf`.

- **Content-Type:** `multipart/form-data`
- **Fields:**
  - `file`: PDF upload
  - `operations`: JSON array of `{"page_index": <0-based int>, "rotation": 0|90|180|270}`
  - `filename`: optional output stem
- **Example:**
  ```bash
  curl -sk -X POST https://localhost/api/pdf/reorganize \
    -F "file=@scan.pdf" \
    -F 'operations=[{"page_index":0,"rotation":0},{"page_index":2,"rotation":180},{"page_index":1,"rotation":90}]' \
    -F "filename=cleaned" -o cleaned.pdf
  ```
- **Response:** `application/pdf` with `Content-Disposition` and `X-Scan-Total-Pages`.

---

## Virtual Ink, Quiet Mode & Admin Lock

### `GET /api/auth/status`
Returns optional Admin Settings Lock status and caller authentication state (always unauthenticated):

```json
{"lock_enabled": false, "authenticated": true, "credentials_configured": true, "username_hint": "admin"}
```

### `POST /api/auth/login`
Verifies `{"username": "admin", "password": "..."}` against `PRINTER_USERNAME` / `PRINTER_PASSWORD` from `.env` and sets a signed `HttpOnly` session cookie (`hp_webui_admin_session`, 12-hour TTL). Protected endpoints also accept standard `Authorization: Basic ...` headers for CLI automation.

### `POST /api/auth/logout`
Clears the admin session cookie and re-locks protected admin endpoints if Admin Settings Lock is enabled.

### `PUT /api/auth/lock`
Toggles Admin Settings Lock (`{"enabled": true|false}`, persisted in `$DATA_DIR/admin_lock.json`, OFF by default). Turning it on requires `PRINTER_PASSWORD` to be configured; turning it off while locked requires an authenticated admin session. Overview (`/api/dashboard`), live status (`/api/status/*`), printing (`/api/print`, `/ipp/*`), and scanning (`/api/scan*`, `/api/pdf/reorganize`, `/eSCL/*`) always remain unauthenticated.

### `PUT /api/ink/virtual/{station}`
Records the printer's current drop counters as a virtual ink baseline for cartridge slot `station` (`"1"`–`"4"`).

- **JSON body:** `{"starting_pct": 100, "capacity_ml": 21.0}` (`capacity_ml` optional; defaults to chip capacity or `10.4`).
- **Response:** Refreshed `list[ConsumableItem]` with `virtual_gauge` attached.

### `DELETE /api/ink/virtual/{station}`
Clears the virtual ink override for `station` and returns refreshed `list[ConsumableItem]`.

### `PUT /api/settings/quiet-mode`
Updates HP Quiet Print Mode and optional UTC schedule on `/DevMgmt/ProductConfigDyn.xml`.

- **JSON body:**
  ```json
  {"enabled": true, "schedule_enabled": true, "start_time": "22:00", "stop_time": "08:00"}
  ```
- **Response:** Updated `DeviceInfo`.

---

## Printer Control Plane (`/api/control/*`)

All write actions return `ActionResult`: `{"ok": true, "message": "...", "http_status": 200}`.

| Method & Path | Payload / Params | Description |
| :--- | :--- | :--- |
| `GET /api/control/snapshot` | — | Aggregated `ControlSnapshotResponse` (calibration, tray, print/copy defaults, policy, adapters, network apps, TLS security, firmware locks, event logs, jobs, walk-up targets, OOBE, telemetry categories). |
| `POST /api/control/internal-print` | `{"job_type": "cleaningPage"}` | Triggers built-in cleaning (`cleaningPage`, `cleaningPageLevel2`, `cleaningPageLevel3`, `cleaningVerificationPage`, `ribSmearCleaningPage`, `pqDiagnosticsPage`) or diagnostic reports (`configurationPage`, `networkSummary`, `eventLogReport`, etc.). |
| `POST /api/control/calibration` | — | Starts printhead alignment/calibration (`/Calibration/Session`). |
| `POST /api/control/power-cycle` | — | Reboots the printer cleanly (`/ProductActions/PowerCycle`). |
| `POST /api/control/reset-on-boot` | `{"mode": "none"\|"partial"\|"semi"}` | Schedules NVRAM reset on next boot. |
| `POST /api/control/factory-reset` | `{"mode": "network"\|"all"}` | Resets network or full factory defaults. |
| `PUT /api/control/tray` | `{"media_size": "...", "media_type": "...", "tray_lock": "off"\|"on"}` | Updates `Tray1` loaded paper config. |
| `PUT /api/control/print-defaults` | `PrintDefaults` JSON | Saves persistent device print defaults. |
| `PUT /api/control/copy-defaults` | `CopyDefaults` JSON | Saves persistent photocopy defaults. |
| `PUT /api/control/device-policy` | `DevicePolicy` JSON | Saves power/sleep/panel settings and cartridge chip/anti-theft policies. |
| `PUT /api/control/net-apps` | `NetAppsConfig` JSON | Saves hostname, network protocol toggles (`IPP`, `mDNS`, `SNMP`, `WSD`, `Port 9100`, etc.), and `eSCL` state. |
| `PUT /api/control/firmware` | `FirmwareControlInfo` JSON | Saves automatic firmware check/update and web/USB update lock flags. |
| `POST /api/control/jobs/{job_id}/cancel` | Numeric `job_id` | Cancels an active job in `/Jobs/JobList/{job_id}`. |
| `POST /api/control/walkup` | `{"name": "...", "hostname": "...", "shortcut": "SavePDF"}` | Registers a Walk-Up Scan-to-Computer target on the touchscreen. |
| `DELETE /api/control/walkup/{uuid}` | Alphanumeric `uuid` | Removes a registered Walk-Up destination. |
| `GET /api/control/telemetry/{category}` | `supply`, `wifiNetwork`, `fwUpdate`, `jobError`, `printHead`, `systemError` | Returns up to 80 most recent CDM JSON telemetry events (`{"category": "...", "count": N, "events": [...]}`). |

---

## OS-Native Network Proxy Routes

| Method & Path | Behavior |
| :--- | :--- |
| `POST /`, `/ipp`, `/ipp/`, `/ipp/print`, `/ipp/printer`, `/printers/{queue}` | Transparent binary IPP 2.0 proxy with gzip/deflate decompression, `printer-uri` & `job-uri` request rewriting, automatic HTTPS fallback if the printer enforces TLS (`HTTP 426`/`3xx`), and response URI rewriting (`printer-uri-supported`, `printer-icons`, `printer-strings-uri`, `job-uri`) back to the proxy host/port for macOS AirPrint & IPP Everywhere. |
| `GET /ipp/{subpath}`, `/images/{subpath}`, `/webApps/{subpath}` | Proxies read-only printer driver assets (IPP localization `.strings` files and printer icons) referenced in rewritten IPP attributes. |
| `GET`, `POST`, `DELETE /eSCL`, `/eSCL/{subpath}` | Transparent eSCL/AirScan proxy forwarding to `PRINTER_SCHEME://PRINTER_HOST:PRINTER_ESCL_PORT/eSCL/{subpath}` with relative `Location` normalization and XML host rewriting (`IconURI`). |

---

## DocForge Studio Integration (`/api/docforge/*`)

Optional two-way bridge to a self-hosted **DocForge Studio** instance (`DOCFORGE_URL`, `DOCFORGE_API_KEY`, `DOCFORGE_PASSWORD`, or runtime-configured in **Network & FW**).

| Method & Path | Auth | Description |
| :--- | :---: | :--- |
| `GET /api/docforge/status` | Open | Checks `{DOCFORGE_URL}/api/health` and returns reachability, edition, and capability flags (`direct_pdf_supported`, `scan_import_supported`). |
| `PUT /api/docforge/config` | Admin Lock | Persists runtime DocForge URL and optional API key / password in `$DATA_DIR/docforge.json` and tests connectivity. |
| `GET /api/docforge/workspace` | Open | Lists DocForge documents, projects, folders, tags, and categories for Print-from and Scan-to workflows. |
| `GET /api/docforge/documents/{doc_id}/pdf` | Open | Fetches a DocForge document as `application/pdf` (uses `GET /api/documents/{id}/pdf` with automatic fallback to `POST /api/render`). |
| `POST /api/docforge/upload-scan` | Open | `multipart/form-data` (`file`, `title`, `project_id`, `folder_id`, `category_id`, `tags`, `source`, `page_count`) uploading a scanned PDF/JPEG into DocForge via `POST /api/documents/import-scan`. |
