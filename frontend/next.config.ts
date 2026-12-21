import type { NextConfig } from "next";

import { networkInterfaces } from "node:os";

const localAddresses = Object.values(networkInterfaces()).flatMap(entries =>
  (entries ?? []).filter(entry => entry.family === "IPv4" && !entry.internal).map(entry => entry.address),
);

const nextConfig: NextConfig = {
  output: "standalone",
  allowedDevOrigins: localAddresses,
  async rewrites() {
    const backend = process.env.GATEWAY_ORIGIN || "http://192.168.1.108:5400";
    return [
      { source: "/api/:path*", destination: backend + "/api/:path*" },
      // Socket.IO's Engine.IO polling endpoint uses the bare path for its
      // handshake; keep an exact rule so it cannot fall through to app routes.
      { source: "/socket.io", destination: backend + "/socket.io" },
      { source: "/socket.io/:path*", destination: backend + "/socket.io/:path*" },
    ];
  },
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
};
export default nextConfig;
