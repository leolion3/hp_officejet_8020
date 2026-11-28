#!/bin/sh
set -eu

CERT_DIR="${TLS_CERT_DIR:-/etc/nginx/certs}"
CERT_FILE="${CERT_DIR}/fullchain.pem"
KEY_FILE="${CERT_DIR}/privkey.pem"
TLS_CN="${TLS_CN:-hp-webui.local}"
TLS_SAN="${TLS_SAN:-DNS:hp-webui.local,DNS:localhost,IP:127.0.0.1}"
TLS_DAYS="${TLS_DAYS:-825}"

# Hoare Triple:
#   {P}: CERT_DIR, TLS_CN, TLS_SAN, and TLS_DAYS are non-empty; openssl is installed.
#   C:   Skip if valid cert/key pair already exists; otherwise generate atomically.
#   {Q}: Non-empty CERT_FILE (0644) and KEY_FILE (0600) exist before Nginx starts.
main() {
    if certs_already_present; then
        log "Using existing TLS certificate in ${CERT_DIR}"
        return 0
    fi
    ensure_cert_directory
    generate_and_install_certs
    log "Generated self-signed TLS certificate for CN=${TLS_CN} (SAN=${TLS_SAN})"
}

certs_already_present() {
    [ -s "${CERT_FILE}" ] && [ -s "${KEY_FILE}" ]
}

ensure_cert_directory() {
    mkdir -p "${CERT_DIR}"
}

generate_and_install_certs() {
    tmp_key="${CERT_DIR}/.privkey.pem.tmp"
    tmp_cert="${CERT_DIR}/.fullchain.pem.tmp"
    trap 'rm -f "${tmp_key}" "${tmp_cert}"' EXIT
    invoke_openssl "${tmp_key}" "${tmp_cert}"
    install_atomic "${tmp_key}" "${tmp_cert}"
    trap - EXIT
}

invoke_openssl() {
    openssl req -x509 -nodes -newkey rsa:2048 \
        -days "${TLS_DAYS}" \
        -keyout "$1" \
        -out "$2" \
        -subj "/CN=${TLS_CN}" \
        -addext "subjectAltName=${TLS_SAN}" \
        >/dev/null 2>&1
}

install_atomic() {
    chmod 600 "$1"
    chmod 644 "$2"
    mv "$1" "${KEY_FILE}"
    mv "$2" "${CERT_FILE}"
}

log() {
    printf '[tls-init] %s\n' "$1"
}

main "$@"
