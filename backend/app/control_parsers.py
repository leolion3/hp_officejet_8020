"""Pure XML/JSON parsers and LEDM write payload builders for all printer subsystems."""

from __future__ import annotations

import json
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape as xml_escape

from app.control_schemas import (
    AdapterSummary,
    CopyDefaults,
    DevicePolicy,
    FirmwareControlInfo,
    HardwareLogEntry,
    LocalJobEntry,
    NetAppsConfig,
    OobeStageItem,
    PrintDefaults,
    SecurityTlsInfo,
    TrayStatus,
    TrayUpdateRequest,
    WalkupCreateRequest,
    WalkupDestination,
)


def parse_tray_status(dyn_xml: str, cap_xml: str) -> TrayStatus:
    """Parse Tray1 status and supported paper sizes/types from MediaHandling XMLs.

    Hoare Triple:
        {P}: dyn_xml and cap_xml are strings (empty or XML).
        C:   Extract InputTray fields and supported MediaSizeName/MediaType lists.
        {Q}: Returns TrayStatus with safe defaults for absent nodes.
    """
    dyn = _parse_xml(dyn_xml)
    cap = _parse_xml(cap_xml)
    tray = _first(dyn, "InputTray") if dyn is not None else None
    return TrayStatus(
        name=_text(tray, "InputBin", "Tray1"),
        tray_state=_text(tray, "TrayState", "unknown"),
        media_state=_text(tray, "MediaState", "unknown"),
        tray_lock=_text(tray, "TrayLock", "off"),
        media_size=_text(tray, "MediaSizeName", "iso_a4_210x297mm"),
        media_type=_text(tray, "MediaType", "plain"),
        plex=_text(tray, "Plex", "Duplex"),
        supported_sizes=_unique_texts(cap, "MediaSizeName"),
        supported_types=_unique_texts(cap, "MediaType"),
    )


def parse_print_defaults(xml_text: str) -> PrintDefaults:
    """Parse persistent print defaults from PrintConfigDyn XML."""
    root = _parse_xml(xml_text)
    if root is None:
        return PrintDefaults()
    return PrintDefaults(
        copies=_opt_int(_text(root, "DefaultPrintCopies")) or 1,
        quality=_text(root, "PrintQuality", "Normal"),
        orientation=_text(root, "DefaultPDLInterpreterOrientation", "Portrait"),
        courier=_text(root, "DefaultCourier", "regular"),
        borderless=_text(root, "BorderlessPrinting").lower() == "true",
        resolution=_text(root, "ResolutionSetting"),
        ink_sliders=_text(root, "InkSliders", "disabled"),
    )


def parse_copy_defaults(xml_text: str) -> CopyDefaults:
    """Parse photocopy configuration from CopyConfigDyn XML."""
    root = _parse_xml(xml_text)
    if root is None:
        return CopyDefaults()
    return CopyDefaults(
        copy_enabled=_text(root, "Copy", "enabled") == "enabled",
        color_copy_enabled=_text(root, "ColorCopy", "enabled") == "enabled",
        copies=_opt_int(_text(root, "DefaultNumberOfCopies")) or 1,
        lighter_darker=_opt_int_default(_text(root, "DefaultLighterDarker"), 4),
        optimize=_text(root, "DefaultOptimize", "Mixed"),
        reduce_enlarge=_text(root, "DefaultReduceEnlarge", "original"),
        reduce_enlarge_custom=_opt_int(_text(root, "DefaultReduceEnlargeCustom")) or 100,
        collation=_text(root, "DefaultCollation") == "enabled",
        quality=_text(root, "DefaultCopyQuality", "best"),
        margin_off=_text(root, "DefaultMarginOff", "enabled") == "enabled",
        sides=_text(root, "CopySides", "simplexToSimplex"),
        output_type=_text(root, "DefaultOutputType", "color"),
        input_source=_text(root, "DefaultInputSource", "Flatbed"),
        duplex_binding=_text(root, "DefaultDuplexBindingOption", "longEdge"),
    )


def parse_device_policy(prod_xml: str, supply_xml: str) -> DevicePolicy:
    """Parse writable power, control panel, duplex, and supply policy flags."""
    prod = _parse_xml(prod_xml)
    sup = _parse_xml(supply_xml)
    return DevicePolicy(
        power_save=_text(prod, "PowerSave", "on"),
        power_save_timeout=_text(prod, "PowerSaveTimeout", "5minutes"),
        auto_off_time=_text(prod, "AutoOffTime", "8hours"),
        deep_sleep_mode=_text(prod, "DeepSleepEnergyUsageMode", "saveMostEnergy"),
        key_press_volume=_text(prod, "KeyPressVolume", "soft"),
        control_panel_access=_text(prod, "ControlPanelAccess", "open"),
        control_panel_contrast=_opt_int_default(_text(prod, "Contrast"), 25),
        default_duplex=_text(prod, "Duplex") == "enabled",
        duplex_binding=_text(prod, "DuplexBindingOption", "longEdge"),
        cartridge_chip_info=_text(sup, "CartridgeChipInfo", "disabled"),
        store_usage_data=_text(sup, "StoreUsageData", "disabled"),
        anti_theft_mode=_text(sup, "AntiTheftMode", "disabled"),
    )


def parse_adapters(
    adapters_xml: str,
    eth_proto_xml: str,
    eth_stats_xml: str,
    wifi0_stats_xml: str,
    wifi0_wps_xml: str,
    wifi1_profile_xml: str,
) -> list[AdapterSummary]:
    """Assemble full Eth0, Wifi0, Wifi1 (Wi-Fi Direct), and Usb0 telemetry.

    Hoare Triple:
        {P}: All arguments are XML strings (possibly empty).
        C:   Project each Adapter node and enrich with protocol, stats, WPS PIN, and SSID.
        {Q}: Returns list of AdapterSummary with hex SSIDs decoded to UTF-8.
    """
    root = _parse_xml(adapters_xml)
    if root is None:
        return []
    eth_proto = _parse_xml(eth_proto_xml)
    eth_stats = _parse_xml(eth_stats_xml)
    w0_stats = _parse_xml(wifi0_stats_xml)
    w0_wps = _parse_xml(wifi0_wps_xml)
    w1_prof = _parse_xml(wifi1_profile_xml)
    return [
        _project_adapter(node, eth_proto, eth_stats, w0_stats, w0_wps, w1_prof)
        for node in _iter(root, "Adapter")
    ]


def parse_net_apps(netapps_xml: str, ioconfig_xml: str, escl_cfg_xml: str) -> NetAppsConfig:
    """Parse network protocols, hostname, and eSCL service enablement."""
    na = _parse_xml(netapps_xml)
    io = _parse_xml(ioconfig_xml)
    escl = _parse_xml(escl_cfg_xml)
    return NetAppsConfig(
        hostname=_text(io, "Hostname"),
        domain_name=_text(io, "DomainName"),
        mdns=_text(na, "MDNSSupport", "enabled") == "enabled",
        service_name=_text(na, "ApplicationServiceName"),
        bon_domain=_text(na, "DomainName"),
        snmp=_text(na, "SNMP", "enabled") == "enabled",
        snmp_access=_text(na, "AccessOption", "readOnly"),
        ws_discovery=_text(na, "WSDiscovery", "enabled") == "enabled",
        ws_print=_text(na, "WSPrint", "enabled") == "enabled",
        ws_scan=_text(na, "WSScan", "enabled") == "enabled",
        dhcpv6=_text(na, "DHCPv6", "enabled") == "enabled",
        llmnr=_text(na, "LLMNR", "enabled") == "enabled",
        https_redirect=_text(na, "HTTPSRedirection") == "enabled",
        port9100=_text(na, "Port9100PrintingSupport", "enabled") == "enabled",
        ipp=_text(na, "IPPSupport", "enabled") == "enabled",
        web_scan=_text(na, "WebScan") == "enabled",
        direct_print=_text(na, "DirectPrint", "enabled") == "enabled",
        escl_enabled=_text(escl, "State", "enabled") == "enabled",
    )


def parse_security_tls(
    sec_dyn_xml: str, sec_cap_xml: str, protocols_json: str, ciphers_json: str
) -> SecurityTlsInfo:
    """Merge LEDM SecurityDyn/Cap and CDM TLS protocol/cipher JSON."""
    dyn = _parse_xml(sec_dyn_xml)
    cap = _parse_xml(sec_cap_xml)
    proto_data = _parse_json(protocols_json)
    cipher_data = _parse_json(ciphers_json)
    return SecurityTlsInfo(
        encryption_strength=_text(dyn, "EncryptionStrength", "high"),
        secure_boot=_text(cap, "SecureBoot", "enabled"),
        whitelisting=_text(cap, "Whitelisting", "enabled"),
        csrf_defense=_text(cap, "CsrfDefenseSupport", "enabled"),
        protocols=list(proto_data.get("protocolVersions", [])),
        ciphers=list(cipher_data.get("cipherNames", [])),
    )


def parse_firmware_control(fw_dyn_xml: str, fw_mode_xml: str) -> FirmwareControlInfo:
    """Parse FirmwareUpdateDyn and FirmwareMode XML."""
    root = _parse_xml(fw_dyn_xml)
    mode_root = _parse_xml(fw_mode_xml)
    fw_mode = (mode_root.text or "normal").strip() if mode_root is not None else "normal"
    if root is None:
        return FirmwareControlInfo(firmware_mode=fw_mode)
    web, job = _split_fw_classes(root)
    return FirmwareControlInfo(
        web_auto_check=_text(web, "AutomaticCheck") == "enabled",
        web_auto_update=_text(web, "AutomaticUpdate") == "enabled",
        web_lock_option=_text(web, "UpdateLockOption") == "enabled",
        web_lock_state=_text(web, "UpdateLockState", "on") == "on",
        job_lock_option=_text(job, "UpdateLockOption", "enabled") == "enabled",
        job_lock_state=_text(job, "UpdateLockState") == "on",
        web_status=_text(web, "Status", "idle"),
        firmware_mode=fw_mode,
    )


def parse_event_logs(xml_text: str) -> list[HardwareLogEntry]:
    """Parse hardware event history from ProductLogsDyn XML."""
    root = _parse_xml(xml_text)
    if root is None:
        return []
    return [
        HardwareLogEntry(
            sequence=_opt_int(_text(node, "SequenceNumber")) or 0,
            code=_text(node, "EventCode", "00.00.00"),
            severity=_text(node, "Severity", "Info"),
            occurrences=_opt_int(_text(node, "EventOccurrences")) or 1,
            impressions=_opt_int(_text(node, "TotalImpressions")),
            timestamp=_text(node, "TimeStamp"),
            firmware=_text(node, "Revision"),
        )
        for node in _iter(root, "Event")
    ]


def parse_local_jobs(xml_text: str) -> list[LocalJobEntry]:
    """Parse unified job history and active jobs from /Jobs/JobList."""
    root = _parse_xml(xml_text)
    if root is None:
        return []
    entries = [_project_job(node) for node in _iter(root, "Job")]
    return list(reversed(entries))


def parse_walkup_destinations(dest_xml: str, caps_xml: str) -> tuple[list[WalkupDestination], list[str]]:
    """Parse registered Walk-Up Scan destinations and supported shortcuts."""
    dest_root = _parse_xml(dest_xml)
    caps_root = _parse_xml(caps_xml)
    shortcuts = _unique_texts(caps_root, "Shortcut") or ["SavePDF", "SaveJPEG", "GeneralScan"]
    if dest_root is None:
        return [], shortcuts
    dests = [
        WalkupDestination(
            uuid=_text(node, "UUID") or _text(node, "ResourceURI").rsplit("/", 1)[-1],
            name=_text(node, "Name", "Computer"),
            hostname=_text(node, "Hostname"),
            shortcut=_text(node, "Shortcut", "SavePDF"),
        )
        for node in _iter(dest_root, "WalkupScanToCompDestination")
    ]
    return dests, shortcuts


def parse_oobe_stages(xml_text: str) -> list[OobeStageItem]:
    """Parse OOBE setup stages from /OOBE/Status."""
    root = _parse_xml(xml_text)
    if root is None:
        return []
    stages = [
        OobeStageItem(
            name=_text(node, "Name"),
            state=_text(node, "State"),
            order=_opt_int(_text(node, "Order")) or 0,
        )
        for node in _iter(root, "OOBEStage")
    ]
    return sorted(stages, key=lambda s: s.order)


def parse_internal_print_types(xml_text: str) -> list[str]:
    """Extract supported internal diagnostic and cleaning job types from InternalPrintCap."""
    return _unique_texts(_parse_xml(xml_text), "JobType")


def parse_calibration_state(xml_text: str) -> str:
    """Extract calibration state text safely from /Calibration/State XML."""
    root = _parse_xml(xml_text)
    if root is None:
        return "Unknown"
    for node in root.iter():
        if node.text and node.text.strip():
            return node.text.strip()
    return "Unknown"


def parse_telemetry_categories(cap_json: str) -> list[str]:
    """Extract CDM eventing categories from eventCapabilities JSON."""
    data = _parse_json(cap_json)
    items = data.get("eventCategoryCharacteristics", [])
    return [str(item["eventCategory"]) for item in items if isinstance(item, dict) and "eventCategory" in item]


def build_internal_print_xml(job_type: str) -> bytes:
    """Build POST payload for /DevMgmt/InternalPrintDyn.xml."""
    return (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<ipdyn:InternalPrintDyn xmlns:ipdyn="http://www.hp.com/schemas/imaging/con/ledm/internalprintdyn/2008/03/21">'
        f"<ipdyn:JobType>{xml_escape(job_type)}</ipdyn:JobType>"
        "</ipdyn:InternalPrintDyn>"
    ).encode("utf-8")


def build_tray_update_xml(req: TrayUpdateRequest) -> bytes:
    """Build PUT payload for /DevMgmt/MediaHandlingDyn.xml."""
    return (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<mhdyn:MediaHandlingDyn xmlns:dd="http://www.hp.com/schemas/imaging/con/dictionaries/1.0/" '
        'xmlns:mhdyn="http://www.hp.com/schemas/imaging/con/ledm/mediahandlingdyn/2007/11/21">'
        "<mhdyn:InputTray>"
        "<dd:InputBin>Tray1</dd:InputBin>"
        f"<dd:TrayLock>{xml_escape(req.tray_lock)}</dd:TrayLock>"
        f"<dd:MediaType>{xml_escape(req.media_type)}</dd:MediaType>"
        f"<dd:MediaSizeName>{xml_escape(req.media_size)}</dd:MediaSizeName>"
        "</mhdyn:InputTray></mhdyn:MediaHandlingDyn>"
    ).encode("utf-8")


def build_print_defaults_xml(cfg: PrintDefaults) -> bytes:
    """Build PUT payload for /DevMgmt/PrintConfigDyn.xml."""
    return (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<prncfgdyn2:PrintConfigDyn xmlns:dd="http://www.hp.com/schemas/imaging/con/dictionaries/1.0/" '
        'xmlns:prncfgdyn2="http://www.hp.com/schemas/imaging/con/ledm/printconfigdyn/2009/05/06">'
        f"<dd:DefaultPrintCopies>{cfg.copies}</dd:DefaultPrintCopies>"
        f"<dd:DefaultCourier>{xml_escape(cfg.courier)}</dd:DefaultCourier>"
        f"<dd:DefaultPDLInterpreterOrientation>{xml_escape(cfg.orientation)}</dd:DefaultPDLInterpreterOrientation>"
        f"<dd:PrintQuality>{xml_escape(cfg.quality)}</dd:PrintQuality>"
        "</prncfgdyn2:PrintConfigDyn>"
    ).encode("utf-8")


def build_copy_defaults_xml(cfg: CopyDefaults) -> bytes:
    """Build PUT payload for /Copy/CopyConfigDyn.xml."""
    return (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<cpcfgdyn:CopyConfigDyn xmlns:cpcfgdyn="http://www.hp.com/schemas/imaging/con/ledm/cpcfgdyn/2008/05/05" '
        'xmlns:copy="http://www.hp.com/schemas/imaging/con/copy/2008/07/07" '
        'xmlns:dd="http://www.hp.com/schemas/imaging/con/dictionaries/1.0/">'
        f"<copy:Copy>{_en(cfg.copy_enabled)}</copy:Copy>"
        f"<copy:ColorCopy>{_en(cfg.color_copy_enabled)}</copy:ColorCopy>"
        f"<copy:DefaultLighterDarker>{cfg.lighter_darker}</copy:DefaultLighterDarker>"
        f"<copy:DefaultNumberOfCopies>{cfg.copies}</copy:DefaultNumberOfCopies>"
        f"<copy:DefaultOptimize>{xml_escape(cfg.optimize)}</copy:DefaultOptimize>"
        f"<copy:DefaultReduceEnlarge>{xml_escape(cfg.reduce_enlarge)}</copy:DefaultReduceEnlarge>"
        f"<copy:DefaultReduceEnlargeCustom>{cfg.reduce_enlarge_custom}</copy:DefaultReduceEnlargeCustom>"
        f"<copy:DefaultCollation>{_en(cfg.collation)}</copy:DefaultCollation>"
        f"<copy:DefaultCopyQuality>{xml_escape(cfg.quality)}</copy:DefaultCopyQuality>"
        f"<copy:DefaultMarginOff>{_en(cfg.margin_off)}</copy:DefaultMarginOff>"
        f"<dd:CopySides>{xml_escape(cfg.sides)}</dd:CopySides>"
        f"<cpcfgdyn:DefaultOutputType>{xml_escape(cfg.output_type)}</cpcfgdyn:DefaultOutputType>"
        f"<cpcfgdyn:DefaultInputSource>{xml_escape(cfg.input_source)}</cpcfgdyn:DefaultInputSource>"
        f"<cpcfgdyn:DefaultDuplexBindingOption>{xml_escape(cfg.duplex_binding)}</cpcfgdyn:DefaultDuplexBindingOption>"
        "</cpcfgdyn:CopyConfigDyn>"
    ).encode("utf-8")


def build_device_policy_xml(policy: DevicePolicy) -> tuple[bytes, bytes]:
    """Build ProductConfigDyn and ConsumableConfigDyn PUT payloads."""
    prod = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<prdcfgdyn2:ProductConfigDyn xmlns:dd="http://www.hp.com/schemas/imaging/con/dictionaries/1.0/" '
        'xmlns:prdcfgdyn2="http://www.hp.com/schemas/imaging/con/ledm/productconfigdyn/2009/03/16">'
        "<prdcfgdyn2:ProductSettings>"
        f"<dd:PowerSave>{xml_escape(policy.power_save)}</dd:PowerSave>"
        f"<dd:PowerSaveTimeout>{xml_escape(policy.power_save_timeout)}</dd:PowerSaveTimeout>"
        f"<dd:AutoOffTime>{xml_escape(policy.auto_off_time)}</dd:AutoOffTime>"
        f"<prdcfgdyn2:DeepSleepEnergyUsageMode>{xml_escape(policy.deep_sleep_mode)}</prdcfgdyn2:DeepSleepEnergyUsageMode>"
        f"<dd:KeyPressVolume>{xml_escape(policy.key_press_volume)}</dd:KeyPressVolume>"
        f"<dd:Duplex>{_en(policy.default_duplex)}</dd:Duplex>"
        f"<dd:DuplexBindingOption>{xml_escape(policy.duplex_binding)}</dd:DuplexBindingOption>"
        f"<dd:ControlPanelAccess>{xml_escape(policy.control_panel_access)}</dd:ControlPanelAccess>"
        f"<dd:ControlPanel><dd:Contrast>{policy.control_panel_contrast}</dd:Contrast></dd:ControlPanel>"
        "</prdcfgdyn2:ProductSettings></prdcfgdyn2:ProductConfigDyn>"
    ).encode("utf-8")
    supply = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<ccdyn:ConsumableConfigDyn xmlns:dd="http://www.hp.com/schemas/imaging/con/dictionaries/1.0/" '
        'xmlns:ccdyn="http://www.hp.com/schemas/imaging/con/ledm/consumableconfigdyn/2007/11/19">'
        "<ccdyn:ProductConsumableInfo>"
        f"<ccdyn:CartridgeChipInfo>{xml_escape(policy.cartridge_chip_info)}</ccdyn:CartridgeChipInfo>"
        f"<dd:StoreUsageData>{xml_escape(policy.store_usage_data)}</dd:StoreUsageData>"
        f"<dd:AntiTheftMode>{xml_escape(policy.anti_theft_mode)}</dd:AntiTheftMode>"
        "</ccdyn:ProductConsumableInfo></ccdyn:ConsumableConfigDyn>"
    ).encode("utf-8")
    return prod, supply


def build_net_apps_xml(cfg: NetAppsConfig) -> tuple[bytes, bytes, bytes]:
    """Build NetAppsDyn, IoConfig, and eSCLConfig PUT payloads."""
    net = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<nadyn:NetAppsDyn xmlns:dd="http://www.hp.com/schemas/imaging/con/dictionaries/1.0/" '
        'xmlns:dd3="http://www.hp.com/schemas/imaging/con/dictionaries/2009/04/06" '
        'xmlns:nadyn="http://www.hp.com/schemas/imaging/con/ledm/netappdyn/2009/06/24">'
        f"<nadyn:DNSSDConfig><dd:MDNSSupport>{_en(cfg.mdns)}</dd:MDNSSupport></nadyn:DNSSDConfig>"
        f"<dd:SNMPConfigWithVersion><dd:SNMP>{_en(cfg.snmp)}</dd:SNMP><dd:AccessOption>{xml_escape(cfg.snmp_access)}</dd:AccessOption></dd:SNMPConfigWithVersion>"
        f"<nadyn:WebServicesConfig><dd:WSDiscovery>{_en(cfg.ws_discovery)}</dd:WSDiscovery>"
        f"<dd:WSPrint>{_en(cfg.ws_print)}</dd:WSPrint><nadyn:WSScan>{_en(cfg.ws_scan)}</nadyn:WSScan></nadyn:WebServicesConfig>"
        f"<dd:DHCPv6>{_en(cfg.dhcpv6)}</dd:DHCPv6><dd:LLMNR>{_en(cfg.llmnr)}</dd:LLMNR>"
        f"<dd:HTTPSRedirection>{_en(cfg.https_redirect)}</dd:HTTPSRedirection>"
        f"<dd:Port9100PrintingSupport>{_en(cfg.port9100)}</dd:Port9100PrintingSupport>"
        f"<dd:IPPSupport>{_en(cfg.ipp)}</dd:IPPSupport>"
        f"<nadyn:WebScan>{_en(cfg.web_scan)}</nadyn:WebScan>"
        f"<nadyn:DirectPrint>{_en(cfg.direct_print)}</nadyn:DirectPrint>"
        "</nadyn:NetAppsDyn>"
    ).encode("utf-8")
    io_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<io:IoConfig xmlns:io="http://www.hp.com/schemas/imaging/con/ledm/iomgmt/2008/11/30" '
        'xmlns:dd3="http://www.hp.com/schemas/imaging/con/dictionaries/2009/04/06">'
        f"<io:IoDeviceConfig><dd3:Hostname>{xml_escape(cfg.hostname.strip())}</dd3:Hostname></io:IoDeviceConfig>"
        "</io:IoConfig>"
    ).encode("utf-8")
    escl_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<scan:eSCLConfig xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03">'
        f"<scan:State>{_en(cfg.escl_enabled)}</scan:State></scan:eSCLConfig>"
    ).encode("utf-8")
    return net, io_xml, escl_xml


def build_firmware_config_xml(cfg: FirmwareControlInfo) -> tuple[bytes, bytes]:
    """Build WebFWUpdate/Config and FWUpdateJob/Config PUT payloads."""
    ns = 'xmlns:fwudyn="http://www.hp.com/schemas/imaging/con/ledm/firmwareupdatedyn/2010/12/12"'
    web = (
        f'<?xml version="1.0" encoding="UTF-8"?><fwudyn:FirmwareUpdateConfig {ns}>'
        f"<fwudyn:AutomaticCheck>{_en(cfg.web_auto_check)}</fwudyn:AutomaticCheck>"
        f"<fwudyn:AutomaticUpdate>{_en(cfg.web_auto_update)}</fwudyn:AutomaticUpdate>"
        f"<fwudyn:UpdateLockOption>{_en(cfg.web_lock_option)}</fwudyn:UpdateLockOption>"
        f"<fwudyn:UpdateLockState>{'on' if cfg.web_lock_state else 'off'}</fwudyn:UpdateLockState>"
        "</fwudyn:FirmwareUpdateConfig>"
    ).encode("utf-8")
    job = (
        f'<?xml version="1.0" encoding="UTF-8"?><fwudyn:FirmwareUpdateConfig {ns}>'
        f"<fwudyn:UpdateLockOption>{_en(cfg.job_lock_option)}</fwudyn:UpdateLockOption>"
        f"<fwudyn:UpdateLockState>{'on' if cfg.job_lock_state else 'off'}</fwudyn:UpdateLockState>"
        "</fwudyn:FirmwareUpdateConfig>"
    ).encode("utf-8")
    return web, job


def build_product_action_xml(tag: str, value: str) -> bytes:
    """Build PUT payload for ResetOnNextBoot or FactoryDefaults."""
    ns = 'xmlns:prdact="http://www.hp.com/schemas/imaging/con/ledm/prdact/2011/03/30"'
    return f'<?xml version="1.0" encoding="UTF-8"?><prdact:{tag} {ns}>{xml_escape(value)}</prdact:{tag}>'.encode("utf-8")


def build_cancel_job_xml() -> bytes:
    """Build PUT payload to cancel a job in /Jobs/JobList/{id}."""
    return (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<j:Job xmlns:j="http://www.hp.com/schemas/imaging/con/ledm/jobs/2009/04/30">'
        "<j:JobState>Canceled</j:JobState></j:Job>"
    ).encode("utf-8")


def build_walkup_destination_xml(req: WalkupCreateRequest) -> bytes:
    """Build POST payload to register a Walk-Up Scan-to-Computer target."""
    return (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<wus:WalkupScanToCompDestination '
        'xmlns:wus="http://www.hp.com/schemas/imaging/con/ledm/walkupscan/2010/09/28" '
        'xmlns:dd="http://www.hp.com/schemas/imaging/con/dictionaries/1.0/" '
        'xmlns:dd3="http://www.hp.com/schemas/imaging/con/dictionaries/2009/04/06">'
        f"<dd:Name>{xml_escape(req.name.strip())}</dd:Name>"
        f"<dd3:Hostname>{xml_escape(req.hostname.strip())}</dd3:Hostname>"
        f"<wus:Shortcut>{xml_escape(req.shortcut.strip())}</wus:Shortcut>"
        "</wus:WalkupScanToCompDestination>"
    ).encode("utf-8")


def _project_adapter(
    node: ET.Element,
    eth_proto: ET.Element | None,
    eth_stats: ET.Element | None,
    w0_stats: ET.Element | None,
    w0_wps: ET.Element | None,
    w1_prof: ET.Element | None,
) -> AdapterSummary:
    name = _text(node, "Name", "Unknown")
    summary = AdapterSummary(
        name=name,
        port_type=_text(node, "DeviceConnectivityPortType"),
        power=_text(node, "Power", "off"),
        admin_disabled=_text(node, "AdminDisabled").lower() == "true",
        connected=_text(node, "IsConnected").lower() == "true",
        mac=_format_mac(_text(node, "MacAddress")),
        ssid=_decode_hex_ssid(_text(node, "SSID")),
    )
    if name == "Eth0":
        _enrich_eth(summary, eth_proto, eth_stats)
    elif name == "Wifi0":
        _enrich_wifi0(summary, w0_stats, w0_wps)
    elif name == "Wifi1" and w1_prof is not None:
        summary.ipv4 = _text(w1_prof, "IPAddress")
        summary.ssid = _decode_hex_ssid(_text(w1_prof, "SSID"))
    return summary


def _enrich_eth(summary: AdapterSummary, proto: ET.Element | None, stats: ET.Element | None) -> None:
    if proto is not None:
        summary.ipv4 = _text(proto, "IPv4Address")
        summary.subnet_mask = _text(proto, "SubnetMask")
        summary.gateway = _text(proto, "DefaultGateway")
        summary.dns = _text(proto, "DNSServerIPAddress")
        summary.ipv6 = _text(proto, "IPv6Address")
    if stats is not None:
        summary.rx_packets = _opt_int(_text(stats, "TotalPacketsReceived"))
        summary.tx_packets = _opt_int(_text(stats, "TotalPacketsTransmitted"))
        summary.rx_errors = _opt_int(_text(stats, "BadPacketsReceived"))


def _enrich_wifi0(summary: AdapterSummary, stats: ET.Element | None, wps: ET.Element | None) -> None:
    if stats is not None:
        summary.rx_packets = _opt_int(_text(stats, "TotalPacketsReceived"))
        summary.tx_packets = _opt_int(_text(stats, "TotalPacketsTransmitted"))
    if wps is not None:
        summary.wps_pin = _text(wps, "WpsPin")


def _split_fw_classes(root: ET.Element) -> tuple[ET.Element | None, ET.Element | None]:
    web, job = None, None
    for node in _iter(root, "FirmwareUpdate"):
        cls = _text(node, "Class")
        if cls == "WebFWUpdate":
            web = node
        elif cls == "FWUpdateJob":
            job = node
    return web, job


def _project_job(node: ET.Element) -> LocalJobEntry:
    url = _text(node, "JobUrl")
    return LocalJobEntry(
        job_id=url.rsplit("/", 1)[-1] if url else "0",
        job_url=url,
        category=_text(node, "JobCategory", "Unknown"),
        state=_text(node, "JobState", "Unknown"),
        source=_text(node, "JobSource"),
        update_stamp=_text(node, "JobStateUpdate"),
    )


def _decode_hex_ssid(raw: str) -> str:
    if not raw:
        return ""
    try:
        return bytes.fromhex(raw).decode("utf-8", errors="ignore")
    except ValueError:
        return raw


def _format_mac(raw: str) -> str:
    clean = raw.strip().upper()
    if len(clean) == 12 and ":" not in clean:
        return ":".join(clean[i : i + 2] for i in range(0, 12, 2))
    return clean


def _en(flag: bool) -> str:
    return "enabled" if flag else "disabled"


def _parse_xml(xml_text: str) -> ET.Element | None:
    if not xml_text or not xml_text.strip():
        return None
    try:
        return ET.fromstring(xml_text)
    except ET.ParseError:
        return None


def _parse_json(raw: str) -> dict:
    try:
        parsed = json.loads(raw) if raw else {}
        return parsed if isinstance(parsed, dict) else {}
    except json.JSONDecodeError:
        return {}


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _iter(root: ET.Element | None, target: str) -> list[ET.Element]:
    return [n for n in root.iter() if _local(n.tag) == target] if root is not None else []


def _first(root: ET.Element | None, target: str) -> ET.Element | None:
    return next((n for n in root.iter() if _local(n.tag) == target), None) if root is not None else None


def _text(node: ET.Element | None, target: str, default: str = "") -> str:
    if node is None:
        return default
    for item in node.iter():
        if _local(item.tag) == target and item.text and item.text.strip():
            return item.text.strip()
    return default


def _unique_texts(root: ET.Element | None, target: str) -> list[str]:
    if root is None:
        return []
    seen: list[str] = []
    for item in root.iter():
        if _local(item.tag) == target and item.text and item.text.strip():
            val = item.text.strip()
            if val not in seen:
                seen.append(val)
    return seen


def _opt_int(raw: str) -> int | None:
    return int(raw) if raw.isdigit() else None


def _opt_int_default(raw: str, default: int) -> int:
    parsed = _opt_int(raw)
    return parsed if parsed is not None else default
