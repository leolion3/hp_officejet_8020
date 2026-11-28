"""Pure LEDM and eSCL XML parsers and builders for HP OfficeJet Pro devices."""

from __future__ import annotations

import xml.etree.ElementTree as ET

from app.schemas import (
    AlertEntry,
    ConsumableItem,
    DeviceInfo,
    PrinterStatus,
    RangeSupport,
    ScanJobInfo,
    ScanJobOptions,
    ScannerCapabilities,
    ScannerState,
    ScanSourceCaps,
    UsageMetrics,
)

_SUPPORTED_FORMATS = ("application/pdf", "image/jpeg")
_SUPPORTED_COLORS = ("RGB24", "Grayscale8", "BlackAndWhite1")


def parse_device_info(xml_text: str) -> DeviceInfo:
    """Extract hardware model, SKU, firmware, duplex, quiet mode, and RAM from ProductConfigDyn.

    Hoare Triple:
        {P}: xml_text is any string (empty or XML).
        C:   Extract ProductInformation, ProductSettings, and Memory fields.
        {Q}: Returns DeviceInfo populated from XML or safe defaults.
    """
    root = _safe_parse_xml(xml_text)
    if root is None:
        return DeviceInfo()
    prod_info = _first_element(root, "ProductInformation") or root
    return DeviceInfo(
        model=_find_text(prod_info, "MakeAndModel", "HP OfficeJet Pro"),
        sku=_find_text(prod_info, "SKUIdentifier"),
        firmware=_find_text(prod_info, "Revision", "Unknown"),
        firmware_date=_find_text(prod_info, "Date"),
        serial_number=_find_text(prod_info, "SerialNumber"),
        product_number=_find_text(prod_info, "ProductNumber"),
        hostname=_find_first_text(root, ("DeviceName", "Hostname", "BonjourName"), ""),
        uuid=_find_text(prod_info, "UUID"),
        region=_find_text(root, "CountryAndRegionName"),
        duplex_installed=_find_text(prod_info, "DuplexUnit").lower() == "installed",
        quiet_mode_enabled=_find_text(root, "QuietPrintMode").lower() == "enabled",
        quiet_schedule=_extract_quiet_schedule(root),
        memory_available_kb=_parse_optional_int(_find_text(root, "AvailableMemory")),
        memory_total_kb=_parse_optional_int(_find_text(root, "TotalMemory")),
    )


def parse_consumables(config_xml: str, usage_xml: str = "") -> list[ConsumableItem]:
    """Merge ConsumableConfigDyn and ConsumableSubunit telemetry into rich cartridge records.

    Hoare Triple:
        {P}: config_xml and usage_xml are XML strings (possibly empty).
        C:   Parse ConsumableInfo nodes and enrich with raw drop/percentage telemetry by station.
        {Q}: Returns ordered list of ConsumableItem entries.
    """
    root = _safe_parse_xml(config_xml)
    if root is None:
        return []
    usage_by_station = _index_consumable_usage(usage_xml)
    return [
        _project_consumable(node, usage_by_station)
        for node in _iter_elements(root, "ConsumableInfo")
    ]


def parse_status(xml_text: str) -> PrinterStatus:
    """Extract deduplicated status categories and detailed alerts from ProductStatusDyn XML.

    Hoare Triple:
        {P}: xml_text is any string (empty or XML).
        C:   Parse StatusCategory tokens and AlertTable Alert entries.
        {Q}: Returns PrinterStatus with unique categories and structured AlertEntry list.
    """
    root = _safe_parse_xml(xml_text)
    if root is None:
        return PrinterStatus()
    return PrinterStatus(
        categories=_collect_unique_texts(root, "StatusCategory"),
        alerts=[_project_alert(node) for node in _iter_elements(root, "Alert")],
    )


def parse_usage(xml_text: str) -> UsageMetrics:
    """Extract lifetime print, scan, duplex, jam, and ink consumption counters.

    Hoare Triple:
        {P}: xml_text is any string (empty or XML).
        C:   Read PrinterSubunit and ScannerEngineSubunit numeric counters.
        {Q}: Returns UsageMetrics with parsed ints/floats or None where absent.
    """
    root = _safe_parse_xml(xml_text)
    if root is None:
        return UsageMetrics()
    printer = _first_element(root, "PrinterSubunit") or root
    scanner = _first_element(root, "ScannerEngineSubunit") or root
    ink_node = _first_element(printer, "CumulativeMarkingAgentUsed")
    return UsageMetrics(
        total_impressions=_parse_optional_int(_find_text(printer, "TotalImpressions")),
        monochrome_impressions=_parse_optional_int(_find_text(printer, "MonochromeImpressions")),
        color_impressions=_parse_optional_int(_find_text(printer, "ColorImpressions")),
        simplex_sheets=_parse_optional_int(_find_text(printer, "SimplexSheets")),
        duplex_sheets=_parse_optional_int(_find_text(printer, "DuplexSheets")),
        scans=_parse_optional_int(_find_text(scanner, "ScanImages")),
        adf_scans=_parse_optional_int(_find_text(scanner, "AdfImages")),
        flatbed_scans=_parse_optional_int(_find_text(scanner, "FlatbedImages")),
        jams=_parse_optional_int(_find_text(printer, "JamEvents")),
        mispicks=_parse_optional_int(_find_text(printer, "MispickEvents")),
        total_ink_used_ml=_parse_optional_float(_find_text(ink_node, "ValueFloat") if ink_node is not None else ""),
    )


def parse_scanner_state(xml_text: str) -> ScannerState:
    """Extract scanner state, ADF state, and recent job records from eSCL ScannerStatus XML.

    Hoare Triple:
        {P}: xml_text is any string (empty or XML).
        C:   Read State, AdfState, and up to 10 JobInfo elements.
        {Q}: Returns ScannerState with normalized state strings and job list.
    """
    root = _safe_parse_xml(xml_text)
    if root is None:
        return ScannerState()
    jobs = [_project_scan_job(node) for node in _iter_elements(root, "JobInfo")[:10]]
    return ScannerState(
        scanner_state=_find_text(root, "State", "Unknown"),
        adf_state=_find_text(root, "AdfState", "Unknown"),
        recent_jobs=jobs,
    )


def parse_scanner_capabilities(xml_text: str) -> ScannerCapabilities:
    """Extract distinct Platen and ADF limits plus Brightness/Contrast/Threshold ranges.

    Hoare Triple:
        {P}: xml_text is any string (empty or XML).
        C:   Parse PlatenInputCaps, AdfSimplexInputCaps, FeederCapacity, and range supports.
        {Q}: Returns ScannerCapabilities matching exact device hardware bounds.
    """
    root = _safe_parse_xml(xml_text)
    if root is None:
        return ScannerCapabilities()
    platen_node = _first_element(root, "PlatenInputCaps")
    adf_node = _first_element(root, "Adf")
    return ScannerCapabilities(
        version=_find_text(root, "Version"),
        platen=_parse_source_caps(platen_node, None) if platen_node is not None else ScanSourceCaps(),
        adf=_parse_adf_caps(adf_node) if adf_node is not None else None,
        brightness=_parse_range(root, "BrightnessSupport", 0, 2000, 1000),
        contrast=_parse_range(root, "ContrastSupport", 0, 2000, 1000),
        threshold=_parse_range(root, "ThresholdSupport", 0, 255, 128),
    )


def build_escl_scan_xml(options: ScanJobOptions, effective_format: str) -> bytes:
    """Build an eSCL 2.63 ScanSettings XML payload with region, PPI, and tone controls.

    Hoare Triple:
        {P}: options validated against hardware limits; effective_format is valid eSCL MIME.
        C:   Serialize ScanSettings including ScanRegions, Brightness, Contrast, and Threshold.
        {Q}: Returns UTF-8 XML bytes accepted by POST /eSCL/ScanJobs.
    """
    threshold_tag = (
        f"<scan:Threshold>{options.threshold}</scan:Threshold>"
        if options.color_mode == "BlackAndWhite1"
        else ""
    )
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<scan:ScanSettings xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03" '
        'xmlns:pwg="http://www.pwg.org/schemas/2010/12/sm">'
        "<pwg:Version>2.0</pwg:Version>"
        f"<scan:Intent>{options.intent}</scan:Intent>"
        f"<pwg:InputSource>{options.source}</pwg:InputSource>"
        f"<pwg:ContentType>{options.content_type}</pwg:ContentType>"
        f"<pwg:DocumentFormat>{effective_format}</pwg:DocumentFormat>"
        f"<scan:ColorMode>{options.color_mode}</scan:ColorMode>"
        f"<scan:XResolution>{options.dpi}</scan:XResolution>"
        f"<scan:YResolution>{options.dpi}</scan:YResolution>"
        f"<scan:Brightness>{options.brightness}</scan:Brightness>"
        f"<scan:Contrast>{options.contrast}</scan:Contrast>"
        f"{threshold_tag}"
        "<pwg:ScanRegions>"
        "<pwg:ScanRegion>"
        "<pwg:ContentRegionUnits>escl:ThreeHundredthsOfInches</pwg:ContentRegionUnits>"
        f"<pwg:Height>{options.height}</pwg:Height>"
        f"<pwg:Width>{options.width}</pwg:Width>"
        f"<pwg:XOffset>{options.x_offset}</pwg:XOffset>"
        f"<pwg:YOffset>{options.y_offset}</pwg:YOffset>"
        "</pwg:ScanRegion>"
        "</pwg:ScanRegions>"
        "</scan:ScanSettings>"
    )
    return xml.encode("utf-8")


def _index_consumable_usage(usage_xml: str) -> dict[str, dict[str, int | None]]:
    root = _safe_parse_xml(usage_xml)
    if root is None:
        return {}
    indexed: dict[str, dict[str, int | None]] = {}
    for node in _iter_elements(root, "Consumable"):
        station = _find_text(node, "ConsumableStation")
        if station:
            indexed[station] = _extract_consumable_usage(node)
    return indexed


def _extract_consumable_usage(node: ET.Element) -> dict[str, int | None]:
    hp_drops, svc_drops = _extract_drop_counts(node)
    return {
        "raw_level": _parse_optional_int(_find_text(node, "ConsumableRawPercentageLevelRemaining")),
        "hp_drops": hp_drops,
        "service_drops": svc_drops,
    }


def _extract_drop_counts(node: ET.Element) -> tuple[int | None, int | None]:
    hp_drops: int | None = None
    svc_drops: int | None = None
    for entry in _iter_elements(node, "UsageByMarkingAgentCount"):
        kind = _find_text(entry, "MarkingAgentCountType")
        count = _parse_optional_int(_find_text(entry, "MarkingAgentCount"))
        if kind == "HPDropsCount":
            hp_drops = count
        elif kind == "serviceDropsCount":
            svc_drops = count
    return hp_drops, svc_drops


def _project_consumable(
    node: ET.Element, usage_by_station: dict[str, dict[str, int | None]]
) -> ConsumableItem:
    label = _find_text(node, "ConsumableLabelCode", "Unknown")
    station = _find_text(node, "ConsumableStation", "")
    extra = usage_by_station.get(station, {})
    cap_raw = _parse_optional_int(_find_text(node, "MaxCapacity"))
    is_head = label.upper() == "CMYK" or _find_text(node, "ConsumableTypeEnum").lower() == "printhead"
    install_node = _first_element(node, "Installation")
    return ConsumableItem(
        label=label,
        level=_parse_optional_int(_find_text(node, "ConsumablePercentageLevelRemaining")),
        raw_level=extra.get("raw_level"),
        state=_find_text(node, "ConsumableState", "Unknown"),
        measured_state=_find_text(node, "MeasuredQuantityState"),
        station=station,
        product_number=_find_text(node, "ConsumableSelectibilityNumber"),
        capacity_ml=round(cap_raw / 10.0, 1) if cap_raw is not None else None,
        install_date=_find_text(install_node, "Date") if install_node is not None else "",
        last_used_date=_find_text(node, "ConsumableLastUsedDate"),
        hp_drops=extra.get("hp_drops"),
        service_drops=extra.get("service_drops"),
        is_refilled=_find_text(node, "IsRefilled").lower() == "true",
        is_printhead=is_head,
    )


def _project_alert(node: ET.Element) -> AlertEntry:
    return AlertEntry(
        alert_id=_find_text(node, "ProductStatusAlertID", "unknown"),
        severity=_find_text(node, "Severity", "Info"),
        color=_find_text(node, "AlertDetailsMarkerColor"),
        slot=_find_text(node, "AlertDetailsMarkerLocation"),
        error_code=_find_text(node, "AlertDetailsErrorCode"),
    )


def _parse_adf_caps(adf_node: ET.Element) -> ScanSourceCaps:
    caps_node = _first_element(adf_node, "AdfSimplexInputCaps") or adf_node
    capacity = _parse_optional_int(_find_text(adf_node, "FeederCapacity"))
    return _parse_source_caps(caps_node, capacity)


def _parse_source_caps(node: ET.Element, feeder_capacity: int | None) -> ScanSourceCaps:
    return ScanSourceCaps(
        max_width=_parse_optional_int(_find_text(node, "MaxWidth")) or 2550,
        max_height=_parse_optional_int(_find_text(node, "MaxHeight")) or 3550,
        resolutions=_extract_resolutions(node),
        color_modes=_filter_supported(node, "ColorMode", _SUPPORTED_COLORS),
        intents=_collect_unique_texts(node, "Intent") or ["Document", "Photo", "Preview"],
        content_types=_collect_unique_texts(node, "ContentType") or ["TextAndPhoto", "Text", "Photo"],
        formats=_filter_supported(node, "DocumentFormat", _SUPPORTED_FORMATS),
        edge_detection=_collect_unique_texts(node, "SupportedEdge"),
        feeder_capacity=feeder_capacity,
    )


def _parse_range(
    root: ET.Element, tag: str, default_min: int, default_max: int, default_norm: int
) -> RangeSupport:
    node = _first_element(root, tag)
    if node is None:
        return RangeSupport(min=default_min, max=default_max, normal=default_norm)
    return RangeSupport(
        min=_parse_optional_int(_find_text(node, "Min")) or default_min,
        max=_parse_optional_int(_find_text(node, "Max")) or default_max,
        normal=_parse_optional_int(_find_text(node, "Normal")) or default_norm,
    )


def _extract_quiet_schedule(root: ET.Element) -> str:
    start = _find_text(root, "StartTime")[:5]
    stop = _find_text(root, "StopTime")[:5]
    return f"{start}–{stop}" if start and stop else ""


def _safe_parse_xml(xml_text: str) -> ET.Element | None:
    if not xml_text or not xml_text.strip():
        return None
    try:
        return ET.fromstring(xml_text)
    except ET.ParseError:
        return None


def _local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _iter_elements(root: ET.Element, target: str) -> list[ET.Element]:
    return [node for node in root.iter() if _local_name(node.tag) == target]


def _first_element(root: ET.Element, target: str) -> ET.Element | None:
    return next((node for node in root.iter() if _local_name(node.tag) == target), None)


def _iter_matching_texts(root: ET.Element, target: str) -> list[str]:
    return [
        node.text.strip()
        for node in root.iter()
        if _local_name(node.tag) == target and node.text and node.text.strip()
    ]


def _find_text(element: ET.Element, target: str, default: str = "") -> str:
    matches = _iter_matching_texts(element, target)
    return matches[0] if matches else default


def _find_first_text(element: ET.Element, targets: tuple[str, ...], default: str) -> str:
    for target in targets:
        found = _find_text(element, target)
        if found:
            return found
    return default


def _collect_unique_texts(root: ET.Element, target: str) -> list[str]:
    # Loop invariant: seen holds every distinct non-empty text visited so far in order.
    seen: list[str] = []
    for text in _iter_matching_texts(root, target):
        if text not in seen:
            seen.append(text)
    return seen


def _project_scan_job(node: ET.Element) -> ScanJobInfo:
    return ScanJobInfo(
        job_uuid=_find_text(node, "JobUuid", "unknown"),
        job_uri=_find_text(node, "JobUri"),
        state=_find_text(node, "JobState", "Unknown"),
        reason=_find_text(node, "JobStateReason"),
        images_completed=_parse_optional_int(_find_text(node, "ImagesCompleted")),
        age_seconds=_parse_optional_int(_find_text(node, "Age")),
    )


def _filter_supported(root: ET.Element, tag: str, allowed: tuple[str, ...]) -> list[str]:
    found = set(_collect_unique_texts(root, tag))
    matched = [item for item in allowed if item in found]
    return matched or list(allowed)


def _extract_resolutions(root: ET.Element) -> list[int]:
    parsed = {_parse_optional_int(val) for val in _collect_unique_texts(root, "XResolution")}
    valid = sorted(dpi for dpi in parsed if dpi is not None and 75 <= dpi <= 1200)
    return valid or [150, 300]


def _parse_optional_int(raw: str) -> int | None:
    return int(raw) if raw.isdigit() else None


def _parse_optional_float(raw: str) -> float | None:
    try:
        return float(raw) if raw else None
    except ValueError:
        return None
