import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    serverActions: {
      // Receipt photos: the app enforces a strict 5 MB limit on the file
      // itself (src/features/receipts/validate-image.ts); this leaves room
      // for the multipart upload overhead.
      bodySizeLimit: "6mb",
    },
  },
  // Basic browser protections on every page: no framing (clickjacking), no
  // MIME sniffing, and no full URLs (e.g. invite links) leaked to other sites.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
