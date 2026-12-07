import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "HP OfficeJet Pro · Local Control",
  description: "Full-function local print dialog, eSCL scan studio, and IPP/eSCL network proxy",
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
