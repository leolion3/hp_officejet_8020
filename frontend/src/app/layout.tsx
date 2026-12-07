import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "HP OfficeJet Pro · Local Control",
    template: "%s · HP OfficeJet Pro",
  },
  description:
    "Self-hosted local web cockpit for HP OfficeJet Pro printers with live PDF.js print/scan previews, manual duplex ADF, multi-page flatbed scanning, universal ink tracking, and IPP/eSCL proxy.",
  applicationName: "HP OfficeJet Pro Local Control",
  authors: [{ name: "IsraTech", url: "https://isratech.software" }],
  creator: "IsraTech",
  keywords: [
    "HP OfficeJet Pro",
    "local printer web UI",
    "IPP proxy",
    "eSCL scanner",
    "manual duplex scan",
    "self-hosted",
  ],
  robots: {
    index: false,
    follow: false,
  },
  appleWebApp: {
    capable: true,
    title: "HP Printer",
    statusBarStyle: "black-translucent",
  },
  openGraph: {
    title: "HP OfficeJet Pro · Local Control",
    description:
      "Fast, private local web control panel and IPP/eSCL proxy for HP OfficeJet Pro printers.",
    type: "website",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#07090f",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark h-full overflow-hidden">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&family=Space+Grotesk:wght@500;600;700&display=swap"
          rel="stylesheet"
        />
        <link
          rel="stylesheet"
          href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.7.2/css/all.min.css"
          crossOrigin="anonymous"
          referrerPolicy="no-referrer"
        />
      </head>
      <body className="h-full overflow-hidden bg-[#07090f] text-slate-100 font-sans antialiased selection:bg-sky-500/30">
        {children}
      </body>
    </html>
  );
}
