# Architecture & Protocols

## System Flow

```mermaid
flowchart LR
    Client["Browser / macOS / Windows / Linux / Mobile"]
    Nginx["hp-webui-nginx\n(Ports 80 / 443 TLS / 631 IPP)"]
    API["hp-webui-api\n(Async FastAPI + Semaphore Pool)"]
    Printer["HP OfficeJet Pro 8020\n(LAN / Isolated VLAN)"]

    Client -- "HTTPS :443 (UI + SSE)" --> Nginx
    Client -- "IPP :631 & eSCL" --> Nginx
    Nginx -- "/srv/http (Static Next.js)" --> Client
    Nginx -- "/api/*, /ipp/*, /eSCL/*" --> API
    API -- "LEDM XML + CDM JSON (:443)" --> Printer
    API -- "eSCL ScanJobs (:443)" --> Printer
    API -- "IPP 2.0 Print-Job (:631)" --> Printer
```

## Printer Protocols Integrated

| Subsystem | Printer Endpoints | Capability |
| :--- | :--- | :--- |
| **Telemetry & Config** | `/DevMgmt/ProductConfigDyn.xml`, `ProductStatusDyn.xml`, `ConsumableConfigDyn.xml`, `ProductUsageDyn.xml` | Hardware/software specs, Quiet Mode, power/panel policy, ink drops & chip metadata |
| **Maintenance & Actions** | `/DevMgmt/InternalPrintDyn.xml`, `/Calibration/Session`, `/ProductActions/*` | Cleaning L1–L3, smear clean, alignment, reports, reboot, resets |
| **Trays & Defaults** | `/DevMgmt/MediaHandlingDyn.xml`, `PrintConfigDyn.xml`, `/Copy/CopyConfigDyn.xml` | Tray1 media size/type/lock, persistent print & copy defaults |
| **Network, TLS & FW** | `/IoMgmt/*`, `/DevMgmt/NetAppsDyn.xml`, `/cdm/tlsConfig/v1/*`, `/FirmwareUpdate/*` | Adapters, RX/TX stats, hostname, protocol toggles, TLS ciphers, update locks |
| **Jobs, Logs & CDM** | `/Jobs/JobList`, `/DevMgmt/ProductLogsDyn.xml`, `/WalkupScanToComp/*`, `/cdm/telemetry/v1/eventing/events/*` | Unified job cancel, event logs, walk-up scan targets, JSON event history |
| **Print & Scan** | `:631/ipp/print`, `/eSCL/ScannerCapabilities`, `/eSCL/ScannerStatus`, `/eSCL/ScanJobs` | Direct IPP 2.0 printing, OS network proxy, Platen & multi-page ADF scanning |
