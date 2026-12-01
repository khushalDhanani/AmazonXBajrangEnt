import { expect, test } from "@playwright/test";
import { signIn } from "./support/helpers";

test.describe("returns to mark (synthetic test fixtures)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("marks a returned order from the list, which then leaves the list", async ({ page }) => {
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Main" });
    await nav.getByRole("link", { name: "Returns to mark" }).click();
    await expect(page).toHaveURL(/\/returns-to-mark$/);
    await expect(page.getByRole("heading", { level: 1, name: "Returns to mark" })).toBeVisible();

    // Only this test marks 408-1000003-3333333 (FBA return of 1 unit); it clears the mark again.
    const orderId = "408-1000003-3333333";
    const table = page.getByRole("region", { name: "Returned orders waiting for a mark" });
    const row = table.getByRole("row").filter({ hasText: orderId });
    await expect(row).toContainText("SAREE-SLK-MR");
    await expect(row).toContainText("1 / 1");

    const recovered = page.getByRole("button", { name: /^Mark \d+ recovered$/ });
    await expect(recovered).toBeDisabled();
    await row.getByRole("checkbox", { name: `Select ${orderId}` }).check();
    await expect(page.getByRole("button", { name: "Mark 1 recovered" })).toBeEnabled();
    await Promise.all([
      page.waitForResponse(
        (res) => res.url().endsWith("/api/order-cost-treatment") && res.status() === 200,
      ),
      page.getByRole("button", { name: "Mark 1 recovered" }).click(),
    ]);
    await expect(page.getByText("Marked 1 order(s) recovered")).toBeVisible();
    await expect(row).toHaveCount(0);

    // The order page shows the order-level mark the list saved; clear it to restore the fixture.
    await page.goto("/orders");
    await page.getByRole("link", { name: orderId }).click();
    const main = page.getByRole("main");
    await expect(main.getByText(/^Marked recovered/)).toBeVisible();
    await Promise.all([
      page.waitForResponse(
        (res) => res.url().endsWith("/api/order-cost-treatment") && res.status() === 200,
      ),
      main.getByRole("button", { name: "Clear mark" }).click(),
    ]);
    await page.goto("/returns-to-mark");
    await expect(table.getByRole("row").filter({ hasText: orderId })).toHaveCount(1);
  });

  test("a failed save says which order was not saved and keeps it selected", async ({ page }) => {
    await page.goto("/returns-to-mark");
    const orderId = "408-1000003-3333333";
    await page.route("**/api/order-cost-treatment", (route) => route.abort("failed"));
    const checkbox = page.getByRole("checkbox", { name: `Select ${orderId}` });
    await checkbox.check();
    await page.getByRole("button", { name: "Mark 1 lost" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Not saved:" })).toContainText(orderId);
    await expect(checkbox).toBeChecked();
  });
});
