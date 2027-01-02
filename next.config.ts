import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Standalone output keeps the Docker image small.
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  // Keep the development badge off the sidebar, where it covered the user's initials.
  devIndicators: { position: "bottom-right" },
  // The face model is 8 MB and never changes under the same folder name, so phones keep it.
  async headers() {
    return [{ source: "/face/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] }];
  },
  experimental: {
    // Receipt photos (3 MB) and bank statements (2 MB) are sent through server actions; the default is 1 MB.
    serverActions: { bodySizeLimit: "4mb" },
  },
};

export default nextConfig;
