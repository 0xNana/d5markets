import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/Providers";
import { AppShell } from "@/components/AppShell";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"),
  title: "d5markets | Fast 5-Min Prediction Markets on Stellar",
  description:
    "Trade 5-, 15-, and 60-minute Up/Down interval markets, Boost spreads, and x402 AI agent rails on Stellar Soroban.",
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
    title: "d5markets | Fast 5-Min Prediction Markets on Stellar",
    description:
      "Trade $1.00 USDC Up/Down interval markets, 100x Boost spreads, and @x402/stellar AI agent rails on Stellar Soroban.",
    type: "website",
    siteName: "d5markets",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "d5markets — 5-Minute Directional Markets on Stellar Soroban",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "d5markets | Fast 5-Min Prediction Markets on Stellar",
    description:
      "Trade $1.00 USDC Up/Down interval markets, 100x Boost spreads, and @x402/stellar AI agent rails on Stellar Soroban.",
    images: ["/og-image.png"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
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
