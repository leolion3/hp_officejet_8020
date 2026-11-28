# Configuration & Environment Variables

All runtime settings are driven via `.env` or container environment variables.

## Backend (`hp-webui-api`)

| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `PRINTER_HOST` | **Yes** | `<YOUR_PRINTERS_IPv4_ADDRESS>` | Local IP address or hostname of the HP printer. |
| `PRINTER_PASSWORD` | **Yes*** | *(empty)* | Printer EWS admin password or cartridge-door PIN (*required for protected reads and all write operations). |
| `PRINTER_USERNAME` | No | `admin` | Printer EWS administrator username. |
| `PRINTER_AUTH_MODE` | No | `auto` | Auth mode: `auto` (negotiates Basic/Digest on `401`), `basic`, or `digest`. |
| `PRINTER_SCHEME` | No | `https` | Scheme used for LEDM, eSCL, and CDM calls (`https` or `http`). |
| `PRINTER_PORT` | No | `443` | Port for LEDM and CDM endpoints (`443` or `80`). |
| `PRINTER_ESCL_PORT` | No | `443` | Port for eSCL scanning (`443`, `80`, or `8080`). |
| `PRINTER_IPP_SCHEME` | No | `http` | Scheme for IPP printing (`http` or `https`). |
| `PRINTER_IPP_PORT` | No | `631` | Port for IPP printing (`631`). |
| `PRINTER_VERIFY_TLS` | No | `false` | Verify printer TLS certificate (`false` for HP's self-signed cert). |
| `PRINTER_CA_BUNDLE` | No | *(none)* | Optional container path to a custom CA PEM bundle. |
| `PRINTER_MAX_CONCURRENCY` | No | `2` | Semaphore cap on simultaneous requests to the printer. |
| `PRINTER_MAX_CONNECTIONS` | No | `10` | Max pooled HTTP connections in `httpx.AsyncClient`. |
| `DEFAULT_TIMEOUT_SEC` | No | `10.0` | Timeout (seconds) for telemetry and config requests. |
| `PRINT_TIMEOUT_SEC` | No | `45.0` | Timeout (seconds) for IPP print job transmission. |
| `SCAN_TIMEOUT_SEC` | No | `150.0` | Timeout (seconds) for eSCL scan page acquisition. |
| `MAX_UPLOAD_BYTES` | No | `52428800` | Maximum print upload size in bytes (50 MB default). |
| `LOG_LEVEL` | No | `INFO` | JSON log verbosity (`DEBUG`, `INFO`, `WARNING`, `ERROR`). |

## Frontend, Ports & TLS (`hp-webui-nginx`)

| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `HTTP_PORT` | No | `80` | Host port mapped to HTTP (auto-redirects to HTTPS). |
| `HTTPS_PORT` | No | `443` | Host port mapped to HTTPS (`443`). |
| `IPP_PORT` | No | `631` | Host port mapped to the IPP/eSCL listener. Change to `6310` if host CUPS binds `631`. |
| `TLS_CN` | No | `hp-webui.local` | Common Name for the auto-generated certificate. |
| `TLS_SAN` | No | `DNS:hp-webui.local,DNS:localhost,IP:127.0.0.1` | Comma-separated Subject Alternative Names for the LAN cert. |
| `TLS_DAYS` | No | `825` | Self-signed certificate validity period in days. |
