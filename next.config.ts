import type { NextConfig } from "next";
import { securityHeaders } from "./src/lib/security-headers";
import { MAX_REQUEST_BODY } from "./src/lib/request-limits";

const isDev = process.env.NODE_ENV === "development";

const nextConfig: NextConfig = {
  // Every page is rendered per request (no Partial Prerendering /
  // cacheComponents): each response carries a fresh CSP nonce, which a
  // prebuilt static shell could not. All pages here are per-user anyway.

  // Don't advertise the framework ("X-Powered-By: Next.js").
  poweredByHeader: false,
  // Never publish source maps of the browser code in production.
  productionBrowserSourceMaps: false,
  experimental: {
    serverActions: {
      // Hard cap on every Server Action request, counted on the bytes actually
      // received (so it holds even without a Content-Length header). Receipt
      // photos are capped lower (4 MB, validate-image.ts) to leave room for
      // the multipart overhead.
      bodySizeLimit: MAX_REQUEST_BODY.label,
    },
    // The proxy never buffers more than this of a request body in memory.
    proxyClientMaxBodySize: MAX_REQUEST_BODY.label,
  },
  // Fixed security headers for every response. The Content-Security-Policy
  // has a per-request nonce, so src/proxy.ts sets it.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders({ isDev, supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL }),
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
