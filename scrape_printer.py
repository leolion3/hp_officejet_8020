"""Tree-aware recursive read-only scraper for HP LEDM manifests and CDM JSON APIs."""

from __future__ import annotations

import json
import os
import re
import xml.etree.ElementTree as ET
from collections import deque
from pathlib import Path
from urllib.parse import urlparse

import httpx

MANIFEST_SEEDS = [
    "/ProductActions/ProductActionsManifest.xml",
    "/DevMgmt/InternalPrintManifest.xml",
    "/Calibration/CalibrationManifest.xml",
    "/Utilities/UtilitiesManifest.xml",
    "/Copy/CopyManifest.xml",
    "/Jobs/JobsManifest.xml",
    "/IoMgmt/IoMgmtManifest.xml",
    "/WalkupScanToComp/WalkupScanToCompManifest.xml",
    "/Scan/ScanJobManifest.xml",
    "/EventMgmt/EventMgmtManifest.xml",
    "/BackupRestore/BackupRestoreManifest.xml",
    "/Security/CertificateManifest.xml",
    "/FirmwareUpdate/FirmwareUpdateManifest.xml",
    "/DevMgmt/ConsumableConfigSecureManifest.xml",
    "/eSCL/eSclManifest.xml",
    "/AddressBook/AddressBookManifest.xml",
    "/OOBE/OOBEManifest.xml",
    "/cdm/servicesDiscovery",
    "/cdm/tlsConfig/v1/serviceMetadata",
    "/cdm/telemetry/v1/eventing/eventCapabilities",
]

# Already dumped in pass 1 — still parsed for links, omitted from pass 2 output
ALREADY_DUMPED = set(MANIFEST_SEEDS) | {
    "/DevMgmt/DiscoveryTree.xml",
    "/DevMgmt/ProductConfigDyn.xml",
    "/DevMgmt/ProductConfigCap.xml",
    "/DevMgmt/ProductStatusDyn.xml",
    "/DevMgmt/ProductStatusCap.xml",
    "/DevMgmt/ConsumableConfigDyn.xml",
    "/DevMgmt/ConsumableConfigCap.xml",
    "/DevMgmt/ProductUsageDyn.xml",
    "/DevMgmt/ProductUsageCap.xml",
    "/DevMgmt/MediaDyn.xml",
    "/DevMgmt/MediaCap.xml",
    "/DevMgmt/MediaHandlingDyn.xml",
    "/DevMgmt/MediaHandlingCap.xml",
    "/DevMgmt/PrintConfigDyn.xml",
    "/DevMgmt/PrintConfigCap.xml",
    "/DevMgmt/ProductServiceDyn.xml",
    "/DevMgmt/ProductServiceCap.xml",
    "/DevMgmt/ProductLogsDyn.xml",
    "/DevMgmt/ProductLogsCap.xml",
    "/DevMgmt/SecurityDyn.xml",
    "/DevMgmt/SecurityCap.xml",
    "/DevMgmt/NetAppsDyn.xml",
    "/DevMgmt/NetAppsCap.xml",
    "/eSCL/ScannerStatus",
    "/eSCL/ScannerCapabilities",
    "/cdm/telemetry/v1/eventing/events",
    "/cdm/tlsConfig/v1/capabilities",
}

SKIP_PREFIXES = ("/ePrint/", "/Gen2CloudService/", "/GCP/", "/CloudAppPlayer/", "/TraceStore/", "/Scan/SPF")
SKIP_EXTS = (".xsd", ".png", ".jpg", ".jpeg", ".gif", ".ico", ".css", ".js", ".html", ".bin", ".gz", ".zip")
SECRET_XML_RE = re.compile(
    r"(<[^>:]*(?:Pass[pP]hrase|Password|PrivateKey|PreSharedKey|WepKey|Pin|SharedSecret|KeyData|HexKey)[^>]*>)([^<]+)(</[^>]+>)",
    re.IGNORECASE,
)
SECRET_JSON_RE = re.compile(
    r'("(?:passphrase|password|privateKey|preSharedKey|pin|sharedSecret|wepKey)"\s*:\s*")([^"]+)(")',
    re.IGNORECASE,
)


def local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def load_dotenv(path: Path) -> dict[str, str]:
    env = dict(os.environ)
    if not path.exists():
        return env
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        env.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    return env


def join_uri(prefix: str, segment: str) -> str:
    seg = segment.strip()
    if not seg.startswith("/"):
        seg = "/" + seg
    if not prefix or prefix == "/":
        return seg
    return prefix.rstrip("/") + seg


def should_skip(path: str) -> bool:
    clean = path.split("?", 1)[0].split("#", 1)[0]
    if not clean.startswith("/") or "{" in clean or "}" in clean:
        return True
    return clean.startswith(SKIP_PREFIXES) or clean.lower().endswith(SKIP_EXTS)


def walk_resource_map(
    rmap: ET.Element,
    prefix: str,
    get_targets: list[str],
    route_catalog: list[tuple[str, list[str]]],
) -> None:
    map_prefix = prefix
    for child in rmap:
        if local_name(child.tag) == "ResourceLink":
            uri = next((c.text.strip() for c in child if local_name(c.tag) == "ResourceURI" and c.text), "")
            base = next((c.text.strip() for c in child if local_name(c.tag) == "Base" and c.text), "")
            if uri:
                map_prefix = uri.rstrip("/") if base == "Root" else join_uri(prefix, uri)

    for child in rmap:
        if local_name(child.tag) != "ResourceNode":
            continue
        node_uri = ""
        verbs: list[str] = []
        nested_maps: list[ET.Element] = []
        for sub in child:
            name = local_name(sub.tag)
            if name == "ResourceLink":
                node_uri = next((c.text.strip() for c in sub if local_name(c.tag) == "ResourceURI" and c.text), "")
            elif name == "Methods":
                verbs = [
                    v.text.strip().upper()
                    for v in sub.iter()
                    if local_name(v.tag) == "Verb" and v.text and v.text.strip()
                ]
            elif name == "ResourceMap":
                nested_maps.append(sub)

        full_path = join_uri(map_prefix, node_uri) if node_uri else map_prefix
        if verbs:
            route_catalog.append((full_path, verbs))
        if "GET" in verbs and not should_skip(full_path):
            get_targets.append(full_path)
        for nested in nested_maps:
            walk_resource_map(nested, full_path, get_targets, route_catalog)


def extract_xml_targets(text: str, route_catalog: list[tuple[str, list[str]]]) -> list[str]:
    targets: list[str] = []
    try:
        root = ET.fromstring(text)
    except ET.ParseError:
        return targets

    if local_name(root.tag) == "Manifest":
        for child in root:
            if local_name(child.tag) == "ResourceMap":
                walk_resource_map(child, "", targets, route_catalog)
        return targets

    # Non-manifest XML (e.g. Adapters, AddressBooks, JobList, Profiles) — follow concrete sub-URIs
    for node in root.iter():
        if local_name(node.tag) in {"ResourceURI", "URI", "Href", "Link"} and node.text:
            val = node.text.strip()
            if val.startswith("http://") or val.startswith("https://"):
                val = urlparse(val).path
            if val.startswith("/") and not should_skip(val):
                targets.append(val)
    return targets


def extract_json_targets(text: str) -> list[str]:
    targets: list[str] = []
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        return targets

    def walk(obj: object) -> None:
        if isinstance(obj, dict):
            for k, v in obj.items():
                if k == "href" and isinstance(v, str):
                    path = urlparse(v).path if v.startswith(("http://", "https://")) else v
                    if path.startswith("/") and not should_skip(path):
                        targets.append(path)
                elif k == "eventCategory" and isinstance(v, str) and v.isalnum():
                    targets.append(f"/cdm/telemetry/v1/eventing/events/{v}")
                else:
                    walk(v)
        elif isinstance(obj, list):
            for item in obj:
                walk(item)

    walk(data)
    return targets


def redact(text: str) -> str:
    return SECRET_JSON_RE.sub(r"\1[REDACTED]\3", SECRET_XML_RE.sub(r"\1[REDACTED]\3", text))


def fetch_with_auth(
    client: httpx.Client, url: str, user: str, pwd: str, auth_box: list[httpx.Auth | None]
) -> httpx.Response:
    res = client.get(url, auth=auth_box[0])
    if res.status_code == 401 and pwd:
        hdr = res.headers.get("www-authenticate", "").lower()
        auth_box[0] = httpx.DigestAuth(user, pwd) if "digest" in hdr else httpx.BasicAuth(user, pwd)
        res = client.get(url, auth=auth_box[0])
    return res


def main() -> None:
    env = load_dotenv(Path(".env"))
    base_url = f"{env.get('PRINTER_SCHEME', 'https')}://{env.get('PRINTER_HOST')}:{env.get('PRINTER_PORT', '443')}"
    user, pwd = env.get("PRINTER_USERNAME", "admin"), env.get("PRINTER_PASSWORD", "")

    queue: deque[str] = deque(MANIFEST_SEEDS)
    visited: set[str] = set()
    route_catalog: list[tuple[str, list[str]]] = []
    results: list[tuple[str, int, str, str]] = []
    auth_box: list[httpx.Auth | None] = [None]

    with httpx.Client(verify=False, follow_redirects=True, timeout=12.0) as client:
        while queue:
            path = queue.popleft().split("#", 1)[0]
            if path in visited or should_skip(path):
                continue
            visited.add(path)
            try:
                res = fetch_with_auth(client, f"{base_url}{path}", user, pwd, auth_box)
            except httpx.HTTPError as exc:
                print(f"[ERR] {path}: {exc}")
                results.append((path, 0, "error", str(exc)))
                continue

            ctype = res.headers.get("content-type", "unknown").split(";")[0].strip()
            print(f"[{res.status_code}] {path} ({ctype}, {len(res.content)} B)")
            is_text = any(tok in ctype for tok in ("xml", "json", "text"))

            if res.status_code == 200 and is_text:
                body = res.text
                next_paths = extract_json_targets(body) if "json" in ctype else extract_xml_targets(body, route_catalog)
                for nxt in next_paths:
                    if nxt not in visited and not should_skip(nxt):
                        queue.append(nxt)
                if path not in ALREADY_DUMPED:
                    safe = redact(body)
                    if len(safe) > 40_000:
                        safe = safe[:40_000] + "\n... [TRUNCATED]"
                    results.append((path, res.status_code, ctype, safe))
            elif path not in ALREADY_DUMPED:
                results.append((path, res.status_code, ctype, f"({len(res.content)} bytes)"))

    seen_routes: dict[str, list[str]] = {}
    for rpath, verbs in route_catalog:
        seen_routes[rpath] = sorted(set(seen_routes.get(rpath, []) + verbs))

    lines = [
        f"# HP Printer Recursive Sub-Resource Dump ({base_url})",
        "",
        "## Discovered Endpoint & Method Catalog",
        *[f"- `{r}` — {', '.join(v)}" for r, v in sorted(seen_routes.items())],
        "",
        "## Newly Fetched Resources",
        *[f"- `{p}` — HTTP {code} ({ct})" for p, code, ct, _ in results],
        "",
        "## Payloads (HTTP 200)",
    ]
    for p, code, ct, body in results:
        if code != 200:
            continue
        lang = "json" if "json" in ct else "xml" if "xml" in ct else "text"
        lines.extend(["", f"### `{p}`", f"```{lang}", body.strip(), "```"])

    out = Path("printer_dump_v2.md")
    out.write_text("\n".join(lines), encoding="utf-8")
    print(f"\nDone: {len(results)} new sub-resources fetched, {len(seen_routes)} total routes cataloged -> {out}")


if __name__ == "__main__":
    main()
    