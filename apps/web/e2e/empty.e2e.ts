import { expect, test } from "@playwright/test";

test.describe("empty database (seller account, no synced orders)", () => {
  test("Orders shows the empty state and says the account has never synced", async ({ page }) => {
    const response = await page.goto("/orders");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
    await expect(page.getByText("No orders synced yet", { exact: true })).toBeVisible();
    await expect(page.getByText("E2E store: last successful sync never")).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
  });
});
