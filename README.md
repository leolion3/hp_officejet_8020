# HP OfficeJet Pro 8020 Series — Local Control UI & IPP/eSCL Proxy

[![CI/CD Pipeline](https://github.com/leolion3/hp_officejet_8020/actions/workflows/ci.yml/badge.svg?branch=main&v=2)](https://github.com/leolion3/hp_officejet_8020/actions/workflows/ci.yml)
[![Docker Multi-Arch](https://img.shields.io/badge/platforms-amd64%20%7C%20arm64-blue)](https://github.com/leolion3/hp_officejet_8020/pkgs/container/hp_officejet_8020%2Fbackend)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-0ea5e9)](https://leolion3.github.io/hp_officejet_8020/demo/)
[![Documentation](https://img.shields.io/badge/Docs-MkDocs-38bdf8)](https://leolion3.github.io/hp_officejet_8020/)

An independent, self-hosted, cloud-free local control UI and open-standards print/scan gateway designed for compatibility with the **HP OfficeJet Pro 8020 series** (tested on SKU 8024, firmware `MALBECPP1N001.2530A.00`, and compatible with other LEDM / eSCL / IPP 2.0 network printers).

> **Try it in your browser:** Launch the **[Interactive Live Demo](https://leolion3.github.io/hp_officejet_8020/demo/)** or read the full **[User Guide & API Docs](https://leolion3.github.io/hp_officejet_8020/)**.

Runs as a two-container Docker stack (stateless async FastAPI + Next.js static export behind Nginx with automatic HTTPS) and doubles as a **transparent IPP 2.0 & eSCL network proxy** so macOS, Windows, Linux, Android, and iOS devices can print and scan through this server across subnets without HP drivers or cloud accounts.

---

## Screenshots

| Overview & Live Telemetry | Full IPP 2.0 Print Dialog |
| :---: | :---: |
| ![Overview Dashboard](docs/screenshots/overview.png) | ![IPP 2.0 Print Dialog](docs/screenshots/print-dialog.png) |

| eSCL Scan Studio (Flatbed + ADF) | System, Quiet Mode & Extended Chip Telemetry |
| :---: | :---: |
| ![eSCL Scan Studio](docs/screenshots/scan-studio.png) | ![System and Extended Ink](docs/screenshots/system-ink.png) |

| Maintenance, Trays & Defaults | OS Network Proxy & Raw XML Inspector |
| :---: | :---: |
| ![Maintenance and Trays](docs/screenshots/maintenance.png) | ![Raw LEDM/eSCL/CDM Inspector](docs/screenshots/raw-xml.png) |

> *Multi-pane **Split View** (up to 3 tabs side-by-side) is built in for widescreen monitors via the top bar or `Ctrl`/`Cmd`+Click.*

---

## Features

* **Synchronous Live Status Bar (SSE):** Streams real-time IPP print engine state, active print queue jobs, eSCL scanner state, ADF paper-loaded sensor, and a one-click **Quiet Mode** toggle over Server-Sent Events (`/api/status/stream`).
* **Full-Function IPP 2.0 Print Dialog:** Supports paper size (`A4`, `A5`, `A6`, `B5`, `Letter`, `Legal`, `10×15`, `4×6`, `5×7`, `DL`/`C5`/`C6`/`#10`), paper type (Plain, Heavyweight, Matte, Glossy, Satin, Cardstock, Envelope), duplex binding, quality, color/mono, orientation, copies, scaling, PDF page-range slicing (`1-3,5`), and automatic PNG/WebP/BMP → native JPEG normalization (eliminating `IPP 0x040a` errors).
* **OS-Native Network Printer & Scanner Proxy:** Exposes `/ipp/print` (ports `631` and `443`) with binary `printer-uri` rewriting and `/eSCL/*` forwarding so desktop and mobile OSes can add this server directly in place of the physical printer.
* **Platen & Multi-Page ADF Scan Studio:** Reads exact hardware limits from `/eSCL/ScannerCapabilities` (`75–1200 PPI` Flatbed, `75–300 PPI` 35-sheet ADF), supports Color/Grayscale/B&W, scan regions, Brightness/Contrast/Threshold sliders, software edge-detection auto-crop, and multi-page ADF PDF/ZIP assembly.
* **Complete LEDM & CDM Control Plane:**
  * **Printhead Maintenance & Reports:** Cleaning L1/L2/L3, Smear Clean, Alignment/Calibration, PQ Diagnostics, and built-in status/network/log reports.
  * **Device Configuration:** Quiet Print Mode & schedule, Tray1 paper size/type/lock, persistent Print & Copy defaults, power/sleep/panel settings, and supply chip/anti-theft policies.
  * **Network, Security & Firmware:** Interface telemetry (`Eth0`, `Wifi0`, `Wifi1` Wi-Fi Direct, `Usb0`), RX/TX packet counters, writable hostname & protocol toggles (`IPP`, `eSCL`, `Port 9100`, `mDNS`, `SNMP`, `WSD`), CDM TLS protocols/ciphers, and firmware auto-update locks.
  * **Jobs, Logs & Telemetry:** Unified job history with job cancellation, Walk-Up Scan-to-Computer touchscreen target registration, 20-entry hardware event log, and CDM JSON telemetry explorer (`fwUpdate`, `supply`, `printHead`, `jobError`, `wifiNetwork`, `systemError`).
  * **Power & Reset Controls:** Clean remote reboot (`PowerCycle`), Reset-on-Next-Boot, and guarded network factory reset.
* **Automatic Self-Signed HTTPS:** Nginx auto-generates and persists a SAN-enabled TLS certificate inside a Docker named volume on first boot, redirecting HTTP (`80`) to HTTPS (`443`).

---

## Architecture

| Container | Image | Role | Ports |
| :--- | :--- | :--- | :--- |
| `hp-webui-api` | `ghcr.io/leolion3/hp_officejet_8020-backend:latest` | Async FastAPI (`uv` + Python 3.12), LEDM/eSCL/IPP/CDM gateway, media normalizer, SSE stream, IPP/eSCL proxy | Internal `8000` |
| `hp-webui-nginx` | `ghcr.io/leolion3/hp_officejet_8020-frontend:latest` | Nginx serving static Next.js build, terminating TLS, and reverse-proxying `/api/`, `/ipp/`, and `/eSCL/` | `80`, `443`, `631` |

---

## Installation

### Option 1: Quick Start with Prebuilt Images (Recommended)

1. **Create a project directory and `.env` file:**

```bash
mkdir hp-officejet && cd hp-officejet
```

Create `.env` (replace the IP, password, and your Docker host's LAN IP in `TLS_SAN`):

```dotenv
PRINTER_HOST=YOUR_PRINTERS_LOCAL_IPv4_ADDRESS
PRINTER_SCHEME=https
PRINTER_PORT=443
PRINTER_ESCL_PORT=443
PRINTER_IPP_SCHEME=http
PRINTER_IPP_PORT=631
PRINTER_USERNAME=admin
PRINTER_PASSWORD=your-printer-ews-pin-or-password
PRINTER_AUTH_MODE=auto

# Host port bindings (change if 80, 443, or 631 are already used on your host)
HTTP_PORT=80
HTTPS_PORT=443
IPP_PORT=631

# Auto-generated TLS certificate settings (include your Docker host LAN IP)
TLS_CN=hp-webui.local
TLS_SAN=DNS:hp-webui.local,DNS:localhost,IP:127.0.0.1,IP:192.168.1.50
TLS_DAYS=825
```

> **Where to find `PRINTER_PASSWORD`:** On HP OfficeJet Pro 8020 series printers, the default EWS admin password is the 8-digit PIN printed on the sticker inside the cartridge access door (unless changed in EWS).

2. **Create `docker-compose.yml`:**

```yaml
services:
  backend:
    image: ghcr.io/leolion3/hp_officejet_8020-backend:latest
    container_name: hp-webui-api
    restart: unless-stopped
    env_file:
      - path: .env
        required: false
    environment:
      PRINTER_HOST: "${PRINTER_HOST:-YOUR_PRINTERS_LOCAL_IPv4_ADDRESS}"
      PRINTER_SCHEME: "${PRINTER_SCHEME:-https}"
      PRINTER_PORT: "${PRINTER_PORT:-443}"
      PRINTER_ESCL_PORT: "${PRINTER_ESCL_PORT:-443}"
      PRINTER_IPP_SCHEME: "${PRINTER_IPP_SCHEME:-http}"
      PRINTER_IPP_PORT: "${PRINTER_IPP_PORT:-631}"
      PRINTER_USERNAME: "${PRINTER_USERNAME:-admin}"
      PRINTER_PASSWORD: "${PRINTER_PASSWORD:-}"
      PRINTER_AUTH_MODE: "${PRINTER_AUTH_MODE:-auto}"
      PRINTER_VERIFY_TLS: "${PRINTER_VERIFY_TLS:-false}"
      PRINTER_MAX_CONCURRENCY: "${PRINTER_MAX_CONCURRENCY:-2}"
      PRINTER_MAX_CONNECTIONS: "${PRINTER_MAX_CONNECTIONS:-10}"
      LOG_LEVEL: "${LOG_LEVEL:-INFO}"
      DATA_DIR: "/app/data"
    volumes:
      - hp_data:/app/data
    healthcheck:
      test: ["CMD", "python", "-c", "import urllib.request; urllib.request.urlopen('[http://127.0.0.1:8000/api/health/live](http://127.0.0.1:8000/api/health/live)', timeout=3)"]
      interval: 10s
      timeout: 5s
      retries: 3
      start_period: 5s
    networks:
      - hp_internal

  frontend:
    image: ghcr.io/leolion3/hp_officejet_8020-frontend:latest
    container_name: hp-webui-nginx
    restart: unless-stopped
    depends_on:
      - backend
    ports:
      - "${HTTP_PORT:-80}:80"
      - "${HTTPS_PORT:-443}:443"
      - "${IPP_PORT:-631}:631"
    environment:
      TLS_CERT_DIR: "/etc/nginx/certs"
      TLS_CN: "${TLS_CN:-hp-webui.local}"
      TLS_SAN: "${TLS_SAN:-DNS:hp-webui.local,DNS:localhost,IP:127.0.0.1}"
      TLS_DAYS: "${TLS_DAYS:-825}"
    volumes:
      - hp_certs:/etc/nginx/certs
    networks:
      - hp_internal

networks:
  hp_internal:
    driver: bridge

volumes:
  hp_certs:
  hp_data:
```

3. **Start the stack:**

```bash
docker compose pull && docker compose up -d
```

Open `https://<DOCKER_HOST_IP>` (or `https://localhost`).

### Option 2: Build from Source

```bash
git clone https://github.com/leolion3/hp_officejet_8020.git
cd hp_officejet_8020
cp .env.example .env   # then edit PRINTER_HOST, PRINTER_PASSWORD, TLS_SAN
docker compose up -d --build
```

---

## Environment Variables Reference

### Printer & Backend (`hp-webui-api`)

| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `PRINTER_HOST` | **Yes** | *(empty)* | IP address or hostname of the physical HP printer. |
| `PRINTER_PASSWORD` | **Yes*** | *(empty)* | Printer EWS admin password or cartridge-door PIN (*required for protected endpoints & write actions). |
| `PRINTER_USERNAME` | No | `admin` | Printer EWS admin username. |
| `PRINTER_AUTH_MODE` | No | `auto` | HTTP auth strategy: `auto` (negotiates Basic/Digest on `401`), `basic`, or `digest`. |
| `PRINTER_SCHEME` | No | `https` | Protocol for LEDM/eSCL/CDM requests to the printer (`https` or `http`). |
| `PRINTER_PORT` | No | `443` | Port for LEDM/CDM HTTP(S) endpoints (`443` or `80`). |
| `PRINTER_ESCL_PORT` | No | `443` | Port for eSCL scanning endpoints (`443`, `80`, or `8080`). |
| `PRINTER_IPP_SCHEME` | No | `http` | Protocol for IPP printing (`http` or `https`). |
| `PRINTER_IPP_PORT` | No | `631` | Port for IPP printing (`631`). |
| `PRINTER_VERIFY_TLS` | No | `false` | Verify the printer's own TLS certificate (`false` for HP's default self-signed cert). |
| `PRINTER_CA_BUNDLE` | No | *(none)* | Optional path inside container to a custom CA PEM file for printer TLS verification. |
| `PRINTER_MAX_CONCURRENCY` | No | `2` | Semaphore cap on simultaneous requests to the printer (prevents saturating its embedded HTTP server). |
| `PRINTER_MAX_CONNECTIONS` | No | `10` | Max pooled HTTP connections in `httpx.AsyncClient`. |
| `DEFAULT_TIMEOUT_SEC` | No | `10.0` | Timeout in seconds for standard telemetry/config requests. |
| `PRINT_TIMEOUT_SEC` | No | `45.0` | Timeout in seconds for IPP print submissions. |
| `SCAN_TIMEOUT_SEC` | No | `150.0` | Timeout in seconds for eSCL scan acquisition. |
| `MAX_UPLOAD_BYTES` | No | `52428800` | Maximum print upload size in bytes (default 50 MB). |
| `LOG_LEVEL` | No | `INFO` | Structured JSON logging level (`DEBUG`, `INFO`, `WARNING`, `ERROR`). |

### Frontend, Ports & TLS (`hp-webui-nginx`)

| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `HTTP_PORT` | No | `80` | Host port mapped to Nginx HTTP (`80` redirects to HTTPS). |
| `HTTPS_PORT` | No | `443` | Host port mapped to Nginx HTTPS (`443`). |
| `IPP_PORT` | No | `631` | Host port mapped to Nginx IPP/eSCL listener (`631`). Change to e.g. `6310` if host CUPS uses `631`. |
| `TLS_CN` | No | `hp-webui.local` | Common Name for the auto-generated self-signed TLS certificate. |
| `TLS_SAN` | No | `DNS:hp-webui.local,DNS:localhost,IP:127.0.0.1` | Subject Alternative Names for the auto-generated certificate. Add your server's LAN IP/hostname. |
| `TLS_DAYS` | No | `825` | Validity lifetime (in days) of the auto-generated certificate. |

---

## Using the Web Interface

1. **Print & Scan First:** The top navigation bar pins **Print** and **Scan** as primary actions on the left, followed by **Overview**, **System & Ink**, **Maintenance**, **Network & FW**, **Jobs & Logs**, **Connect OS**, and **Raw XML**.
2. **Widescreen Split View:** Click **Split View** in the top bar (or hold `Ctrl`/`Cmd` while clicking any tab) to view up to **3 tabs side-by-side** (e.g., `Overview` + `Print` + `Scan` simultaneously).
3. **Web Print Dialog:** Drag and drop a `PDF`, `JPEG`, `PNG`, `WebP`, `BMP`, or `TIFF`. Select paper size, media type, duplex mode, quality, color/mono, orientation, copies, scaling, and optional PDF page range, then click **Print Now**. Non-native image formats are converted to JPEG automatically before IPP 2.0 transmission.
4. **Web Scan Studio:** Choose **Flatbed** (up to `1200 PPI`) or **ADF Feeder** (up to `300 PPI`, multi-page stack), adjust resolution, color depth (`RGB24`, `Grayscale8`, `BlackAndWhite1`), region presets, Brightness/Contrast/Threshold, and optional **Edge Detection & Auto-Crop**, then click **Scan & Download**.
5. **Raw XML Inspector:** Displays all 6 auto-fetched telemetry XMLs instantly and fetches any additional LEDM/eSCL/CDM path live on click (e.g., `/DevMgmt/DiscoveryTree.xml`, `/cdm/servicesDiscovery`).

---

## Connecting Your OS Directly (IPP & eSCL Proxy)

![OS Connection Setup](docs/screenshots/connect-os.png)

Replace `<HOST>` with the IP address or hostname of the machine running Docker (and replace `631` if you changed `IPP_PORT` in `.env`).

* **IPP Print (No TLS cert prompt):** `ipp://<HOST>:631/ipp/print`
* **IPPS Print (TLS 443):** `ipps://<HOST>/ipp/print`
* **eSCL Network Scanner:** `http://<HOST>:631/eSCL/`

### macOS
* **CLI (recommended):**
  ```bash
  lpadmin -p HP_OfficeJet_Local -E -v "ipp://<HOST>:631/ipp/print" -m everywhere
  ```
* **GUI:** **System Settings → Printers & Scanners → Add Printer → IP tab**
  * **Address:** `<HOST>:631`
  * **Protocol:** `Internet Printing Protocol - IPP`
  * **Queue:** `ipp/print`
  * **Use:** `AirPrint`

### Windows 10 / 11
1. Open **Settings → Bluetooth & devices → Printers & scanners → Add device → Add manually**.
2. Choose **Select a shared printer by name** and enter:
   ```text
   http://<HOST>:631/ipp/print
   ```
3. Click **Next** to install using the built-in **Microsoft IPP Class Driver** (no HP software required).

### Linux (CUPS + SANE AirScan)
* **Printing (CUPS IPP Everywhere):**
  ```bash
  lpadmin -p HP_OfficeJet_Local -E -v "ipp://<HOST>:631/ipp/print" -m everywhere
  ```
* **Scanning (`sane-airscan`):** Add to `/etc/sane.d/airscan.conf` under `[devices]`:
  ```ini
  "HP OfficeJet Pro 8020" = http://<HOST>:631/eSCL/, eSCL
  ```

### Android
1. Open **Settings → Connected devices → Connection preferences → Printing → Default Print Service**.
2. Tap **Menu (⋮) → Add printer → Add printer by IP address** and enter `<HOST>:631/ipp/print` (Mopria Print Service is also supported).

### iPhone / iPad (iOS)
* Print and scan directly from Safari via the responsive **Print** and **Scan** tabs at `https://<HOST>`.
* For native iOS AirPrint discovery across subnets, advertise `_ipp._tcp` via Avahi/mDNS pointing at `<HOST>:631` with `rp=ipp/print`.

---

## TLS Certificates

On first boot, `hp-webui-nginx` generates `/etc/nginx/certs/fullchain.pem` and `/etc/nginx/certs/privkey.pem` inside the `hp_certs` Docker volume and reuses them across restarts.

* **Rotate / regenerate after changing `TLS_SAN`:**
  ```bash
  docker compose down
  docker volume rm hp-officejet_hp_certs
  docker compose up -d
  ```
* **Use your own CA / `mkcert` certificate:** Replace the `hp_certs:/etc/nginx/certs` volume in `docker-compose.yml` with `./certs:/etc/nginx/certs:ro` containing `fullchain.pem` and `privkey.pem`. The container detects existing files and skips self-signed generation automatically.

---

## Troubleshooting

* **Port `631` already in use on host:** Local CUPS is likely bound to `631`. Set `IPP_PORT=6310` in `.env`, rerun `docker compose up -d`, and point OS clients to `ipp://<HOST>:6310/ipp/print`.
* **Dashboard returns `HTTP 401` / `403`:** Verify `PRINTER_USERNAME` and `PRINTER_PASSWORD` in `.env`. Check backend logs with `docker logs --tail 50 hp-webui-api`.
* **Printer unreachable (`printer_reachable: false`):** Verify with `curl -sk https://localhost/api/health/ready`. If your printer has HTTPS disabled in EWS, set `PRINTER_SCHEME=http`, `PRINTER_PORT=80`, and `PRINTER_ESCL_PORT=80` in `.env`.
* **Browser certificate warning:** Expected for the auto-generated self-signed LAN certificate. Either accept the warning once or import the cert from the `hp_certs` volume (`docker cp hp-webui-nginx:/etc/nginx/certs/fullchain.pem ./hp-webui.crt`) into your OS trust store.

---

## Companion Document Workflow: DocForge Studio

Want a private, self-hosted workspace to **create, template, and organize** the documents you print and scan? This gateway includes optional two-way integration with **[DocForge Studio](https://isratech.software/products)** ([Interactive Live Demo](https://docforge.isratech.software)) by **IsraTech**:

- **Print from DocForge:** Browse your DocForge invoices, DIN 5008 letters, contracts, and templates directly inside the **Print** tab and send them to your printer over standard IPP 2.0.
- **Scan to DocForge:** After reviewing, rotating, or reordering pages in **Scan Studio**, upload the finished PDF directly into a DocForge project, folder, category, and tag set over your local network.
- Configure via `DOCFORGE_URL` in `.env` or under **Network & FW → DocForge Studio Integration**. See [DOCFORGE_API_SPEC.md](DOCFORGE_API_SPEC.md) for the exact DocForge API endpoints.

---

## Independence & Trademark Notice

This open-source utility and **[DocForge Studio](https://isratech.software/products)** are independent software projects developed by **IsraTech** and are **not affiliated with, endorsed by, sponsored by, or developed in partnership with HP Inc.** All printer/scanner communication relies on open industry standards (IPP 2.0 / RFC 8010–8011, eSCL / Mopria AirScan) and local-network endpoints exposed on user-owned hardware. *HP* and *OfficeJet* are registered trademarks of HP Inc., referenced strictly for nominative hardware-compatibility identification.
