import type { MetadataRoute } from "next";

// Lets staff install Caliber on a computer, phone or tablet (see src/components/InstallApp.tsx).
export default function manifest(): MetadataRoute.Manifest {
  return {
    // The app's identity once installed. Changing id makes browsers treat it as a different app.
    id: "/dashboard",
    scope: "/",
    name: "Caliber",
    short_name: "Caliber",
    description: "Transfer desk software for licensed firearms dealers.",
    start_url: "/dashboard",
    display: "standalone",
    background_color: "#fbfaf8",
    theme_color: "#1b1d21",
    icons: [
      { src: "/brand/caliber-icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/brand/caliber-icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/brand/caliber-icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // Right-click the taskbar or Dock icon (long-press on Android). They open the first store; switch stores in the header.
    shortcuts: [
      { name: "New transfer", url: "/dashboard/new" },
      { name: "New ticket", url: "/dashboard/tickets/new" },
      { name: "Inventory", url: "/dashboard/inventory" },
    ],
  };
}
