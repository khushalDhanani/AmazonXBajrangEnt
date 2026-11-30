import { defineConfig } from "vitest/config";

export default defineConfig({
  // Blocks any non-local fetch, so no test can reach Amazon (CT-15).
  test: { setupFiles: ["../../packages/spapi/src/__tests__/no-network-setup.ts"] },
});
