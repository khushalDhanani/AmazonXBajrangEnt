import { expect, test } from "@playwright/test";
import { signIn } from "./support/helpers";

test.describe("empty database (seller account, no synced orders)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });
  test("Dashboard shows zero counts and No unshipped orders when empty", async ({ page }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);
    const metrics = page.getByRole("region", { name: "Key metrics" });
    await expect(metrics.getByText("0", { exact: true })).toHaveCount(4);
    await expect(page.getByText("No unshipped orders", { exact: true })).toBeVisible();
  });

  test("Orders shows the empty state and says the account has never synced", async ({ page }) => {
    const response = await page.goto("/orders");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
    await expect(page.getByText("No orders synced yet", { exact: true })).toBeVisible();
    await expect(page.getByText("E2E store: last successful sync never")).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    // No dead-letter rows: no quarantine line at all (never "0 orders quarantined").
    await expect(page.getByRole("main")).not.toContainText("quarantined");
  });

  test("Finance shows empty state and Not available metrics without fake zeros", async ({
    page,
  }) => {
    const response = await page.goto("/finance");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Finance" })).toBeVisible();
    await expect(page.getByText("No financial data synced yet", { exact: true })).toBeVisible();
    const metrics = page.getByRole("region", { name: "Finance metrics" });
    // All 6 financial overview cards show "Not available" when empty, never fake zeros.
    await expect(metrics.getByText("Not available", { exact: true })).toHaveCount(6);
    await expect(page.getByText("Pending finances: 0", { exact: true })).toBeVisible();
  });

  test("SKU Costs shows its empty state", async ({ page }) => {
    const response = await page.goto("/sku-costs");
    expect(response?.status()).toBe(200);
    await expect(
      page.getByRole("heading", { level: 1, name: "SKU Cost Management" }),
    ).toBeVisible();
    await expect(page.getByText("No SKUs synced yet", { exact: true })).toBeVisible();
  });

  test("Returns to mark shows its empty state", async ({ page }) => {
    const response = await page.goto("/returns-to-mark");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Returns to mark" })).toBeVisible();
    await expect(
      page.getByText("No returned orders are waiting for a mark", { exact: true }),
    ).toBeVisible();
  });

  test("Data quality shows its empty state", async ({ page }) => {
    const response = await page.goto("/data-quality");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Data quality" })).toBeVisible();
    await expect(page.getByText("Every order has a profit figure", { exact: true })).toBeVisible();
  });

  test("Monthly summary shows its empty state", async ({ page }) => {
    const response = await page.goto("/finance-summary");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Monthly summary" })).toBeVisible();
    await expect(page.getByText("Not synced yet", { exact: true })).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: "Balances" })
        .getByText("Balances not synced yet", { exact: true }),
    ).toBeVisible();
  });

  test("Sync health shows every job as never run", async ({ page }) => {
    const response = await page.goto("/sync-health");
    expect(response?.status()).toBe(200);
    const jobs = page.getByRole("region", { name: "Sync jobs" });
    await expect(jobs.getByText("Never run", { exact: true })).toHaveCount(6);
    await expect(jobs).toContainText("0 waiting for a retry, 0 quarantined.");
  });
});
