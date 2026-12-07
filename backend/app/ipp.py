"""RFC 8010/8011 IPP 2.0 frame builders, state/job decoders, and proxy URI rewriter."""

from __future__ import annotations

import struct
from typing import Any
from urllib.parse import urlparse, urlunparse

from app.schemas import IppJobInfo, PrintJobOptions

_IPP_VERSION_20 = b"\x02\x00"
_IPP_OP_PRINT_JOB = b"\x00\x02"
_IPP_OP_GET_JOBS = b"\x00\x0A"
_IPP_OP_GET_PRINTER_ATTRS = b"\x00\x0B"
_IPP_REQ_ID = b"\x00\x00\x00\x01"
_TAG_OPERATION = 0x01
_TAG_JOB = 0x02
_TAG_END = 0x03
_TAG_PRINTER = 0x04
_TAG_INTEGER = 0x21
_TAG_BOOLEAN = 0x22
_TAG_ENUM = 0x23
_TAG_BEG_COLLECTION = 0x34
_TAG_END_COLLECTION = 0x37
_TAG_NAME = 0x42
_TAG_KEYWORD = 0x44
_TAG_URI = 0x45
_TAG_CHARSET = 0x47
_TAG_LANG = 0x48
_TAG_MIME = 0x49
_TAG_MEMBER_NAME = 0x4A

MEDIA_DIMENSIONS_MM100: dict[str, tuple[int, int]] = {
    "iso_a4_210x297mm": (21000, 29700),
    "iso_a5_148x210mm": (14800, 21000),
    "iso_a6_105x148mm": (10500, 14800),
    "iso_b5_176x250mm": (17600, 25000),
    "na_letter_8.5x11in": (21590, 27940),
    "na_legal_8.5x14in": (21590, 35560),
    "na_executive_7.25x10.5in": (18415, 26670),
    "om_small-photo_100x150mm": (10000, 15000),
    "na_index-4x6_4x6in": (10160, 15240),
    "na_5x7_5x7in": (12700, 17780),
    "iso_dl_110x220mm": (11000, 22000),
    "iso_c5_162x229mm": (16200, 22900),
    "iso_c6_114x162mm": (11400, 16200),
    "na_number-10_4.125x9.5in": (10477, 24130),
}

_IPP_STATUS_NAMES: dict[int, str] = {
    0x0000: "successful-ok",
    0x0001: "successful-ok-ignored-or-substituted-attributes",
    0x0002: "successful-ok-conflicting-attributes",
    0x0400: "client-error-bad-request",
    0x0401: "client-error-forbidden",
    0x0402: "client-error-not-authenticated",
    0x0403: "client-error-not-authorized",
    0x0406: "client-error-not-found",
    0x040A: "client-error-document-format-not-supported",
    0x040B: "client-error-attributes-or-values-not-supported",
    0x0500: "server-error-internal-error",
    0x0507: "server-error-busy",
}

_PRINTER_STATES = {3: "Idle", 4: "Printing", 5: "Stopped"}
_JOB_STATES = {
    3: "Pending",
    4: "Held",
    5: "Printing",
    6: "Stopped",
    7: "Canceled",
    8: "Aborted",
    9: "Completed",
}


def build_ipp_print_job(
    printer_uri: str, job_name: str, mime_type: str, payload: bytes, options: PrintJobOptions
) -> bytes:
    """Build an IPP 2.0 Print-Job frame with full media-col and job formatting attributes.

    Hoare Triple:
        {P}: printer_uri and mime_type are non-empty; payload is non-empty bytes.
        C:   Encode IPP 2.0 header, operation group, job attributes group, and document bytes.
        {Q}: Returns complete binary IPP 2.0 frame ready for POST /ipp/print.
    """
    ipp_uri = _normalize_ipp_scheme(printer_uri)
    operation_block = _build_operation_group(ipp_uri, job_name, mime_type)
    job_block = _build_job_group(options)
    return (
        _IPP_VERSION_20
        + _IPP_OP_PRINT_JOB
        + _IPP_REQ_ID
        + bytes([_TAG_OPERATION])
        + operation_block
        + bytes([_TAG_JOB])
        + job_block
        + bytes([_TAG_END])
        + payload
    )


def build_ipp_get_printer_state(printer_uri: str) -> bytes:
    """Build an IPP 2.0 Get-Printer-Attributes frame for live engine status.

    Hoare Triple:
        {P}: printer_uri is a non-empty HTTP/IPP URI.
        C:   Encode operation 0x000B requesting state, reasons, accepting-jobs, and queue count.
        {Q}: Returns binary IPP frame ready for POST /ipp/print.
    """
    ipp_uri = _normalize_ipp_scheme(printer_uri)
    attrs = b"".join(
        [
            _encode_str(_TAG_CHARSET, "attributes-charset", "utf-8"),
            _encode_str(_TAG_LANG, "attributes-natural-language", "en"),
            _encode_str(_TAG_URI, "printer-uri", ipp_uri),
            _encode_str(_TAG_KEYWORD, "requested-attributes", "printer-state"),
            _encode_str(_TAG_KEYWORD, "", "printer-state-reasons"),
            _encode_str(_TAG_KEYWORD, "", "printer-is-accepting-jobs"),
            _encode_str(_TAG_KEYWORD, "", "queued-job-count"),
        ]
    )
    return _IPP_VERSION_20 + _IPP_OP_GET_PRINTER_ATTRS + _IPP_REQ_ID + bytes([_TAG_OPERATION]) + attrs + bytes([_TAG_END])


def build_ipp_get_jobs(printer_uri: str) -> bytes:
    """Build an IPP 2.0 Get-Jobs frame requesting active (not-completed) print jobs.

    Hoare Triple:
        {P}: printer_uri is a non-empty HTTP/IPP URI.
        C:   Encode operation 0x000A with which-jobs='not-completed'.
        {Q}: Returns binary IPP frame ready for POST /ipp/print.
    """
    ipp_uri = _normalize_ipp_scheme(printer_uri)
    attrs = b"".join(
        [
            _encode_str(_TAG_CHARSET, "attributes-charset", "utf-8"),
            _encode_str(_TAG_LANG, "attributes-natural-language", "en"),
            _encode_str(_TAG_URI, "printer-uri", ipp_uri),
            _encode_str(_TAG_KEYWORD, "which-jobs", "not-completed"),
            _encode_str(_TAG_KEYWORD, "requested-attributes", "job-id"),
            _encode_str(_TAG_KEYWORD, "", "job-name"),
            _encode_str(_TAG_KEYWORD, "", "job-state"),
            _encode_str(_TAG_KEYWORD, "", "job-originating-user-name"),
            _encode_str(_TAG_KEYWORD, "", "job-impressions-completed"),
        ]
    )
    return _IPP_VERSION_20 + _IPP_OP_GET_JOBS + _IPP_REQ_ID + bytes([_TAG_OPERATION]) + attrs + bytes([_TAG_END])


def parse_ipp_status(response_bytes: bytes) -> tuple[int, str]:
    """Extract 16-bit IPP status code and human-readable RFC 8011 name.

    Hoare Triple:
        {P}: response_bytes is raw HTTP body from an IPP endpoint.
        C:   Unpack big-endian uint16 at bytes [2:4] and resolve name table.
        {Q}: Returns (status_code, status_name); defaults to 0x0500 if truncated.
    """
    if len(response_bytes) < 4:
        return 0x0500, _IPP_STATUS_NAMES[0x0500]
    code = struct.unpack(">H", response_bytes[2:4])[0]
    return code, _IPP_STATUS_NAMES.get(code, f"ipp-status-0x{code:04x}")


def parse_ipp_printer_state(response_bytes: bytes) -> dict[str, Any]:
    """Decode printer-state, reasons, accepting-jobs, and queued count from Get-Printer-Attributes.

    Hoare Triple:
        {P}: response_bytes is raw IPP response payload.
        C:   Parse group 0x04 attributes and map printer-state enum.
        {Q}: Returns dict with state, reasons, accepting_jobs, and queued_job_count.
    """
    groups = _decode_ipp_groups(response_bytes, _TAG_PRINTER)
    attrs = groups[0] if groups else {}
    state_code = _first_val(attrs, "printer-state")
    reasons = [str(r) for r in attrs.get("printer-state-reasons", []) if str(r) != "none"]
    accepting = _first_val(attrs, "printer-is-accepting-jobs")
    queued = _first_val(attrs, "queued-job-count")
    return {
        "state": _PRINTER_STATES.get(state_code, "Unknown") if isinstance(state_code, int) else "Unknown",
        "reasons": reasons,
        "accepting_jobs": bool(accepting) if isinstance(accepting, bool) else True,
        "queued_job_count": queued if isinstance(queued, int) else 0,
    }


def parse_ipp_jobs(response_bytes: bytes) -> list[IppJobInfo]:
    """Decode active IPP job attribute groups from a Get-Jobs response.

    Hoare Triple:
        {P}: response_bytes is raw IPP response payload.
        C:   Parse all group 0x02 blocks into IppJobInfo objects.
        {Q}: Returns list of active IppJobInfo items (empty if queue is idle).
    """
    return [_project_ipp_job(group) for group in _decode_ipp_groups(response_bytes, _TAG_JOB)]


def build_ipp_get_capabilities(printer_uri: str) -> bytes:
    """Build an IPP 2.0 Get-Printer-Attributes frame checking AirPrint & IPP Everywhere support."""
    ipp_uri = _normalize_ipp_scheme(printer_uri)
    requested = (
        "printer-make-and-model",
        "printer-state",
        "printer-uri-supported",
        "uri-security-supported",
        "ipp-versions-supported",
        "document-format-supported",
        "urf-supported",
        "printer-icons",
        "printer-strings-uri",
        "printer-device-id",
        "color-supported",
        "sides-supported",
    )
    parts = [
        _encode_str(_TAG_CHARSET, "attributes-charset", "utf-8"),
        _encode_str(_TAG_LANG, "attributes-natural-language", "en"),
        _encode_str(_TAG_URI, "printer-uri", ipp_uri),
    ]
    for idx, attr_name in enumerate(requested):
        parts.append(_encode_str(_TAG_KEYWORD, "requested-attributes" if idx == 0 else "", attr_name))
    return _IPP_VERSION_20 + _IPP_OP_GET_PRINTER_ATTRS + _IPP_REQ_ID + bytes([_TAG_OPERATION]) + b"".join(parts) + bytes([_TAG_END])


def parse_ipp_capabilities(response_bytes: bytes) -> dict[str, Any]:
    """Extract driverless printing capability fields from a Get-Printer-Attributes response."""
    code, status_name = parse_ipp_status(response_bytes)
    groups = _decode_ipp_groups(response_bytes, _TAG_PRINTER)
    attrs = groups[0] if groups else {}
    formats = [str(v) for v in attrs.get("document-format-supported", [])]
    urf = [str(v) for v in attrs.get("urf-supported", [])]
    ipp_versions = [str(v) for v in attrs.get("ipp-versions-supported", [])]
    uris = [str(v) for v in attrs.get("printer-uri-supported", [])]
    icons = [str(v) for v in attrs.get("printer-icons", [])]
    return {
        "status_code": code,
        "status_name": status_name,
        "make_and_model": str(_first_val(attrs, "printer-make-and-model") or ""),
        "ipp_versions": ipp_versions,
        "document_formats": formats,
        "urf_supported": urf,
        "airprint_ready": "image/urf" in formats and len(urf) > 0,
        "everywhere_ready": (
            "image/pwg-raster" in formats or "application/pdf" in formats or "image/urf" in formats
        ),
        "printer_uris": uris,
        "printer_icons": icons,
        "strings_uri": str(_first_val(attrs, "printer-strings-uri") or ""),
        "color_supported": bool(_first_val(attrs, "color-supported")),
        "sides_supported": [str(v) for v in attrs.get("sides-supported", [])],
    }


def rewrite_ipp_printer_uri(frame: bytes, target_uri: str) -> bytes:
    """Rewrite printer-uri and job-uri operation attributes inside a raw binary IPP request.

    Hoare Triple:
        {P}: frame is raw binary IPP request bytes; target_uri is non-empty URI string.
        C:   Walk Operation Attributes (group 0x01) and rewrite printer-uri / job-uri (0x45) values.
        {Q}: Returns valid binary IPP frame targeting target_uri, or original frame if malformed.
    """
    if len(frame) < 9 or frame[8] != _TAG_OPERATION:
        return frame
    normalized = _normalize_ipp_scheme(target_uri)
    parsed_target = urlparse(normalized)
    out = bytearray(frame[:9])
    pos, length = 9, len(frame)
    # Loop invariant: out holds all rewritten operation attributes prior to byte offset pos.
    while pos < length:
        tag = frame[pos]
        if tag <= 0x0F:
            out.extend(frame[pos:])
            return bytes(out)
        if pos + 5 > length:
            return frame
        name_len = struct.unpack(">H", frame[pos + 1 : pos + 3])[0]
        val_len_pos = pos + 3 + name_len
        if val_len_pos + 2 > length:
            return frame
        val_len = struct.unpack(">H", frame[val_len_pos : val_len_pos + 2])[0]
        val_end = val_len_pos + 2 + val_len
        if val_end > length:
            return frame
        name = frame[pos + 3 : val_len_pos]
        if tag == _TAG_URI and name == b"printer-uri":
            new_val = normalized.encode("utf-8")
            out.extend(frame[pos:val_len_pos])
            out.extend(struct.pack(">H", len(new_val)))
            out.extend(new_val)
        elif tag == _TAG_URI and name == b"job-uri":
            orig = frame[val_len_pos + 2 : val_end].decode("utf-8", errors="ignore")
            rewritten_job = _rewrite_uri_authority(orig, parsed_target.scheme, parsed_target.netloc)
            new_val = rewritten_job.encode("utf-8")
            out.extend(frame[pos:val_len_pos])
            out.extend(struct.pack(">H", len(new_val)))
            out.extend(new_val)
        else:
            out.extend(frame[pos:val_end])
        pos = val_end
    return bytes(out)


def rewrite_ipp_response_uris(
    frame: bytes,
    printer_host: str,
    public_ipp_netloc: str,
    public_ipps_netloc: str,
    public_http_scheme: str,
    public_http_netloc: str,
) -> bytes:
    """Rewrite printer-hosted URI attributes inside a binary IPP response to point to the proxy.

    Ensures macOS AirPrint / IPP Everywhere clients (which inspect printer-uri-supported,
    printer-icons, printer-strings-uri, job-uri, etc.) always connect through this proxy
    instead of trying to reach an isolated physical printer IP directly.
    """
    if len(frame) < 9 or not public_http_netloc:
        return frame
    out = bytearray(frame[:8])
    pos, length = 8, len(frame)
    last_name = ""
    target_host_lower = printer_host.strip().lower()
    uri_attr_names = {
        "printer-uri-supported",
        "job-uri",
        "job-printer-uri",
        "printer-icons",
        "printer-strings-uri",
        "printer-more-info",
        "printer-supply-info-uri",
        "printer-config-change-uri",
    }
    # Loop invariant: out holds all rewritten IPP header/group/attribute bytes before pos.
    while pos < length:
        tag = frame[pos]
        if tag == _TAG_END:
            out.extend(frame[pos:])
            return bytes(out)
        if tag <= 0x0F:
            out.append(tag)
            last_name = ""
            pos += 1
            continue
        if pos + 5 > length:
            return frame
        name_len = struct.unpack(">H", frame[pos + 1 : pos + 3])[0]
        val_len_pos = pos + 3 + name_len
        if val_len_pos + 2 > length:
            return frame
        val_len = struct.unpack(">H", frame[val_len_pos : val_len_pos + 2])[0]
        val_end = val_len_pos + 2 + val_len
        if val_end > length:
            return frame
        raw_name = frame[pos + 3 : val_len_pos].decode("utf-8", errors="ignore")
        attr_name = raw_name or last_name
        if raw_name:
            last_name = raw_name
        if tag == _TAG_URI:
            orig_uri = frame[val_len_pos + 2 : val_end].decode("utf-8", errors="ignore")
            rewritten = _rewrite_response_uri(
                orig_uri,
                attr_name,
                target_host_lower,
                uri_attr_names,
                public_ipp_netloc,
                public_ipps_netloc,
                public_http_scheme,
                public_http_netloc,
            )
            new_val = rewritten.encode("utf-8")
            out.extend(frame[pos:val_len_pos])
            out.extend(struct.pack(">H", len(new_val)))
            out.extend(new_val)
        else:
            out.extend(frame[pos:val_end])
        pos = val_end
    return bytes(out)


def _rewrite_response_uri(
    orig_uri: str,
    attr_name: str,
    printer_host_lower: str,
    uri_attr_names: set[str],
    public_ipp_netloc: str,
    public_ipps_netloc: str,
    public_http_scheme: str,
    public_http_netloc: str,
) -> str:
    parsed = urlparse(orig_uri)
    if not parsed.scheme or not parsed.netloc:
        return orig_uri
    host_matches = (parsed.hostname or "").lower() == printer_host_lower
    if not host_matches and attr_name not in uri_attr_names:
        return orig_uri
    scheme = parsed.scheme.lower()
    if scheme == "ipp" and public_ipp_netloc:
        path = parsed.path or "/ipp/print"
        return urlunparse(("ipp", public_ipp_netloc, path, parsed.params, parsed.query, parsed.fragment))
    if scheme == "ipps" and public_ipps_netloc:
        path = parsed.path or "/ipp/print"
        return urlunparse(("ipps", public_ipps_netloc, path, parsed.params, parsed.query, parsed.fragment))
    if scheme in ("http", "https") and public_http_netloc:
        return urlunparse((public_http_scheme, public_http_netloc, parsed.path, parsed.params, parsed.query, parsed.fragment))
    return orig_uri


def _rewrite_uri_authority(orig_uri: str, new_scheme: str, new_netloc: str) -> str:
    parsed = urlparse(orig_uri)
    if not parsed.scheme or not parsed.netloc:
        return orig_uri
    return urlunparse((new_scheme, new_netloc, parsed.path, parsed.params, parsed.query, parsed.fragment))


def _decode_ipp_groups(frame: bytes, target_group: int) -> list[dict[str, list[Any]]]:
    if len(frame) < 9:
        return []
    groups: list[dict[str, list[Any]]] = []
    pos, current, last_name = 8, None, ""
    # Loop invariant: groups holds all completed target_group dicts parsed before byte offset pos.
    while pos < len(frame):
        tag = frame[pos]
        if tag == _TAG_END:
            break
        if tag <= 0x0F:
            current, last_name, pos = _switch_group(groups, tag, target_group, pos)
            continue
        last_name, pos = _read_attribute_into(frame, pos, tag, current, last_name)
    return groups


def _switch_group(
    groups: list[dict[str, list[Any]]], tag: int, target_group: int, pos: int
) -> tuple[dict[str, list[Any]] | None, str, int]:
    if tag != target_group:
        return None, "", pos + 1
    bucket: dict[str, list[Any]] = {}
    groups.append(bucket)
    return bucket, "", pos + 1


def _read_attribute_into(
    frame: bytes, pos: int, tag: int, bucket: dict[str, list[Any]] | None, last_name: str
) -> tuple[str, int]:
    if pos + 5 > len(frame):
        return last_name, len(frame)
    name_len = struct.unpack(">H", frame[pos + 1 : pos + 3])[0]
    val_len_pos = pos + 3 + name_len
    if val_len_pos + 2 > len(frame):
        return last_name, len(frame)
    val_len = struct.unpack(">H", frame[val_len_pos : val_len_pos + 2])[0]
    val_end = val_len_pos + 2 + val_len
    if val_end > len(frame):
        return last_name, len(frame)
    name = frame[pos + 3 : val_len_pos].decode("utf-8", errors="ignore") or last_name
    raw_val = frame[val_len_pos + 2 : val_end]
    _store_decoded(bucket, name, tag, raw_val)
    return name, val_end


def _store_decoded(bucket: dict[str, list[Any]] | None, name: str, tag: int, raw: bytes) -> None:
    if bucket is None or not name:
        return
    bucket.setdefault(name, []).append(_decode_value(tag, raw))


def _decode_value(tag: int, raw: bytes) -> Any:
    if tag in (_TAG_INTEGER, _TAG_ENUM) and len(raw) == 4:
        return struct.unpack(">i", raw)[0]
    if tag == _TAG_BOOLEAN and len(raw) == 1:
        return raw[0] != 0
    return raw.decode("utf-8", errors="ignore")


def _project_ipp_job(group: dict[str, list[Any]]) -> IppJobInfo:
    job_id = _first_val(group, "job-id")
    state_code = _first_val(group, "job-state")
    impressions = _first_val(group, "job-impressions-completed")
    return IppJobInfo(
        job_id=job_id if isinstance(job_id, int) else 0,
        name=str(_first_val(group, "job-name") or "Untitled"),
        state=_JOB_STATES.get(state_code, "Unknown") if isinstance(state_code, int) else "Unknown",
        user=str(_first_val(group, "job-originating-user-name") or ""),
        impressions_completed=impressions if isinstance(impressions, int) else None,
    )


def _first_val(group: dict[str, list[Any]], key: str) -> Any:
    values = group.get(key)
    return values[0] if values else None


def _build_operation_group(ipp_uri: str, job_name: str, mime_type: str) -> bytes:
    return b"".join(
        [
            _encode_str(_TAG_CHARSET, "attributes-charset", "utf-8"),
            _encode_str(_TAG_LANG, "attributes-natural-language", "en"),
            _encode_str(_TAG_URI, "printer-uri", ipp_uri),
            _encode_str(_TAG_NAME, "requesting-user-name", "hp-webui"),
            _encode_str(_TAG_NAME, "job-name", job_name[:120]),
            _encode_str(_TAG_MIME, "document-format", mime_type),
        ]
    )


def _build_job_group(options: PrintJobOptions) -> bytes:
    return b"".join(
        [
            _encode_int(_TAG_INTEGER, "copies", options.copies),
            _encode_str(_TAG_KEYWORD, "sides", options.sides),
            _encode_str(_TAG_KEYWORD, "print-color-mode", options.color_mode),
            _encode_int(_TAG_ENUM, "print-quality", options.quality),
            _encode_int(_TAG_ENUM, "orientation-requested", options.orientation),
            _encode_str(_TAG_KEYWORD, "print-scaling", options.scaling),
            _encode_media_col(options.media_size, options.media_type),
        ]
    )


def _encode_media_col(media_size: str, media_type: str) -> bytes:
    width_mm100, height_mm100 = MEDIA_DIMENSIONS_MM100.get(media_size, (21000, 29700))
    return b"".join(
        [
            _encode_raw(_TAG_BEG_COLLECTION, "media-col", b""),
            _encode_str(_TAG_MEMBER_NAME, "", "media-size"),
            _encode_raw(_TAG_BEG_COLLECTION, "", b""),
            _encode_str(_TAG_MEMBER_NAME, "", "x-dimension"),
            _encode_int(_TAG_INTEGER, "", width_mm100),
            _encode_str(_TAG_MEMBER_NAME, "", "y-dimension"),
            _encode_int(_TAG_INTEGER, "", height_mm100),
            _encode_raw(_TAG_END_COLLECTION, "", b""),
            _encode_str(_TAG_MEMBER_NAME, "", "media-type"),
            _encode_str(_TAG_KEYWORD, "", media_type),
            _encode_raw(_TAG_END_COLLECTION, "", b""),
        ]
    )


def _normalize_ipp_scheme(url: str) -> str:
    if url.startswith("https://"):
        return "ipps://" + url[8:]
    if url.startswith("http://"):
        return "ipp://" + url[7:]
    return url


def _encode_str(tag: int, name: str, value: str) -> bytes:
    return _encode_raw(tag, name, value.encode("utf-8"))


def _encode_int(tag: int, name: str, value: int) -> bytes:
    return _encode_raw(tag, name, struct.pack(">i", value))


def _encode_raw(tag: int, name: str, value: bytes) -> bytes:
    name_bytes = name.encode("utf-8")
    return struct.pack(">BH", tag, len(name_bytes)) + name_bytes + struct.pack(">H", len(value)) + value
