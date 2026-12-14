import type { NextConfig } from "next";
import { securityHeaders } from "./src/lib/security-headers";
import { MAX_REQUEST_BODY } from "./src/lib/request-limits";

const isDev = process.env.NODE_ENV === "development";

const nextConfig: NextConfig = {

  poweredByHeader: false,

  productionBrowserSourceMaps: false,
  experimental: {
    serverActions: {

      bodySizeLimit: MAX_REQUEST_BODY.label,
    },

    proxyClientMaxBodySize: "10mb", 
  },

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
  output: 'standalone',
};
export default nextConfig;


