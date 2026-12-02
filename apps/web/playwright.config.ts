import { defineConfig, devices } from "@playwright/test";

/**
 * E2E configuration (see "E2E Testing Policy" in AGENTS.md).
 * Each server runs the production build against its own disposable database; ports are
 * dedicated and never reused, so a running `pnpm dev` (port 3001) is left alone.
 */
const SERVERS = {
  seeded: 3101,
  empty: 3102,
  "no-account": 3104,
  "db-error": 3103,
} as const;

const isCI = Boolean(process.env.CI);

function baseURL(server: keyof typeof SERVERS): string {
  return `http://127.0.0.1:${SERVERS[server]}`;
}

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.e2e.ts",
  outputDir: "./test-results",
  forbidOnly: isCI,
  retries: 0,
  reporter: isCI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    timezoneId: "UTC",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "desktop",
      testMatch: [
        "auth.e2e.ts",
        "routes.e2e.ts",
        "navigation.e2e.ts",
        "orders.e2e.ts",
        "keyboard.e2e.ts",
        "theme.e2e.ts",
        "orders-list.e2e.ts",
        "order-detail.e2e.ts",
        "returns.e2e.ts",
        "finance.e2e.ts",
        "returns-marks.e2e.ts",
        "data-quality.e2e.ts",
        "sync-health.e2e.ts",
        "finance-summary.e2e.ts",
      ],
      use: { baseURL: baseURL("seeded"), viewport: { width: 1280, height: 800 } },
    },
    {
      name: "mobile-360",
      testMatch: "mobile.e2e.ts",
      use: { baseURL: baseURL("seeded"), viewport: { width: 360, height: 740 } },
    },
    {
      name: "empty-database",
      testMatch: "empty.e2e.ts",
      use: { baseURL: baseURL("empty"), viewport: { width: 1280, height: 800 } },
    },
    {
      name: "no-account",
      testMatch: "no-account.e2e.ts",
      use: { baseURL: baseURL("no-account"), viewport: { width: 1280, height: 800 } },
    },
    {
      name: "database-error",
      testMatch: "database-error.e2e.ts",
      use: { baseURL: baseURL("db-error"), viewport: { width: 1280, height: 800 } },
    },
  ],
  webServer: (Object.keys(SERVERS) as (keyof typeof SERVERS)[]).map((mode) => ({
    name: mode,
    command: `node e2e/support/serve.ts --mode=${mode} --port=${SERVERS[mode]}`,
    url: `${baseURL(mode)}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    gracefulShutdown: { signal: "SIGTERM", timeout: 15_000 },
  })),
});
