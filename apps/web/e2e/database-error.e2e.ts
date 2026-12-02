import { expect, test } from "@playwright/test";
import { signInWithoutDatabase } from "./support/helpers";

test.describe("database unavailable", () => {
  test.beforeEach(async ({ page }) => {
    // Signing in needs the database (it stores the session), so place a signed cookie instead.
    await signInWithoutDatabase(page);
  });
  test("Orders shows the error state with a retry action and no internal details", async ({
    page,
  }) => {
    await page.goto("/orders");
    const alert = page.getByRole("alert").filter({ hasText: "This page couldn't load" });
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("Check that the database is running, then try again.");

    const retry = alert.getByRole("button", { name: "Try again" });
    await expect(retry).toBeVisible();
    await retry.click();
    // The database is still missing, so the page must stay on the error state, not crash.
    await expect(
      page.getByRole("alert").filter({ hasText: "This page couldn't load" }),
    ).toBeVisible();

    const text = (await page.getByRole("main").textContent()) ?? "";
    for (const leak of ["postgres", "amazonxbaj_test", "ECONNREFUSED", "does not exist"]) {
      expect(text, `error UI leaks "${leak}"`).not.toContain(leak);
    }
  });

  test("Finance shows the error state with retry and no internal details", async ({ page }) => {
    await page.goto("/finance");
    const alert = page.getByRole("alert").filter({ hasText: "This page couldn't load" });
    await expect(alert).toBeVisible();
    await expect(alert.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  test("SKU Costs shows the error state with retry", async ({ page }) => {
    await page.goto("/sku-costs");
    const alert = page.getByRole("alert").filter({ hasText: "This page couldn't load" });
    await expect(alert).toBeVisible();
    await expect(alert.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  test("Returns to mark shows the error state with retry", async ({ page }) => {
    await page.goto("/returns-to-mark");
    const alert = page.getByRole("alert").filter({ hasText: "This page couldn't load" });
    await expect(alert).toBeVisible();
    await expect(alert.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  test("Data quality shows the error state with retry", async ({ page }) => {
    await page.goto("/data-quality");
    const alert = page.getByRole("alert").filter({ hasText: "This page couldn't load" });
    await expect(alert).toBeVisible();
    await expect(alert.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  test("Monthly summary shows the error state with retry", async ({ page }) => {
    await page.goto("/finance-summary");
    const alert = page.getByRole("alert").filter({ hasText: "This page couldn't load" });
    await expect(alert).toBeVisible();
    await expect(alert.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  test("Sync health shows the error state with retry", async ({ page }) => {
    await page.goto("/sync-health");
    const alert = page.getByRole("alert").filter({ hasText: "This page couldn't load" });
    await expect(alert).toBeVisible();
    await expect(alert.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  test("pages that do not need the database still work", async ({ page }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
    await expect(page.getByText("Database unavailable", { exact: true }).first()).toBeVisible();
  });

  test("Dashboard metrics say Not available and the error state offers retry", async ({ page }) => {
    await page.goto("/");
    const metrics = page.getByRole("region", { name: "Key metrics" });
    await expect(metrics.getByText("Not available", { exact: true })).toHaveCount(4);
    await expect(metrics.getByText("No data yet", { exact: true })).toHaveCount(0);
    await expect(metrics.getByText("0", { exact: true })).toHaveCount(0);
    const alert = page.getByRole("alert").filter({ hasText: "Database unavailable" });
    await expect(alert).toBeVisible();
    await alert.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
    await expect(alert).toBeVisible();
  });
});
