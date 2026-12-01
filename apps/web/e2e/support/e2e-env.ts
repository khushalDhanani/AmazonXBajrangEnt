/** Fixed E2E environment: mock SP-API only (no Amazon calls) and a non-India server timezone. */
export const E2E_ENV = {
  SPAPI_MODE: "mock",
  TZ: "UTC",
  SELLER_NAME: "E2E store",
  DASHBOARD_NOW_ISO: "2026-11-27T12:00:00.000Z",
  // The India marketplace the synthetic orders in serve.ts are saved under.
  MARKETPLACE_ID: "A21TJRUUN4KGV",
  AUTH_USERNAME: "e2e-operator",
  AUTH_PASSWORD: "e2e-test-password",
  AUTH_SECRET: "e2e-test-secret-0123456789abcdef0123456789",
} as const;
