import { expect, test } from "@playwright/test";

// Synthetic return events (e2e/support/return-fixtures.ts) for orders in ORDER_FIXTURES.
test.describe("returns and delivery (synthetic test fixtures)", () => {
  test("the list keeps Amazon's status and adds derived return and delivery badges", async ({
    page,
  }) => {
    await page.goto("/orders");
    const row = (orderId: string) => page.getByRole("row").filter({ hasText: orderId });

    // MERCHANT order, 1 of 2 units returned; its package is still in transit.
    const partial = row("408-1000002-2222222");
    await expect(partial.getByText("Shipped", { exact: true })).toBeVisible();
    await expect(partial.getByText("Partially returned", { exact: true })).toBeVisible();
    await expect(partial.getByText("Delivered", { exact: true })).toHaveCount(0);

    // AMAZON (FBA) order, fully returned: no delivery flag exists, so delivery is unknown.
    const full = row("408-1000003-3333333");
    await expect(full.getByText("Shipped", { exact: true })).toBeVisible();
    await expect(full.getByText("Returned", { exact: true })).toBeVisible();
    await expect(full.getByText("Delivery unknown", { exact: true })).toBeVisible();

    // MERCHANT order whose every package is DELIVERED, with no returns.
    const delivered = row("408-1000010-1010101");
    await expect(delivered.getByText("Delivered", { exact: true })).toBeVisible();
    await expect(delivered.getByText(/returned/i)).toHaveCount(0);

    // An order with no returns and no packages shows only Amazon's status.
    await expect(row("408-1000001-1111111").getByText(/returned|delivered|delivery/i)).toHaveCount(
      0,
    );
  });

  test("the detail page lists return events with refund and RMA, and shows the derived status", async ({
    page,
  }) => {
    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000002-2222222" }).click();
    const main = page.getByRole("main");

    await expect(main.getByText("Partially returned", { exact: true })).toBeVisible();
    const returns = main
      .getByRole("table")
      .filter({ has: page.getByRole("columnheader", { name: "Return event" }) });
    const event = returns.getByRole("row").filter({ hasText: "RMA-TEST-0001" });
    await expect(event).toContainText("KURTI-RD-L");
    await expect(event).toContainText("SIZE_TOO_SMALL");
    await expect(event).toContainText("₹849.00");
    // Returned 2026-11-24T06:30:00Z, shown in Asia/Kolkata.
    await expect(event).toContainText("24 Nov 2026, 12:00 pm");

    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000003-3333333" }).click();
    await expect(main.getByText("Returned", { exact: true })).toBeVisible();
    // The FBA returns report has no refund amount: shown as not available, never as zero.
    const fbaEvent = main.getByRole("row").filter({ hasText: "LPN-TEST-0001" });
    await expect(fbaEvent).toContainText("Not available");
    await expect(fbaEvent).not.toContainText("₹0.00");
  });

  test("orders without returns say so on the detail page", async ({ page }) => {
    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000010-1010101" }).click();
    await expect(page.getByRole("main")).toContainText("No returns recorded for this order.");
    await expect(
      page.getByRole("main").getByText("Delivered", { exact: true }).first(),
    ).toBeVisible();
  });
});
