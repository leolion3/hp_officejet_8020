"""RFC 8010/8011 IPP 2.0 binary frame builder, decoder, and proxy URI rewriter."""

from __future__ import annotations

import struct

from app.schemas import PrintJobOptions

_IPP_VERSION_20 = b"\x02\x00"
_IPP_OP_PRINT_JOB = b"\x00\x02"
_IPP_REQ_ID = b"\x00\x00\x00\x01"
_TAG_OPERATION = 0x01
_TAG_JOB = 0x02
_TAG_END = 0x03
_TAG_INTEGER = 0x21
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


def build_ipp_print_job(
    printer_uri: str,
    job_name: str,
    mime_type: str,
    payload: bytes,
    options: PrintJobOptions,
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


def rewrite_ipp_printer_uri(frame: bytes, target_uri: str) -> bytes:
    """Rewrite the printer-uri operation attribute inside a raw binary IPP request.

    Hoare Triple:
        {P}: frame is raw binary IPP request bytes; target_uri is non-empty URI string.
        C:   Walk Operation Attributes (group 0x01) and replace printer-uri (0x45) value.
        {Q}: Returns valid binary IPP frame targeting target_uri, or original frame if malformed.
    """
    if len(frame) < 9 or frame[8] != _TAG_OPERATION:
        return frame
    new_uri = _normalize_ipp_scheme(target_uri).encode("utf-8")
    return _scan_and_replace_uri(frame, new_uri)


def _scan_and_replace_uri(frame: bytes, new_uri: bytes) -> bytes:
    # Loop invariant: pos points to the next tag byte within operation group 0x01.
    pos = 9
    length = len(frame)
    while pos < length:
        tag = frame[pos]
        if tag <= 0x0F:
            return frame
        replacement, next_pos = _inspect_attribute(frame, pos, tag, new_uri)
        if replacement is not None:
            return replacement
        if next_pos <= pos:
            return frame
        pos = next_pos
    return frame


def _inspect_attribute(
    frame: bytes, pos: int, tag: int, new_uri: bytes
) -> tuple[bytes | None, int]:
    if pos + 5 > len(frame):
        return None, len(frame)
    name_len = struct.unpack(">H", frame[pos + 1 : pos + 3])[0]
    val_len_pos = pos + 3 + name_len
    if val_len_pos + 2 > len(frame):
        return None, len(frame)
    val_len = struct.unpack(">H", frame[val_len_pos : val_len_pos + 2])[0]
    val_end = val_len_pos + 2 + val_len
    if val_end > len(frame):
        return None, len(frame)
    name = frame[pos + 3 : val_len_pos]
    if tag == _TAG_URI and name == b"printer-uri":
        rebuilt = frame[:val_len_pos] + struct.pack(">H", len(new_uri)) + new_uri + frame[val_end:]
        return rebuilt, val_end
    return None, val_end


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
    attrs = [
        _encode_int(_TAG_INTEGER, "copies", options.copies),
        _encode_str(_TAG_KEYWORD, "sides", options.sides),
        _encode_str(_TAG_KEYWORD, "print-color-mode", options.color_mode),
        _encode_int(_TAG_ENUM, "print-quality", options.quality),
        _encode_int(_TAG_ENUM, "orientation-requested", options.orientation),
        _encode_str(_TAG_KEYWORD, "print-scaling", options.scaling),
        _encode_media_col(options.media_size, options.media_type),
    ]
    return b"".join(attrs)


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
    return (
        struct.pack(">BH", tag, len(name_bytes))
        + name_bytes
        + struct.pack(">H", len(value))
        + value
    )
