import type { NextConfig } from "next";

// In production CloudPanel nginx routes /api/* straight to the Go API;
// fallback requests are handled by app/api/[...path]/route.ts with streaming
// and long timeouts (avoiding Next.js rewrites' 30s socket timeout).
const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  // gzip buffers the /api/events stream when requests are proxied through Next;
  // compression is handled by the reverse proxy (CloudPanel nginx / Caddy).
  compress: false,
  images: { unoptimized: true },
};

export default nextConfig;
