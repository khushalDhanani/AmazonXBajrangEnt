import type { NextConfig } from "next";
import { existsSync } from "node:fs";
import { networkInterfaces } from "node:os";
import path from "node:path";

// DATABASE_URL lives in the repository-root .env; Next.js only reads .env files from apps/web.
// Variables already set in the environment are not overridden.
const rootEnvFile = path.resolve(process.cwd(), "../../.env");
if (existsSync(rootEnvFile)) {
  process.loadEnvFile(rootEnvFile);
}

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
  transpilePackages: ["@amazonxbaj/db", "@amazonxbaj/shared"],
  allowedDevOrigins: getLocalDevOrigins(),
};

export default nextConfig;
