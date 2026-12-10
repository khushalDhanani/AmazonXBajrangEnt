import { expect, test } from "@playwright/test";
import { openDetails, orderLinks, signIn } from "./support/helpers";

// Synthetic return events (e2e/support/return-fixtures.ts) for orders in ORDER_FIXTURES.
test.describe("returns and delivery: one displayed status (synthetic test fixtures)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });
  test("each order shows exactly one status, with returns taking precedence over delivery", async ({
    page,
  }) => {
    await page.goto("/orders");
    // The table streams in after the page shell: wait for it before reading rows.
    await expect(page.getByText(/^Showing 1–\d+ of \d+ orders$/)).toBeVisible();
    const LABELS = [
      "Unshipped",
      "Shipped",
      "Cancelled",
      "Returned",
      "Partially returned",
      "Delivered",
    ];
    // The one status label shown in the order's row.
    const statusOf = async (orderId: string) => {
      const row = page.getByRole("table").getByRole("row").filter({ hasText: orderId });
      const shown: string[] = [];
      for (const label of LABELS) {
        if ((await row.getByText(label, { exact: true }).count()) > 0) shown.push(label);
      }
      return shown.join(" + ");
    };

    // MERCHANT, 1 of 2 units returned (package still in transit).
    expect(await statusOf("408-1000002-2222222")).toBe("Partially returned");
    // AMAZON (FBA), fully returned although its package says DELIVERED.
    expect(await statusOf("408-1000003-3333333")).toBe("Returned");
    // MERCHANT, every package DELIVERED, no returns.
    expect(await statusOf("408-1000010-1010101")).toBe("Delivered");
    // AMAZON (FBA), no returns: Amazon's "Shipped", never "Delivered".
    expect(await statusOf("408-1000008-8888888")).toBe("Shipped");
    await expect(page.getByText("Delivery unknown")).toHaveCount(0);
  });

  test("the Status filter finds orders by their displayed status", async ({ page }) => {
    await page.goto("/orders?status=RETURNED");
    await expect(orderLinks(page)).toHaveText(["408-1000003-3333333"]);
    await page.goto("/orders?status=PARTIALLY_RETURNED");
    await expect(orderLinks(page)).toHaveText(["408-1000002-2222222"]);
    await page.goto("/orders?status=DELIVERED");
    await expect(orderLinks(page)).toHaveText(["408-1000010-1010101"]);
  });

  test("the detail page shows the displayed status, Amazon's status and the return events", async ({
    page,
  }) => {
    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000002-2222222" }).click();
    await expect(page).toHaveURL(/\/orders\/[^?]+$/);
    const main = page.getByRole("main");

    await expect(main.getByText("Partially returned", { exact: true })).toBeVisible();
    // Amazon's own status shows as secondary text only because it differs.
    await expect(main.getByText(/Amazon: Shipped/)).toBeVisible();
    const returns = main
      .getByRole("region", { name: "Detailed financial breakdown" })
      .getByRole("table")
      .filter({ has: page.getByRole("columnheader", { name: "Return event" }) });
    const event = returns.getByRole("row").filter({ hasText: "RMA-TEST-0001" });
    await expect(event).toContainText("KURTI-RD-L");
    await expect(event).toContainText("₹849.00");
    // Returned 2026-11-24T06:30:00Z, shown in Asia/Kolkata.
    await expect(event).toContainText("24 Nov 2026, 12:00 pm");

    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000003-3333333" }).click();
    await expect(page).toHaveURL(/\/orders\/[^?]+$/);
    await expect(main.getByText("Returned", { exact: true })).toBeVisible();
    // The FBA returns report has no refund amount: shown as not available, never as zero.
    const fbaEvent = main.getByRole("row").filter({ hasText: "LPN-TEST-0001" });
    await expect(fbaEvent).toContainText("Not available");
    await expect(fbaEvent).not.toContainText("₹0.00");
  });

  test("orders without returns say so on the detail page", async ({ page }) => {
    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000010-1010101" }).click();
    await expect(page).toHaveURL(/\/orders\/[^?]+$/);
    const details = await openDetails(page);
    await expect(details.getByText(/No returns/)).toBeVisible();
    await expect(details.getByRole("columnheader", { name: "Return event" })).toHaveCount(0);
    await expect(
      page.getByRole("main").getByText("Delivered", { exact: true }).first(),
    ).toBeVisible();
  });
});
