import type { NextConfig } from "next";
import { networkInterfaces } from "node:os";

function getLocalDevOrigins(): string[] {
  const origins = new Set<string>(["localhost", "127.0.0.1"]);
  const interfaces = networkInterfaces();

  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === "IPv4" && !entry.internal) {
        origins.add(entry.address);
      }
    }
  }

  return [...origins];
}

const nextConfig: NextConfig = {
  transpilePackages: ["@amazonxbaj/shared"],
  allowedDevOrigins: getLocalDevOrigins(),
};

export default nextConfig;
