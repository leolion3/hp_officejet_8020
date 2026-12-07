"""Pure LEDM and eSCL XML parsers and builders for HP OfficeJet Pro devices."""

from __future__ import annotations

import xml.etree.ElementTree as ET

from app.schemas import (
    AlertEntry,
    ConsumableItem,
    DeviceInfo,
    PrinterStatus,
    QuietModeUpdateRequest,
    RangeSupport,
    ScanJobInfo,
    ScanJobOptions,
    ScannerCapabilities,
    ScannerState,
    ScanSourceCaps,
    SupplySystemInfo,
    UsageMetrics,
)

_SUPPORTED_FORMATS = ("application/pdf", "image/jpeg")
_SUPPORTED_COLORS = ("RGB24", "Grayscale8", "BlackAndWhite1")


def parse_device_info(xml_text: str) -> DeviceInfo:
    """Extract full software, firmware, hardware, power, and RAM/ROM telemetry.

    Hoare Triple:
        {P}: xml_text is any string (empty or ProductConfigDyn XML).
        C:   Extract root LEDM version, ProductInformation, ProductSettings, and Memory nodes.
        {Q}: Returns DeviceInfo populated with all available hardware/software fields.
    """
    root = _safe_parse_xml(xml_text)
    if root is None:
        return DeviceInfo()
    ledm_ver = _direct_child(root, "Version")
    info = _first_element(root, "ProductInformation") or root
    fw_ver = _direct_child(info, "Version") or info
    mfr = _first_element(info, "Manufacturer")
    region = _first_element(info, "RegionInformation")
    quiet = _first_element(root, "QuietPrintModeSchedule")
    ram_kb, rom_kb = _extract_storage_slots(root)
    start_t, stop_t = _extract_quiet_times(quiet)
    return DeviceInfo(
        model=_find_text(info, "MakeAndModel", "HP OfficeJet Pro"),
        sku=_find_text(info, "SKUIdentifier"),
        firmware=_find_text(fw_ver, "Revision", "Unknown"),
        firmware_date=_find_text(fw_ver, "Date"),
        firmware_download_id=_find_text(info, "FirmwareDownloadID"),
        ledm_revision=_find_text(ledm_ver, "Revision") if ledm_ver is not None else "",
        ledm_date=_find_text(ledm_ver, "Date") if ledm_ver is not None else "",
        serial_number=_find_text(info, "SerialNumber"),
        product_number=_find_text(info, "ProductNumber"),
        service_id=_find_text(info, "ServiceID"),
        derivative_number=_find_text(info, "ProductDerivativeNumber"),
        derivative_status=_find_text(info, "ProductDerivativeFlavorStatus"),
        woobe_series_id=_find_text(info, "WOOBESeriesID"),
        manufacturer_date=_find_text(mfr, "Date") if mfr is not None else "",
        hostname=_find_first_text(root, ("DeviceName", "Hostname", "BonjourName"), ""),
        uuid=_find_text(info, "UUID"),
        region=_find_text(root, "CountryAndRegionName"),
        region_id=_find_text(region, "RegionIdentifier") if region is not None else "",
        region_attempts_remaining=_parse_optional_int(
            _find_text(region, "SuccessfulAttemptsRemaining") if region is not None else ""
        ),
        language=_find_text(root, "DeviceLanguage"),
        available_languages_count=len(_iter_elements(info, "Language")),
        password_set=_find_text(info, "PasswordStatus").lower() == "set",
        oobe_phase=_find_text(root, "OobePhase"),
        device_timestamp=_find_text(root, "TimeStamp"),
        duplex_installed=_find_text(info, "DuplexUnit").lower() == "installed",
        duplex_binding=_find_text(root, "DuplexBindingOption"),
        fax_installed=_find_text(root, "Fax").lower() == "yes",
        display_type=_find_text(root, "Display"),
        display_contrast=_parse_optional_int(_find_text(root, "Contrast")),
        control_panel_access=_find_text(root, "ControlPanelAccess"),
        power_save=_find_text(root, "PowerSave"),
        power_save_timeout=_find_text(root, "PowerSaveTimeout"),
        auto_off_time=_find_text(root, "AutoOffTime"),
        deep_sleep_mode=_find_text(root, "DeepSleepEnergyUsageMode"),
        quiet_mode_enabled=_find_text(root, "QuietPrintMode").lower() == "enabled",
        quiet_schedule_enabled=(_find_text(quiet, "State").lower() == "enabled") if quiet is not None else False,
        quiet_schedule_active=(_find_text(quiet, "IsActive").lower() == "true") if quiet is not None else False,
        quiet_start_time=start_t,
        quiet_stop_time=stop_t,
        quiet_schedule=f"{start_t}–{stop_t}" if start_t and stop_t else "",
        memory_available_kb=_parse_optional_int(_find_text(root, "AvailableMemory")),
        memory_total_kb=_parse_optional_int(_find_text(root, "TotalMemory")),
        ram_capacity_kb=ram_kb,
        rom_capacity_kb=rom_kb,
    )


def parse_supply_system(config_xml: str) -> SupplySystemInfo:
    """Extract global supply configuration and supported cartridge models.

    Hoare Triple:
        {P}: config_xml is ConsumableConfigDyn XML (possibly empty).
        C:   Parse ProductConsumableInfo flags and SupportedConsumable lists.
        {Q}: Returns SupplySystemInfo populated with device supply policy settings.
    """
    root = _safe_parse_xml(config_xml)
    if root is None:
        return SupplySystemInfo()
    info = _first_element(root, "ProductConsumableInfo")
    if info is None:
        return SupplySystemInfo()
    return SupplySystemInfo(
        alignment_mode=_find_text(info, "AlignmentMode"),
        chip_info_mode=_find_text(info, "CartridgeChipInfo"),
        slot_direction=_find_text(info, "ConsumableSlotDirection"),
        ik_code=_find_text(info, "IK"),
        single_cartridge_mode=_find_text(info, "SingleCartridgeMode"),
        store_usage_data=_find_text(info, "StoreUsageData"),
        anti_theft_mode=_find_text(info, "AntiTheftMode"),
        subscription_level=_parse_optional_int(_find_text(info, "MarkingAgentSubscriptionLevel")),
        supported_models=_extract_supported_models(info),
    )


def parse_consumables(config_xml: str, usage_xml: str = "") -> list[ConsumableItem]:
    """Merge ConsumableConfigDyn and ConsumableSubunit telemetry into extended cartridge records.

    Hoare Triple:
        {P}: config_xml and usage_xml are XML strings (possibly empty).
        C:   Parse ConsumableInfo nodes and enrich with drop, prime, and status-bit telemetry.
        {Q}: Returns ordered list of ConsumableItem entries.
    """
    root = _safe_parse_xml(config_xml)
    if root is None:
        return []
    usage_by_station = _index_consumable_usage(usage_xml)
    return [_project_consumable(node, usage_by_station) for node in _iter_elements(root, "ConsumableInfo")]


_DEFAULT_BLACK_NL_PER_DROP = 10.0
_DEFAULT_COLOR_NL_PER_DROP = 6.0


def parse_ink_calibration(usage_xml: str) -> tuple[float, float]:
    """Derive per-drop nanoliter calibration for Black and Color channels.

    Hoare Triple:
        {P}: usage_xml is ProductUsageDyn XML (possibly empty).
        C:   Divide PonyExpress microliter totals (PEID 64107/64109) by channel drop sums.
        {Q}: Returns (black_nl_per_drop, color_nl_per_drop) clamped to [1.0, 50.0].
    """
    root = _safe_parse_xml(usage_xml)
    if root is None:
        return _DEFAULT_BLACK_NL_PER_DROP, _DEFAULT_COLOR_NL_PER_DROP
    black_ul, color_ul = _extract_pe_ink_microliters(root)
    black_drops, color_drops = _sum_channel_drops(root)
    black_nl = _calc_nl_per_drop(black_ul, black_drops, _DEFAULT_BLACK_NL_PER_DROP)
    color_nl = _calc_nl_per_drop(color_ul, color_drops, _DEFAULT_COLOR_NL_PER_DROP)
    return black_nl, color_nl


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
    """Extract lifetime print, scan, duplex, jam, quiet-mode, and ink counters.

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
    quiet_node = _first_element(printer, "QuietModeImpressions")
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
        quiet_mode_impressions=_parse_optional_int(_find_text(quiet_node, "TotalImpressions") if quiet_node is not None else ""),
    )


def parse_scanner_state(xml_text: str) -> ScannerState:
    """Extract scanner state, reasons, ADF state, and recent job records from eSCL ScannerStatus XML."""
    root = _safe_parse_xml(xml_text)
    if root is None:
        return ScannerState()
    jobs = [_project_scan_job(node) for node in _iter_elements(root, "JobInfo")[:10]]
    reasons = [r for r in _collect_unique_texts(root, "StateReason") if r.lower() != "none"]
    return ScannerState(
        scanner_state=_find_text(root, "State", "Unknown"),
        state_reasons=reasons,
        adf_state=_find_text(root, "AdfState", "Unknown"),
        recent_jobs=jobs,
    )


def parse_scanner_capabilities(xml_text: str) -> ScannerCapabilities:
    """Extract distinct Platen and ADF limits plus Brightness/Contrast/Threshold ranges."""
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


def build_quiet_mode_xml(payload: QuietModeUpdateRequest) -> bytes:
    """Build an LEDM ProductConfigDyn PUT payload to toggle Quiet Print Mode and schedule.

    Hoare Triple:
        {P}: payload contains validated booleans and HH:MM start/stop times.
        C:   Serialize prdcfgdyn2:ProductConfigDyn with QuietPrintMode and QuietPrintModeSchedule.
        {Q}: Returns UTF-8 XML bytes ready for PUT /DevMgmt/ProductConfigDyn.xml.
    """
    mode_str = "enabled" if payload.enabled else "disabled"
    sched_str = "enabled" if (payload.enabled and payload.schedule_enabled) else "disabled"
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<prdcfgdyn2:ProductConfigDyn '
        'xmlns:dd="http://www.hp.com/schemas/imaging/con/dictionaries/1.0/" '
        'xmlns:prdcfgdyn="http://www.hp.com/schemas/imaging/con/ledm/productconfigdyn/2007/11/05" '
        'xmlns:prdcfgdyn2="http://www.hp.com/schemas/imaging/con/ledm/productconfigdyn/2009/03/16">'
        "<prdcfgdyn2:ProductSettings>"
        f"<dd:QuietPrintMode>{mode_str}</dd:QuietPrintMode>"
        "<prdcfgdyn2:QuietPrintModeSchedule>"
        f"<prdcfgdyn:State>{sched_str}</prdcfgdyn:State>"
        "<prdcfgdyn:TimeSettings><prdcfgdyn:TimeSetting>"
        f"<prdcfgdyn:StartTime>{payload.start_time}:00.0Z</prdcfgdyn:StartTime>"
        f"<prdcfgdyn:StopTime>{payload.stop_time}:00.0Z</prdcfgdyn:StopTime>"
        "</prdcfgdyn:TimeSetting></prdcfgdyn:TimeSettings>"
        "</prdcfgdyn2:QuietPrintModeSchedule>"
        "</prdcfgdyn2:ProductSettings>"
        "</prdcfgdyn2:ProductConfigDyn>"
    )
    return xml.encode("utf-8")


def build_escl_scan_xml(options: ScanJobOptions, effective_format: str) -> bytes:
    """Build an eSCL 2.63 ScanSettings XML payload with region, PPI, and tone controls."""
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
        "<pwg:ScanRegions><pwg:ScanRegion>"
        "<pwg:ContentRegionUnits>escl:ThreeHundredthsOfInches</pwg:ContentRegionUnits>"
        f"<pwg:Height>{options.height}</pwg:Height><pwg:Width>{options.width}</pwg:Width>"
        f"<pwg:XOffset>{options.x_offset}</pwg:XOffset><pwg:YOffset>{options.y_offset}</pwg:YOffset>"
        "</pwg:ScanRegion></pwg:ScanRegions></scan:ScanSettings>"
    )
    return xml.encode("utf-8")


def _extract_storage_slots(root: ET.Element) -> tuple[int | None, int | None]:
    ram_kb, rom_kb = None, None
    # Loop invariant: ram_kb and rom_kb hold capacities seen in prior DigitalStorageConfig nodes.
    for node in _iter_elements(root, "DigitalStorageConfig"):
        kind = _find_text(node, "DigitalStorageTypeEnum").lower()
        cap = _parse_optional_int(_find_text(node, "MaxCapacity"))
        if kind == "ram":
            ram_kb = cap
        elif kind == "rom":
            rom_kb = cap
    return ram_kb, rom_kb


def _extract_quiet_times(quiet_node: ET.Element | None) -> tuple[str, str]:
    if quiet_node is None:
        return "22:00", "08:00"
    start = _find_text(quiet_node, "StartTime")[:5] or "22:00"
    stop = _find_text(quiet_node, "StopTime")[:5] or "08:00"
    return start, stop


def _extract_supported_models(info: ET.Element) -> dict[str, list[str]]:
    supported: dict[str, list[str]] = {}
    # Loop invariant: supported maps every visited ConsumableLabelCode to its selectibility numbers.
    for item in _iter_elements(info, "SupportedConsumable"):
        code = _find_text(item, "ConsumableLabelCode")
        if code:
            supported[code] = _collect_unique_texts(item, "ConsumableSelectibilityNumber")
    return supported


def _index_consumable_usage(usage_xml: str) -> dict[str, dict[str, object]]:
    root = _safe_parse_xml(usage_xml)
    if root is None:
        return {}
    indexed: dict[str, dict[str, object]] = {}
    # Loop invariant: indexed maps visited station IDs to their usage sub-dicts.
    for node in _iter_elements(root, "Consumable"):
        station = _find_text(node, "ConsumableStation")
        if station:
            indexed[station] = _extract_consumable_usage(node)
    return indexed


def _extract_consumable_usage(node: ET.Element) -> dict[str, object]:
    hp_drops, svc_drops = _extract_drop_counts(node)
    used_node = _first_element(node, "CumulativeMarkingAgentUsed")
    return {
        "raw_level": _parse_optional_int(_find_text(node, "ConsumableRawPercentageLevelRemaining")),
        "hp_drops": hp_drops,
        "service_drops": svc_drops,
        "cumulative_count": _parse_optional_int(_find_text(node, "CumulativeConsumableCount")),
        "cumulative_used_ml": _parse_optional_float(_find_text(used_node, "ValueFloat") if used_node is not None else ""),
        "status_bits": _find_text(node, "SupplyStatusBits"),
        "post_ink_alerts": _parse_optional_int(_find_text(node, "PostInkAlertCounter")),
        "prime_events": _parse_optional_int(_find_text(node, "PrimeEventCounter")),
        "prime_l0": _parse_optional_int(_find_text(node, "PrimeEventLevel0Counter")),
        "prime_l1": _parse_optional_int(_find_text(node, "PrimeEventLevel1Counter")),
        "prime_l2": _parse_optional_int(_find_text(node, "PrimeEventLevel2Counter")),
    }


def _extract_drop_counts(node: ET.Element) -> tuple[int | None, int | None]:
    hp_drops, svc_drops = None, None
    for entry in _iter_elements(node, "UsageByMarkingAgentCount"):
        kind = _find_text(entry, "MarkingAgentCountType")
        count = _parse_optional_int(_find_text(entry, "MarkingAgentCount"))
        if kind == "HPDropsCount":
            hp_drops = count
        elif kind == "serviceDropsCount":
            svc_drops = count
    return hp_drops, svc_drops


def _project_consumable(
    node: ET.Element, usage_by_station: dict[str, dict[str, object]]
) -> ConsumableItem:
    label = _find_text(node, "ConsumableLabelCode", "Unknown")
    station = _find_text(node, "ConsumableStation", "")
    extra = usage_by_station.get(station, {})
    cap_raw = _parse_optional_int(_find_text(node, "MaxCapacity"))
    is_head = label.upper() == "CMYK" or _find_text(node, "ConsumableTypeEnum").lower() == "printhead"
    install_node = _first_element(node, "Installation")
    mfr_node = _first_element(node, "Manufacturer")
    return ConsumableItem(
        label=label,
        level=_parse_optional_int(_find_text(node, "ConsumablePercentageLevelRemaining")),
        raw_level=_as_opt_int(extra.get("raw_level")),
        state=_find_text(node, "ConsumableState", "Unknown"),
        measured_state=_find_text(node, "MeasuredQuantityState"),
        station=station,
        product_number=_find_text(node, "ConsumableSelectibilityNumber"),
        serial_number=_find_text(node, "SerialNumber"),
        unique_id=_find_first_text(node, ("ConsumableUniqueID", "ConsumableID"), ""),
        family_name=_find_text(node, "ConsumableFamilyName"),
        sub_brand=_find_text(node, "ConsumableSubBrand"),
        manufacturer=_find_text(mfr_node, "Name") if mfr_node is not None else "",
        manufacture_date=_find_text(mfr_node, "Date") if mfr_node is not None else "",
        region_id=_find_text(node, "RegionIdentifier"),
        level_style=_find_text(node, "ConsumableLevelMessagingStyle"),
        capacity_ml=round(cap_raw / 10.0, 1) if cap_raw is not None else None,
        install_date=_find_text(install_node, "Date") if install_node is not None else "",
        last_used_date=_find_text(node, "ConsumableLastUsedDate"),
        hp_drops=_as_opt_int(extra.get("hp_drops")),
        service_drops=_as_opt_int(extra.get("service_drops")),
        cumulative_count=_as_opt_int(extra.get("cumulative_count")),
        cumulative_used_ml=_as_opt_float(extra.get("cumulative_used_ml")),
        status_bits=str(extra.get("status_bits") or ""),
        post_ink_alerts=_as_opt_int(extra.get("post_ink_alerts")),
        prime_events=_as_opt_int(extra.get("prime_events")),
        prime_l0=_as_opt_int(extra.get("prime_l0")),
        prime_l1=_as_opt_int(extra.get("prime_l1")),
        prime_l2=_as_opt_int(extra.get("prime_l2")),
        raw_data_hex=_find_text(node, "ConsumableRawData"),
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
    return _parse_source_caps(caps_node, _parse_optional_int(_find_text(adf_node, "FeederCapacity")))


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


def _parse_range(root: ET.Element, tag: str, d_min: int, d_max: int, d_norm: int) -> RangeSupport:
    node = _first_element(root, tag)
    if node is None:
        return RangeSupport(min=d_min, max=d_max, normal=d_norm)
    min_val = _parse_optional_int(_find_text(node, "Min"))
    max_val = _parse_optional_int(_find_text(node, "Max"))
    norm_val = _parse_optional_int(_find_text(node, "Normal"))
    return RangeSupport(
        min=min_val if min_val is not None else d_min,
        max=max_val if max_val is not None else d_max,
        normal=norm_val if norm_val is not None else d_norm,
    )


def _direct_child(parent: ET.Element, target: str) -> ET.Element | None:
    return next((child for child in parent if _local_name(child.tag) == target), None)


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


def _as_opt_int(val: object) -> int | None:
    return val if isinstance(val, int) else None


def _as_opt_float(val: object) -> float | None:
    return val if isinstance(val, (int, float)) else None


def _extract_pe_ink_microliters(root: ET.Element) -> tuple[int, int]:
    counters = {
        node.attrib.get("PEID", ""): _parse_optional_int((node.text or "").strip()) or 0
        for node in _iter_elements(root, "PECounter")
    }
    return counters.get("64107", 0), counters.get("64109", 0)


def _sum_channel_drops(root: ET.Element) -> tuple[int, int]:
    black_drops, color_drops = 0, 0
    # Loop invariant: black_drops and color_drops hold summed print+service drops for visited channels.
    for node in _iter_elements(root, "Consumable"):
        drops = _sum_node_drops(node)
        is_black = _find_text(node, "MarkerColor").lower() == "black"
        black_drops += drops if is_black else 0
        color_drops += 0 if is_black else drops
    return black_drops, color_drops


def _sum_node_drops(node: ET.Element) -> int:
    hp_drops, svc_drops = _extract_drop_counts(node)
    return (hp_drops or 0) + (svc_drops or 0)


def _calc_nl_per_drop(microliters: int, drops: int, fallback: float) -> float:
    if microliters <= 0 or drops <= 0:
        return fallback
    raw_nl = (microliters * 1000.0) / drops
    return max(1.0, min(50.0, raw_nl))
