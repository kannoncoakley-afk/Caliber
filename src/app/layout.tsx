import type { Metadata, Viewport } from "next";
import { env } from "@/lib/env";
import { SiteFooter } from "@/components/SiteFooter";
import "./globals.css";

// Absolute base for link-preview images. Without NEXT_PUBLIC_SITE_URL, Vercel's own URL is used.
function siteBase(): URL | undefined {
  try { return process.env.NEXT_PUBLIC_SITE_URL ? new URL(env.siteUrl()) : undefined; } catch { return undefined; }
}

export const metadata: Metadata = {
  metadataBase: siteBase(),
  applicationName: "Caliber",
  title: { default: "Caliber", template: "%s · Caliber" },
  description: "Transfer desk software for licensed firearms dealers.",
};

export const viewport: Viewport = { themeColor: "#1b1d21" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}<SiteFooter /></body>
    </html>
  );
}
