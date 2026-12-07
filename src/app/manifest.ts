import type { MetadataRoute } from "next";

// Lets staff add Caliber to a phone or computer home screen.
export default function manifest(): MetadataRoute.Manifest {
  return {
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
  };
}
