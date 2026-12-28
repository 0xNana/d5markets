import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Providers } from "@/components/Providers";
import { AppShell } from "@/components/AppShell";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"),
  title: "d5markets | Curve Markets and Binary CLOB on Stellar",
  description:
    "Trade the whole curve on BTC, ETH, SOL, and XLM, or the 5- and 15-minute binary CLOB. OracleGuard settlement, D5Vault USDC, passkeys, and x402 on Stellar Testnet.",
  manifest: "/site.webmanifest",
  icons: {
    icon: [
      { url: "/favicon-16x16.png", sizes: "16x16", type: "image/png" },
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    shortcut: "/favicon.ico",
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    title: "d5markets | Curve Markets and Binary CLOB on Stellar",
    description:
      "Trade the whole curve, or the 5- and 15-minute binary CLOB. OracleGuard, D5Vault USDC, passkeys, and x402 on Stellar Testnet.",
    type: "website",
    siteName: "d5markets",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "d5markets — Curve Markets and binary CLOB on Stellar",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "d5markets | Curve Markets and Binary CLOB on Stellar",
    description:
      "Trade the whole curve, or the 5- and 15-minute binary CLOB. OracleGuard, D5Vault USDC, passkeys, and x402 on Stellar Testnet.",
    images: ["/og-image.png"],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className="h-full antialiased"
      suppressHydrationWarning
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem("d5_theme");if(t==="light"||(!t&&window.matchMedia("(prefers-color-scheme: light)").matches)){document.documentElement.classList.add("light");}}catch(e){}})();`,
          }}
        />
      </head>
      <body className="min-h-full flex flex-col bg-[var(--ph-bg)] text-[var(--ph-text)] transition-colors duration-200">
        <Providers>
          <AppShell>{children}</AppShell>
        </Providers>
      </body>
    </html>
  );
}
