import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The app is fully dynamic and authenticated, so Cache Components stays off.
  devIndicators: false,
  serverExternalPackages: ["@electric-sql/pglite"],
  // The user view lived at these addresses until 28 Dec 2026.
  async redirects() {
    return [
      { source: "/today", destination: "/outreach", permanent: false },
      { source: "/warm", destination: "/outreach/warm", permanent: false },
      { source: "/account", destination: "/outreach/account", permanent: false },
      { source: "/help/linkedin", destination: "/outreach/help/linkedin", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Robots-Tag", value: "noindex" },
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
