# Web Interface Guide

The navigation bar puts **Print** and **Scan** front and center, backed by **Split View** (up to 3 tabs side-by-side on widescreen monitors via the top bar button or ++ctrl+click++ / ++cmd+click++).

## Print Dialog (IPP 2.0)

![IPP 2.0 Print Dialog](../screenshots/print-dialog.png){ .shot }

- Drag and drop `PDF`, `JPEG`, `PNG`, `WebP`, `BMP`, or `TIFF`.
- Configure paper size, media type, duplex binding (`one-sided`, `long-edge`, `short-edge`), print quality, color/mono, orientation, copies, scaling, and optional PDF page ranges (`1-3,5`).
- Non-native image formats are transcoded to RGB JPEG automatically on the backend before constructing the binary IPP 2.0 `media-col` frame.

## Scan Studio (eSCL)

![eSCL Scan Studio](../screenshots/scan-studio.png){ .shot }

- Switches cleanly between **Flatbed Glass** (`75–1200 PPI`) and **ADF Feeder** (`75–300 PPI`, up to 35 sheets).
- Includes region presets (`A4`, `Letter`, `A5`, `10×15 Photo`, `Max`), Brightness (`0–2000`), Contrast (`0–2000`), B&W Threshold (`0–255`), **Edge Detection & Auto-Crop**, and multi-page ADF PDF/ZIP compilation.

## System, Quiet Mode & Extended Cartridge Telemetry

![System and Extended Ink](../screenshots/system-ink.png){ .shot }

- Toggle **Quiet Print Mode** and configure its scheduled UTC window directly on the printer (or flip it instantly from the live status bar).
- Inspect full firmware/LEDM/RAM/ROM specs plus per-slot cartridge telemetry: serial numbers, drop counts (print vs. service), prime L0–L2 counters, status bits, and raw chip hex.

## Maintenance, Trays & Defaults

![Maintenance and Trays](../screenshots/maintenance.png){ .shot }

- Trigger Printhead Cleaning (Level 1 / 2 / 3), Smear Cleaning, Printhead Alignment, and built-in diagnostic reports.
- Configure `Tray1` loaded media size/type/lock, persistent Print & Copy defaults, sleep/auto-off/panel settings, and guarded reboot/reset actions.

## Raw LEDM / eSCL / CDM Inspector

![Raw XML Inspector](../screenshots/raw-xml.png){ .shot }

- Displays auto-fetched XML snapshots immediately and fetches any arbitrary endpoint (`/DevMgmt/DiscoveryTree.xml`, `/cdm/servicesDiscovery`, etc.) live on click.
