# Configuration

Settings are configured through your `.env` file (or container environment variables).

## Essential Settings (All Most Users Need)

| Variable | Example | What It Does |
| :--- | :--- | :--- |
| `PRINTER_HOST` | `192.168.1.50` | Your printer's **static local IPv4 address** (assign a DHCP reservation in your router so it never changes). |
| `PRINTER_PASSWORD` | `12345678` | Your printer's admin password or the **8-digit PIN** printed inside the cartridge access door. Needed for changing settings, cleaning, and protected status pages. |
| `TLS_SAN` | `DNS:hp-webui.local,IP:192.168.1.10` | Hostnames and IP addresses you use to open the web app (used when generating the local HTTPS certificate). |
| `HTTP_PORT` / `HTTPS_PORT` / `IPP_PORT` | `8080` / `8443` / `6310` | Host ports exposed by the container. Defaults are `80` / `443` / `631`; change them if another service (like Home Assistant or host CUPS) already uses those ports. |

---

## Advanced & Tuning Options

Most setups work out of the box with the defaults below.

### Backend (`hp-webui-api`)

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PRINTER_USERNAME` | `admin` | Printer web admin username. |
| `PRINTER_AUTH_MODE` | `auto` | Authentication mode: `auto` (detects Basic/Digest automatically), `basic`, or `digest`. |
| `ADMIN_LOCK_ENABLED` | `false` | Optional Admin Settings Lock (`false` by default). When `true` (or toggled on in **Network & FW**), locks admin tabs behind `PRINTER_USERNAME` / `PRINTER_PASSWORD` while keeping **Overview**, **Print**, **Scan**, and **Connect OS** open. |
| `PRINTER_SCHEME` | `https` | Protocol used to talk to the printer (`https` or `http`). |
| `PRINTER_PORT` | `443` | Printer HTTP/HTTPS port for status and settings (`443` or `80`). |
| `PRINTER_ESCL_PORT` | `443` | Printer port for scanning (`443`, `80`, or `8080`). |
| `PRINTER_IPP_SCHEME` | `http` | Protocol used for direct printing (`http` or `https`). |
| `PRINTER_IPP_PORT` | `631` | Printer IPP port (`631`). |
| `PRINTER_VERIFY_TLS` | `false` | Verify the printer's own TLS certificate (`false` for HP's built-in self-signed cert). |
| `PRINTER_CA_BUNDLE` | *(none)* | Optional container path to a custom CA PEM file for printer TLS verification. |
| `PRINTER_MAX_CONCURRENCY` | `2` | Maximum simultaneous requests sent to the printer so its small embedded CPU isn't overloaded. |
| `PRINTER_MAX_CONNECTIONS` | `10` | Maximum pooled HTTP connections to the printer. |
| `DEFAULT_TIMEOUT_SEC` | `10.0` | Timeout (seconds) for status and settings requests. |
| `PRINT_TIMEOUT_SEC` | `45.0` | Timeout (seconds) for sending print jobs. |
| `SCAN_TIMEOUT_SEC` | `150.0` | Timeout (seconds) for acquiring scanned pages. |
| `MAX_UPLOAD_BYTES` | `52428800` | Maximum upload size in bytes for printing and PDF reorganization (`50 MB` default). |
| `DATA_DIR` | `/app/data` | Persistent folder storing `virtual_ink.json`, `dismissed_alerts.json`, `admin_lock.json`, and `docforge.json` (mount the `hp_data` volume here). |
| `PUBLIC_IPP_PORT` | `631` | Public IPP/eSCL host port advertised in **Connect OS** and rewritten IPP responses (automatically wired from `IPP_PORT` in Docker Compose and `deploy.sh`). |
| `LOG_LEVEL` | `INFO` | Backend JSON log level (`DEBUG`, `INFO`, `WARNING`, `ERROR`). |

### Optional DocForge Integration (`hp-webui-api`)

Connect an independent self-hosted **[DocForge Studio](https://isratech.software/products)** ([Live Demo](https://docforge.isratech.software)) instance for direct Print-from-DocForge and Scan-to-DocForge workflows. These can also be configured at runtime under **Network & FW**.

| Variable | Default | Description |
| :--- | :--- | :--- |
| `DOCFORGE_URL` | *(empty)* | Base URL of your local DocForge instance (e.g., `http://192.168.1.50:3000`). Leave blank to hide DocForge buttons. |
| `DOCFORGE_API_KEY` | *(none)* | Optional API key (`Authorization: Bearer` / `X-API-Key`) for authenticated DocForge instances. |
| `DOCFORGE_PASSWORD` | *(none)* | Optional DocForge login password (used automatically to negotiate a session cookie if `DOCFORGE_API_KEY` is unset). |
| `DOCFORGE_VERIFY_TLS` | `false` | Verify TLS certificates when `DOCFORGE_URL` uses `https://`. |

### Frontend & TLS (`hp-webui-nginx`)

| Variable | Default | Description |
| :--- | :--- | :--- |
| `HTTP_PORT` | `80` | Host HTTP port (redirects automatically to HTTPS). |
| `HTTPS_PORT` | `443` | Host HTTPS port serving the web UI. |
| `IPP_PORT` | `631` | Host IPP/eSCL port for native OS printing & scanning. |
| `TLS_CN` | `hp-webui.local` | Common Name for the auto-generated self-signed TLS certificate. |
| `TLS_SAN` | `DNS:hp-webui.local,DNS:localhost,IP:127.0.0.1` | Comma-separated Subject Alternative Names for the local TLS certificate. |
| `TLS_DAYS` | `825` | Self-signed certificate validity period in days. |
