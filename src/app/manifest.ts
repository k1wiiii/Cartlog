import type { MetadataRoute } from "next";

// The web app manifest, served at /manifest.webmanifest. It lets phones
// install Cartlog to the home screen and open it full-screen (no browser bar).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Cartlog",
    short_name: "Cartlog",
    description: "Track what groceries you have, what to buy, and what you spend.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#047857", // Tailwind emerald-700, the app's primary green
    icons: [
      { src: "/icon-192x192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512x512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
