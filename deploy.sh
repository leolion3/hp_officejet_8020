#!/bin/bash
# This is the script I use to deploy the software on my Home Assistant instance (Seemed like a good place to host this)
# 1. To do this, download the "Advanced SSH & Web Terminal" App/Add-On and in the configuration disable "Protection mode"
# 2. Create the folder /share/hp_officejet_8020 and copy the .env.example to /share/hp_officejet_8020/.env
# 3. Adjust the env vars for your printer and network config (Ensure the printer has a STATIC IPv4 Address!)
set -a && . /share/hp_officejet_8020/.env && set +a
docker volume create hp_data
docker pull ghcr.io/leolion3/hp_officejet_8020-backend:latest
docker pull ghcr.io/leolion3/hp_officejet_8020-frontend:latest

docker rm -f hp-webui-api hp-webui-nginx

docker run -d \
  --name hp-webui-api \
  --restart unless-stopped \
  --network hp_internal \
  --network-alias backend \
  --env-file /share/hp_officejet_8020/.env \
  -e PUBLIC_IPP_PORT="${IPP_PORT:-6310}" \
  -e DATA_DIR="/app/data" \
  -v hp_data:/app/data \
  ghcr.io/leolion3/hp_officejet_8020-backend:latest

docker run -d \
  --name hp-webui-nginx \
  --restart unless-stopped \
  --network hp_internal \
  -p "${HTTP_PORT:-8080}:80" \
  -p "${HTTPS_PORT:-8443}:443" \
  -p "${IPP_PORT:-6310}:631" \
  -e TLS_CERT_DIR="/etc/nginx/certs" \
  -e TLS_CN="${TLS_CN:-hp-webui.local}" \
  -e TLS_SAN="${TLS_SAN:-DNS:hp-webui.local,DNS:localhost,IP:127.0.0.1}" \
  -e TLS_DAYS="${TLS_DAYS:-825}" \
  -v hp_certs:/etc/nginx/certs \
  ghcr.io/leolion3/hp_officejet_8020-frontend:latest
  