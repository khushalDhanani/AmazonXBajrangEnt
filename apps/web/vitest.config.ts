import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Mirrors the "@/*" path in tsconfig.json.
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
  // Blocks any non-local fetch, so no test can reach Amazon (CT-15).
  test: { setupFiles: ["../../packages/spapi/src/__tests__/no-network-setup.ts"] },
});
