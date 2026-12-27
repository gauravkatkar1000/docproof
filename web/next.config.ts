import type { NextConfig } from "next";

// Where FastAPI runs. Set API_URL when deploying.
const apiUrl = process.env.API_URL ?? "http://localhost:8000";

const nextConfig: NextConfig = {
  // The browser calls /api/... and Next.js forwards it to FastAPI (no CORS needed)
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/:path*` }];
  },
  // Long enough for an upload to be embedded
  experimental: { proxyTimeout: 120_000 },
  cacheComponents: true,
  partialPrefetching: true,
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
