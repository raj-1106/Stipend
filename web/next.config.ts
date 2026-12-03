import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Static export so the site can be stored byte-for-byte on DeWEB (no server, no API routes).
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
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
