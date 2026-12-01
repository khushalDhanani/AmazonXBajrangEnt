import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Blocks any non-local fetch, so no test can reach Amazon (CT-15).
    setupFiles: ["../../packages/spapi/src/__tests__/no-network-setup.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/__tests__/**", "src/smoke.ts", "src/sync-orders-cli.ts", "src/index.ts"],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 80,
        statements: 80,
      },
    },
  },
});
