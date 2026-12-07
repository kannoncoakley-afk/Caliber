import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/Logo";

// The branded link preview is for Caliber's own pages only. Store booking and tracking
// pages keep a plain preview, since customers get those links from their store.
export const metadata: Metadata = {
  openGraph: {
    siteName: "Caliber",
    type: "website",
    title: "Caliber",
    description: "Transfers, pickups and customer texts for licensed firearm dealers.",
    images: [{ url: "/brand/caliber-og-1200x630.png", width: 1200, height: 630, alt: "Caliber: software for licensed firearm dealers" }],
  },
  twitter: { card: "summary_large_image" },
};

export default function Home() {
  return (
    <>
      <header className="top"><Logo /><Link href="/login">Staff sign in</Link></header>
      <main className="narrow">
        <h1>Transfers, handled.</h1>
        <p>Caliber gives your shop an online booking page for transfers, arrival check-in, pickup scheduling and customer notices in one dashboard.</p>
        <p><Link className="btn" href="/login">Sign in</Link> <Link className="btn alt" href="/setup">Set up your store</Link></p>
      </main>
    </>
  );
}
