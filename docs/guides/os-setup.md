# OS Network Setup (IPP & eSCL Proxy)

![OS Connection Setup](../screenshots/connect-os.png){ .shot }

The container acts as a transparent **IPP 2.0** and **eSCL** proxy, rewriting binary `printer-uri` headers on the fly so your devices can print and scan through this host across subnets without HP software.

Replace `<HOST>` with your Docker host's LAN IP or hostname (and replace `631` if you customized `IPP_PORT`).

| Protocol | Endpoint URL |
| :--- | :--- |
| **IPP Print (Recommended)** | `ipp://<HOST>:631/ipp/print` |
| **IPPS Print (TLS 443)** | `ipps://<HOST>/ipp/print` |
| **eSCL Network Scanner** | `http://<HOST>:631/eSCL/` |

---

=== "macOS"

    **CLI (fastest):**

    ```bash
    lpadmin -p HP_OfficeJet_Local -E -v "ipp://<HOST>:631/ipp/print" -m everywhere
    ```

    **GUI:** Open **System Settings → Printers & Scanners → Add Printer → IP tab**:

    - **Address:** `<HOST>:631`
    - **Protocol:** `Internet Printing Protocol - IPP`
    - **Queue:** `ipp/print`
    - **Use:** `AirPrint`

=== "Windows 10 / 11"

    1. Open **Settings → Bluetooth & devices → Printers & scanners → Add device → Add manually**.
    2. Choose **Select a shared printer by name** and enter:

       ```text
       http://<HOST>:631/ipp/print
       ```

    3. Click **Next** to install using the native **Microsoft IPP Class Driver**.

=== "Linux (CUPS + SANE)"

    **Print (CUPS IPP Everywhere):**

    ```bash
    lpadmin -p HP_OfficeJet_Local -E -v "ipp://<HOST>:631/ipp/print" -m everywhere
    ```

    **Scan (`sane-airscan`):** Add to `/etc/sane.d/airscan.conf` under `[devices]`:

    ```ini
    "HP OfficeJet Pro 8020" = http://<HOST>:631/eSCL/, eSCL
    ```

=== "Android"

    1. Open **Settings → Connected devices → Connection preferences → Printing → Default Print Service**.
    2. Tap **Menu (⋮) → Add printer → Add printer by IP address**.
    3. Enter `<HOST>:631/ipp/print` (Mopria Print Service is also supported).

=== "iOS / iPadOS"

    - Print and scan directly from Safari at `https://<HOST>` using the responsive **Print** and **Scan** tabs.
    - For native AirPrint discovery across subnets, advertise `_ipp._tcp` on your LAN via Avahi pointing to `<HOST>:631` with `rp=ipp/print`.
