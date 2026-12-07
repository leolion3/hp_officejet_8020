# Using the Web App

Open the web app in any browser on your phone, tablet, or computer. **Print** and **Scan** are pinned at the top so your most common tasks are always one click away.

On widescreen monitors, click **Split View** (or hold ++ctrl++ / ++cmd++ while clicking tabs) to keep up to 3 tabs open side-by-side—for example, **Overview**, **Print**, and **Scan** together.

---

## Printing a Document

![IPP 2.0 Print Dialog](../screenshots/print-dialog.png){ .shot }

1. Open the **Print** tab and drag & drop a **PDF** or image (**JPEG, PNG, WebP, BMP, TIFF**)—or tap the box to pick a file on your phone.
2. **Check the live preview** on the left before printing:
   - Use **`-` / `+`** or **Fit Page / Fit Width** to zoom in and inspect fine print.
   - Switch **Color Mode** to **Monochrome** to preview how it will look in black and white.
   - Type a **PDF Page Range** (like `1-3,5`) to print only certain pages—excluded pages dim automatically in the preview so you can verify your selection.
3. Choose paper size, double-sided printing, quality, copies, and click **Print Now**.

---

## Scanning Made Easy

![eSCL Scan Studio](../screenshots/scan-studio.png){ .shot }

Scan Studio remembers your last-used settings automatically—including whether you prefer the top feeder or flatbed glass, single-sided or double-sided, resolution, color mode, and auto-scan toggles—so you don't have to reconfigure anything each time.

### Walk-Up Auto-Scan (Document Feeder)

Want to scan without clicking around on your computer?

1. Leave the **Scan** tab open with **ADF Feeder** selected and **Auto-Scan on Insert** turned **ON** (enabled by default).
2. Walk up to the printer and place your stack of pages into the top document feeder.
3. The app detects the paper, shows a quick **2-second countdown** (with **Scan Now** and **Pause** buttons), and starts scanning automatically using your remembered settings.

### Double-Sided Scanning (Document Feeder)

Even though the OfficeJet Pro 8020's top feeder only scans one side at a time, **Double-Sided (Manual Duplex)** makes scanning two-sided stacks effortless:

1. Select **ADF Feeder** and turn **Double-Sided (Manual Duplex)** **ON**.
2. **Front pages (Pass 1):** Place your stack face-up in the top feeder (with Auto-Scan on, it starts automatically; otherwise click **Scan Front Sides**). All front pages (`1, 3, 5, …`) are scanned and held safely until the feeder is empty.
3. **Back pages (Pass 2):** Take the finished pile out of the output slot and place it straight back into the top feeder.
   - With **Auto-Scan on Insert** on, Pass 2 starts automatically after 2 seconds (or click **Scan Back Sides & Review PDF**).
   - **Back-Side Feed Order:** Defaults to **Reverse (`…, 6, 4, 2`)**, which matches how pages naturally come out of the OfficeJet Pro's feeder tray. If you manually re-stacked the pages with page 2 on top, switch to **Forward (`2, 4, 6, …`)**—your choice is remembered for next time.
   - **Upside-down backs?** Toggle **Rotate Backs 180°** on if you flipped the pages top-to-bottom instead of side-to-side.
4. **Combined in order:** Front and back pages are automatically interleaved (`1, 2, 3, 4, 5, 6, …`) into a single PDF and opened for review before downloading.

!!! tip "What if the page counts don't match?"
    If Pass 2 scans a different number of pages than Pass 1 (for example, a missed sheet or a blank final back page), your Pass 1 pages are **not lost**. You can fix the stack and click **Re-scan Back Sides**, click **Combine Anyway** if the last page really was single-sided, or click **Download Front Pages Only**.

### Multi-Page Flatbed Scanning (Books, Thick Paper & IDs)

When you have pages that can't go through the top feeder:

1. Select **Flatbed** and turn **Multi-Page Flatbed** **ON**.
2. Place your first page on the glass, close the lid, and click **Scan Page 1**.
3. For every page after that, lift the lid, swap the page, and close the lid:
   - With **Auto-Scan on Lid Close** on (default), closing the lid automatically starts a 2-second countdown to scan Page 2, Page 3, and so on.
   - You can also tap **Scan Page N+1** manually anytime, tap **Undo Last** if a page came out crooked, or tap **Discard** to start over.
4. When you've scanned every page, click **Done · Review** to combine them all into a single PDF.

### Review, Reorder & Fix Pages Before Downloading

After any PDF scan finishes, a split-screen **Review & Organize** view opens automatically before anything is downloaded:

- **Inspect every page** clearly with **Fit Page**, **Fit Width**, and **`-` / `+`** zoom controls.
- **Reorder pages** by dragging thumbnails on a computer or tapping the left/right arrows on a phone.
- **Rotate individual pages** (`90°` left/right) if a sheet went in sideways or upside down.
- **Delete unwanted pages** (such as a blank back page) with the trash icon, **Reverse All** if a whole stack was flipped, or **Reset** to undo your edits.
- Enter your preferred filename and click **Download PDF**.

!!! note "Want separate files instead of one PDF?"
    In single-sided **ADF Feeder** mode, toggle **Single Combined File** off to switch to **Separate File per Sheet**—each sheet downloads individually as soon as it finishes scanning.

---

## Tracking Ink (Works with HP & Generic / Refilled Ink)

If you use **refilled or third-party / generic OEM cartridges**, HP printers often hide the ink level (showing `N/A` or stuck at `0%`). This app includes built-in **Virtual Ink Tracking** that tracks your actual ink usage accurately regardless of cartridge brand.

### How to Set It Up for Generic or Refilled Cartridges

1. Install your new or freshly refilled cartridge into the printer.
2. Open the **Overview** tab and find that color under **Ink Tanks & Printhead**.
3. Click the small **calibrate (`↻`)** icon next to its percentage.
4. Fill in two quick fields:
   - **Current %:** Tap **100% Full** for a brand-new or freshly refilled cartridge (or enter your best estimate if partially used).
   - **Tank (mL):** Enter the cartridge's ink volume in milliliters (for reference, standard HP 912 ≈ `10 mL`, 912XL Black ≈ `21 mL`, 912XL Color ≈ `10 mL`, or check the mL listed on your generic cartridge box).
5. Click **Save Baseline**.

!!! tip "Dismiss persistent non-HP ink alerts"
    Using refilled or generic cartridges often leaves permanent nag alerts or state badges in **Active Alerts & State** on the **Overview** tab. Click the **`×`** button on any alert or state badge to dismiss it—dismissals are persisted in `$DATA_DIR/dismissed_alerts.json` so they won't reappear after an app restart, and you can view or restore them anytime via the **dismissed** toggle in that card.

That cartridge now shows an **`EST ~XX%`** gauge and remaining mL that counts down automatically as you print and clean the printhead—even when the printer's own chip reports nothing. Next time you swap that cartridge, just tap **`↻` → 100% Full → Save Baseline**. Tap **Use Chip** anytime to go back to the printer's built-in reading.

---

## Quiet Mode, Maintenance & Printer Settings

![System and Extended Ink](../screenshots/system-ink.png){ .shot }

- **Quiet Mode:** Flip **Quiet Mode** on or off in one click from the live status bar, or set an automatic nighttime schedule under **System & Ink**.
- **Maintenance & Paper Tray:** Run printhead cleaning (Levels 1–3), smear cleaning, alignment, or status test pages, and configure your loaded paper size/type and default copy/print preferences under **Maintenance**.
- **Network & Firmware Locks:** View Wi-Fi/Ethernet status, toggle printer services, manage automatic firmware update locks, and optionally enable **Admin Settings Lock** (off by default—locks System, Maintenance, Network, Jobs & Logs, and Raw XML behind your `.env` admin password while leaving Overview, Print, Scan, and Connect OS open for everyone).
- **Jobs & Logs:** Cancel stuck jobs, manage touchscreen Scan-to-Computer destinations, and browse printer history under **Jobs & Logs**.

![Maintenance and Trays](../screenshots/maintenance.png){ .shot }

---

## Print from & Scan to DocForge

Looking for an equally private, self-hosted place to **create, organize, and archive** the documents you print and scan? This web app includes an optional two-way bridge to **[DocForge](https://isratech.software/products)** ([try the DocForge Live Demo](https://docforge.isratech.software))—an independent, self-hosted document automation and PDF workspace by **IsraTech** for official DIN A4 letters, commercial invoices, contracts, postal envelopes, custom templates, and bookkeeping workbooks.

### What You Can Do Once Connected

1. **Print directly from DocForge:** Open the **Print** tab and click **Print from DocForge**. Search or filter your DocForge documents by project, click **Load PDF** to render the document straight into the live PDF.js print preview, adjust duplex/monochrome/page range, and print—no exporting or re-uploading files.
2. **Scan directly into DocForge:** After finishing any single-sided, double-sided ADF, or multi-page flatbed scan, inspect and reorder pages in **Review & Organize**, then click **Save to DocForge**. Choose a DocForge **Project**, **Folder**, **Category**, and **Tags**, and file the final PDF straight into your workspace.

### Connecting Your DocForge Instance

- **In the Web App:** Open **Network & FW → DocForge Studio Integration**, enter your local DocForge URL (for example `http://192.168.1.50:3000`) plus an optional API key or password, and click **Save & Test DocForge**.
- **Or via `.env`:** Set `DOCFORGE_URL` (and optionally `DOCFORGE_API_KEY` or `DOCFORGE_PASSWORD`) as listed in [Configuration](../getting-started/configuration.md).

!!! tip "Try DocForge or Learn More"
    Explore features and deployment options on the **[IsraTech Products Page](https://isratech.software/products)** or test-drive the interactive workspace right now at **[docforge.isratech.software](https://docforge.isratech.software)**.

!!! note "Independent Software Integration"
    DocForge is an independent self-hosted product by IsraTech that exchanges standard PDFs with this local IPP/eSCL print & scan gateway over your own network. Neither DocForge nor this utility is affiliated with or endorsed by HP Inc.

---

*Want to know how everything works under the hood or automate tasks with scripts? Check out the [Architecture & Protocols](../reference/architecture.md) and [API Reference](../reference/api.md).*
