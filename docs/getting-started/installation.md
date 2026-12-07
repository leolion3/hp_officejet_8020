# Installation & Deployment

HP OfficeJet Pro 8020 Control runs as a two-container Docker stack (`linux/amd64` and `linux/arm64`) with prebuilt images published to GitHub Container Registry (GHCR).

## Prerequisites

- **Static IPv4 address** assigned to your HP printer via DHCP reservation or printer network settings (`<YOUR_PRINTERS_IPv4_ADDRESS>`)
- Network reachability from your host to the printer on ports `443` (or `80`) and `631`
- Your printer's EWS admin password or 8-digit cartridge-door PIN
- Docker Engine (plus Docker Compose v2 for Compose-based deployments)

---

## Option 1: Docker Compose (Linux, Raspberry Pi, NAS, Portainer, macOS)

Recommended for dedicated Linux hosts, Raspberry Pi (`arm64`), Synology/TrueNAS/Unraid, or any machine with Docker Compose v2.

=== "1. Create .env"

    Create a `.env` file in your deployment directory (or copy [`.env.example`](https://github.com/leolion3/hp_officejet_8020/blob/main/.env.example)):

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

    Save the following as `docker-compose.yml` (also provided as [`docker-compose-gh.yml`](https://github.com/leolion3/hp_officejet_8020/blob/main/docker-compose-gh.yml) in the repo):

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

!!! tip "Portainer / Dockge / Unraid / Synology"
    In **Portainer** or **Dockge**, paste `docker-compose-gh.yml` directly into a new Stack and supply the `.env` variables in the Stack's Environment section. If port `80`, `443`, or `631` (host CUPS) is already used on your NAS, set `HTTP_PORT=8080`, `HTTPS_PORT=8443`, and `IPP_PORT=6310`.

---

## Option 2: Home Assistant OS (via `deploy.sh`)

Home Assistant OS (HAOS) is a convenient always-on LAN host for the proxy. The repository includes [`deploy.sh`](https://github.com/leolion3/hp_officejet_8020/blob/main/deploy.sh) as a ready-to-use deployment script for HAOS using plain `docker run` commands (no Docker Compose required) and non-conflicting default ports (`8080`, `8443`, `6310`).

1. **Enable Docker access on HAOS:**
   Install the **Advanced SSH & Web Terminal** add-on and disable **Protection mode** in its add-on configuration so the shell can run `docker` commands.
2. **Prepare the config directory and `.env`:**
   ```bash
   mkdir -p /share/hp_officejet_8020
   cp .env.example /share/hp_officejet_8020/.env
   nano /share/hp_officejet_8020/.env
   ```
   Set `PRINTER_HOST` (give the printer a **static IPv4** in your router), `PRINTER_PASSWORD`, and `TLS_SAN` (including your Home Assistant LAN IP). Optionally override `HTTP_PORT`, `HTTPS_PORT`, or `IPP_PORT` (defaulting to `8080`, `8443`, and `6310` in `deploy.sh`).
3. **Create the Docker bridge network once:**
   ```bash
   docker network create hp_internal
   ```
4. **Run [`deploy.sh`](https://github.com/leolion3/hp_officejet_8020/blob/main/deploy.sh):**
   ```bash
   chmod +x deploy.sh
   ./deploy.sh
   ```
   The script creates the `hp_data` volume (for virtual ink baselines), pulls the latest backend & frontend GHCR images, recreates both containers on `hp_internal`, and maps ports `8080 → 80`, `8443 → 443`, and `6310 → 631`.

5. **Access & Updates:**
   Open `https://<HASS_IP>:8443` (and point OS IPP/eSCL clients at `ipp://<HASS_IP>:6310/ipp/print` and `http://<HASS_IP>:6310/eSCL/`). Re-run `./deploy.sh` anytime to pull updates while preserving `hp_data` and `hp_certs`.

---

## Option 3: Standalone Docker, Reverse Proxy, or Build from Source

=== "Plain `docker run` (Any Host)"

    If you don't have Docker Compose installed on your server:

    ```bash
    docker network create hp_internal
    docker volume create hp_data
    docker volume create hp_certs

    docker run -d \
      --name hp-webui-api \
      --restart unless-stopped \
      --network hp_internal \
      --network-alias backend \
      --env-file .env \
      -e DATA_DIR="/app/data" \
      -v hp_data:/app/data \
      ghcr.io/leolion3/hp_officejet_8020-backend:latest

    docker run -d \
      --name hp-webui-nginx \
      --restart unless-stopped \
      --network hp_internal \
      -p 8080:80 -p 8443:443 -p 6310:631 \
      -e TLS_CN="hp-webui.local" \
      -e TLS_SAN="DNS:hp-webui.local,DNS:localhost,IP:127.0.0.1,IP:<HOST_IP>" \
      -v hp_certs:/etc/nginx/certs \
      ghcr.io/leolion3/hp_officejet_8020-frontend:latest
    ```

=== "Build from Source"

    ```bash
    git clone https://github.com/leolion3/hp_officejet_8020.git
    cd hp_officejet_8020
    cp .env.example .env
    docker compose up -d --build
    ```

=== "Behind Traefik / Caddy / NPM"

    When placing the stack behind an existing reverse proxy (Nginx Proxy Manager, Traefik, Caddy):

    - Bind the frontend container to an internal/non-standard port (e.g., `HTTPS_PORT=8443`) or connect it to your proxy's Docker network.
    - Keep `proxy_buffering off` / streaming enabled for `/api/status/stream` (SSE) and `/api/scan` (NDJSON streaming) and set read timeouts to at least `180s` for multi-page ADF scans.
    - Keep port `631` (or `6310`) exposed directly if you want OS-native IPP/AirPrint and eSCL/AirScan clients to connect without TLS prompts.

=== "Local Development (Bare Metal)"

    ```bash
    # Backend (Python 3.12+ with uv)
    cd backend
    uv sync
    PRINTER_HOST=<PRINTER_IP> PRINTER_PASSWORD=<PIN> uv run uvicorn app.main:app --reload --port 8000

    # Frontend (Node 22+)
    cd frontend
    npm install
    npm run dev
    ```

---

## Persistent Volumes & TLS Certificates

| Volume | Mount Path | Purpose |
| :--- | :--- | :--- |
| `hp_data` | `/app/data` (`backend`) | Persists `virtual_ink.json` baselines for universal ink tracking across container recreations. |
| `hp_certs` | `/etc/nginx/certs` (`frontend`) | Stores auto-generated `fullchain.pem` and `privkey.pem` TLS certificates. |

!!! tip "Bring Your Own Certificate"
    Replace `hp_certs:/etc/nginx/certs` with `./certs:/etc/nginx/certs:ro` containing your CA-signed `fullchain.pem` and `privkey.pem`. Existing files are automatically preserved on boot.

To regenerate the self-signed certificate after updating `TLS_SAN`:

```bash
docker compose down
docker volume rm hp_officejet_8020_hp_certs
docker compose up -d
```
