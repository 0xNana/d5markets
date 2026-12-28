import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "./globals.css";
import { Providers } from "@/components/Providers";
import { AppShell } from "@/components/AppShell";
import { HostProvider } from "@/components/HostProvider";
import { resolveSiteUrl } from "@/lib/host-routing";

const SITE_TITLE = "d5markets | Gaussian and directional prediction markets on Stellar";
const SITE_DESCRIPTION =
  "The first Gaussian and directional prediction market on Stellar. Call Up or Down on 5-minute windows, or drag a live bell curve over where price lands—settled in USDC on Soroban with one-tap passkey auth.";
const SOCIAL_DESCRIPTION =
  "Call Up or Down on 5-minute windows, or drag a live Gaussian curve. Settled in USDC on Soroban with passkey auth.";

async function requestHost(): Promise<string> {
  const headerStore = await headers();
  return headerStore.get("x-forwarded-host") ?? headerStore.get("host") ?? "localhost";
}

export async function generateMetadata(): Promise<Metadata> {
  const siteUrl = resolveSiteUrl(await requestHost());
  return {
    metadataBase: new URL(siteUrl),
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    manifest: "/site.webmanifest",
    alternates: {
      canonical: "/",
    },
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
      title: SITE_TITLE,
      description: SOCIAL_DESCRIPTION,
      type: "website",
      siteName: "d5markets",
      url: siteUrl,
      images: [
        {
          url: "/og-image.png",
          width: 1200,
          height: 630,
          alt: "d5markets — short-horizon crypto markets on Stellar",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: SITE_TITLE,
      description: SOCIAL_DESCRIPTION,
      images: ["/og-image.png"],
    },
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const host = await requestHost();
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
        <HostProvider host={host}>
          <Providers>
            <AppShell>{children}</AppShell>
          </Providers>
        </HostProvider>
      </body>
    </html>
  );
}
