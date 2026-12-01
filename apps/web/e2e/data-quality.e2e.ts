import { expect, test } from "@playwright/test";
import { signIn } from "./support/helpers";

test.describe("data quality (synthetic test fixtures)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("groups orders with no profit and links each to its fix", async ({ page }) => {
    await page.goto("/");
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: "Data quality" })
      .click();
    await expect(page).toHaveURL(/\/data-quality$/);
    await expect(page.getByRole("heading", { level: 1, name: "Data quality" })).toBeVisible();

    // The two cancelled fixtures have no transactions; no other test can change that.
    const cancelled = page.getByRole("region", { name: /^Cancelled, no transactions/ });
    await expect(cancelled.getByRole("heading", { level: 2 })).toContainText("2 order(s)");
    await expect(cancelled.getByRole("link", { name: "408-1000004-4444444" })).toBeVisible();
    await expect(cancelled.getByRole("link", { name: "408-1000009-9999999" })).toBeVisible();
    await expect(cancelled.getByRole("row").filter({ hasText: "DUPATTA-YL-OS" })).toHaveCount(1);

    // No test saves a cost for KURTI-MS-L, so its order always waits for COGS.
    const cogs = page.getByRole("region", { name: /^COGS not set/ });
    await expect(cogs.getByRole("link", { name: "408-1000012-1212121" })).toBeVisible();
    await expect(cogs.getByRole("link", { name: "Set it on SKU Costs" })).toHaveAttribute(
      "href",
      "/sku-costs",
    );
    // Each order appears in exactly one group.
    await expect(page.getByRole("link", { name: "408-1000012-1212121" })).toHaveCount(1);

    await cancelled.getByRole("link", { name: "408-1000004-4444444" }).click();
    await expect(page).toHaveURL(/\/orders\/[^/]+$/);
    await expect(page.getByRole("main")).toContainText("408-1000004-4444444");
  });
});
