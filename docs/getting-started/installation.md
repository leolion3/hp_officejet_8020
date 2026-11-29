# Installation

HP OfficeJet Pro 8020 Control runs as a two-container Docker Compose stack (`linux/amd64` and `linux/arm64`).

## Prerequisites

- Docker Engine & Docker Compose v2
- Network reachability from the Docker host to your printer's local IP (`<YOUR_PRINTERS_IPv4_ADDRESS>`)
- Your printer's EWS admin password or 8-digit cartridge-door PIN

---

## Quick Start (Prebuilt GHCR Images)

=== "1. Create .env"

    Create a `.env` file in your deployment directory:

    ```dotenv
    PRINTER_HOST=<YOUR_PRINTERS_IPv4_ADDRESS>
    PRINTER_SCHEME=https
    PRINTER_PORT=443
    PRINTER_ESCL_PORT=443
    PRINTER_IPP_SCHEME=http
    PRINTER_IPP_PORT=631
    PRINTER_USERNAME=admin
    PRINTER_PASSWORD=your-printer-pin-or-password
    PRINTER_AUTH_MODE=auto

    # Host port bindings (adjust if 80, 443, or 631 are already taken)
    HTTP_PORT=80
    HTTPS_PORT=443
    IPP_PORT=631

    # Auto-generated TLS certificate settings (include your server's LAN IP)
    TLS_CN=hp-webui.local
    TLS_SAN=DNS:hp-webui.local,DNS:localhost,IP:127.0.0.1,IP:<DOCKER_HOST_IP>
    TLS_DAYS=825
    ```

=== "2. Create docker-compose.yml"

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
          test: ["CMD", "python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health/live', timeout=3)"]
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

=== "3. Launch & Verify"

    ```bash
    docker compose pull && docker compose up -d
    curl -sk https://localhost/api/health/ready
    ```

    Expected response: `{"status":"ready","printer_reachable":true}`. Open `https://<DOCKER_HOST_IP>` in your browser.

---

## Build from Source

```bash
git clone https://github.com/leolion3/hp_officejet_8020.git
cd hp_officejet_8020
cp .env.example .env
docker compose up -d --build
```

---

## Managing TLS Certificates

On first startup, the Nginx entrypoint generates `fullchain.pem` and `privkey.pem` inside the `hp_certs` volume and reuses them across restarts.

!!! tip "Bring Your Own Certificate"
    Replace `hp_certs:/etc/nginx/certs` with `./certs:/etc/nginx/certs:ro` containing your CA-signed `fullchain.pem` and `privkey.pem`. Existing files are automatically preserved.

To rotate the self-signed cert after changing `TLS_SAN`:

```bash
docker compose down
docker volume rm hp_officejet_8020_hp_certs
docker compose up -d
```
