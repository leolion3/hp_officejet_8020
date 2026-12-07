# Connecting Your Devices

![OS Connection Setup](../screenshots/connect-os.png){ .shot }

Besides using the web app, you can add this server directly as a **native printer and scanner** on your Mac, Windows PC, Linux machine, Android phone, or iPhone—no HP Smart app or HP drivers needed. This also lets devices on different Wi-Fi networks or VLANs reach a printer that is isolated from the internet.

You can copy ready-to-use links for your exact server address anytime from the **Connect OS** tab inside the web app.

Replace `<HOST>` below with your server's local IP address or hostname (and replace `631` if you chose a different `IPP_PORT`, such as `6310` on Home Assistant).

| Use | Address |
| :--- | :--- |
| **Printing (Recommended)** | `ipp://<HOST>:631/ipp/print` |
| **Printing (Encrypted HTTPS)** | `ipps://<HOST>/ipp/print` |
| **Scanning** | `http://<HOST>:631/eSCL/` |

---

=== "macOS"

    **Recommended (One command in Terminal — driverless IPP Everywhere):**

    ```bash
    sudo lpadmin -p HP_OfficeJet_Local -E -D "HP OfficeJet Pro" -v "ipp://<HOST>:631/ipp/print" -m everywhere
    ```

    *(Replace `631` with `6310` if you deployed on Home Assistant with `IPP_PORT=6310`.)*

    **Or via System Settings:**

    1. Open **System Settings → Printers & Scanners → Add Printer, Scanner, or Fax…**
    2. Switch to the **IP** tab (globe icon) and enter:
       - **Address:** `<HOST>:631` *(or `<HOST>:6310` on Home Assistant)*
       - **Protocol:** `AirPrint` *(or `Internet Printing Protocol - IPP`)*
       - **Queue:** `ipp/print`
       - **Use:** `AirPrint` *(do not select a legacy HP driver)*
    3. Click **Add**.

    !!! tip "Verify before adding"
        Open the **Connect OS** tab in the web app and click **Test IPP & eSCL Proxy** to confirm your server's exact port and verify that macOS AirPrint (`image/urf`) and IPP Everywhere (`application/pdf` / `image/pwg-raster`) are advertised cleanly through the proxy.

=== "Windows 10 / 11"

    1. Open **Settings → Bluetooth & devices → Printers & scanners → Add device → Add manually**.
    2. Choose **Select a shared printer by name** and paste:

       ```text
       http://<HOST>:631/ipp/print
       ```

    3. Click **Next** to finish using Windows' built-in IPP driver (no extra downloads needed).

=== "Linux (CUPS + SANE)"

    **Add Printer (CUPS):**

    ```bash
    lpadmin -p HP_OfficeJet_Local -E -v "ipp://<HOST>:631/ipp/print" -m everywhere
    ```

    **Add Scanner (`sane-airscan`):** Add this line under `[devices]` in `/etc/sane.d/airscan.conf`:

    ```ini
    "HP OfficeJet Pro 8020" = http://<HOST>:631/eSCL/, eSCL
    ```

=== "Android"

    1. Open **Settings → Connected devices → Connection preferences → Printing → Default Print Service**.
    2. Tap **Menu (⋮) → Add printer → Add printer by IP address**.
    3. Enter `<HOST>:631/ipp/print` (works with Mopria Print Service too).

=== "iPhone / iPad (iOS)"

    - Open `https://<HOST>` in Safari to print and scan directly from the mobile-friendly **Print** and **Scan** tabs.
    - For automatic native AirPrint discovery across subnets, advertise `_ipp._tcp` on your LAN via Avahi pointing to `<HOST>:631` with `rp=ipp/print`.
