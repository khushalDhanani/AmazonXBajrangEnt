import { expect, test } from "@playwright/test";
import { signIn } from "./support/helpers";

test.describe("no seller account (migrated database, db:seed not run)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("Dashboard says No data yet instead of zero counts", async ({ page }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);
    const metrics = page.getByRole("region", { name: "Key metrics" });
    await expect(metrics.getByText("No data yet", { exact: true })).toHaveCount(4);
    await expect(metrics.getByText("No seller account yet", { exact: true })).toHaveCount(4);
    await expect(metrics.getByText("0", { exact: true })).toHaveCount(0);
    await expect(metrics.getByRole("link")).toHaveCount(0);
    await expect(page.getByText("Run pnpm db:seed, then start the worker.")).toBeVisible();
    await expect(page.getByText("No unshipped orders", { exact: true })).toHaveCount(0);
  });

  test("Orders has no order count chip", async ({ page }) => {
    const response = await page.goto("/orders");
    expect(response?.status()).toBe(200);
    await expect(
      page.getByText("No seller account yet. Run pnpm db:seed, then start the worker."),
    ).toBeVisible();
    await expect(page.getByText("Orders:", { exact: false })).toHaveCount(0);
  });

  test("Finance Fees pending says No data yet instead of zero", async ({ page }) => {
    const response = await page.goto("/finance");
    expect(response?.status()).toBe(200);
    const metrics = page.getByRole("region", { name: "Finance metrics" });
    await expect(metrics.getByText("No data yet", { exact: true })).toHaveCount(1);
    await expect(metrics.getByText("No seller account yet", { exact: true })).toHaveCount(1);
    await expect(metrics.getByText("0", { exact: true })).toHaveCount(0);
  });
});
