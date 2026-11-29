---
hide:
  - toc
---

<div class="hero-glass" markdown>

# HP OfficeJet Pro 8020 Control

A self-hosted, cloud-free replacement for HP's Embedded Web Server and HP Smart—combining a reactive local web cockpit with a transparent **IPP 2.0 & eSCL network proxy** for macOS, Windows, Linux, Android, and iOS.

<div class="hero-actions" markdown="span">
[Get Started](getting-started/installation.md){ .md-button .md-button--primary }
[OS Network Setup](guides/os-setup.md){ .md-button }
[GitHub Repo](https://github.com/leolion3/hp_officejet_8020){ .md-button }
</div>

</div>

![Overview Dashboard](screenshots/overview.png){ .shot }

---

## Core Capabilities

<div class="grid cards" markdown>

-   :material-printer-check:{ .lg .middle } **Full IPP 2.0 Print Dialog**

    ---

    Paper size, paper type, duplex binding, quality, scaling, PDF page-range slicing, and automatic PNG/WebP/BMP → JPEG transcoding to eliminate `IPP 0x040a` rejections.

-   :material-scanner:{ .lg .middle } **Platen & Multi-Page ADF Scan Studio**

    ---

    Hardware-aware Flatbed (up to `1200 PPI`) and 35-sheet ADF (up to `300 PPI`) scanning with brightness/contrast/threshold sliders, region presets, and edge-detection auto-crop.

-   :material-lan-connect:{ .lg .middle } **OS-Native IPP & eSCL Proxy**

    ---

    Add the Docker server directly on macOS, Windows, Linux, Android, and iOS in place of the printer—ideal for cross-subnet setups and WAN-isolated printers.

-   :material-pulse:{ .lg .middle } **Synchronous Live Status (SSE)**

    ---

    Streams real-time IPP print queue state, eSCL scanner activity, ADF paper sensor status, and a one-click **Quiet Print Mode** toggle over Server-Sent Events.

-   :material-wrench-cog:{ .lg .middle } **Full LEDM & CDM Control Plane**

    ---

    Printhead cleaning L1–L3, alignment, tray settings, persistent print/copy defaults, network protocols, firmware update locks, walk-up scan targets, and hardware logs.

-   :material-shield-lock:{ .lg .middle } **Zero-Touch HTTPS & Multi-Arch**

    ---

    Automatic SAN-enabled self-signed TLS certificates persisted in a Docker volume, with multi-arch `linux/amd64` and `linux/arm64` images published to GHCR.

</div>
