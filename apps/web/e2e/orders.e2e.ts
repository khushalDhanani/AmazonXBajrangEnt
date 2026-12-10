import { expect, test } from "@playwright/test";
import { openDetails, SEEDED_ORDER_COUNT, signIn } from "./support/helpers";

/** Labels StatusBadge shows for the order statuses present in the synthetic test fixtures. */
const ORDER_STATUS_LABELS = new Set([
  "Unshipped",
  "Shipped",
  "Cancelled",
  // Displayed statuses derived from returns and package tracking.
  "Returned",
  "Partially returned",
  "Delivered",
]);

test.describe("orders data (synthetic test fixtures, server TZ=UTC)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });
  test("lists every synced order with a status label and no fake ₹0.00 totals", async ({
    page,
  }) => {
    await page.goto("/orders");
    await expect(
      page.getByText(`Showing 1–${SEEDED_ORDER_COUNT} of ${SEEDED_ORDER_COUNT} orders`),
    ).toBeVisible();

    const rows = page.getByRole("table").getByRole("row");
    await expect(rows).toHaveCount(SEEDED_ORDER_COUNT + 1); // header row + orders

    const headers = await rows.first().getByRole("columnheader").allTextContents();
    // Sortable headers also carry screen-reader text such as ", sortable".
    const statusColumn = headers.findIndex((header) => header.startsWith("Status"));
    const totalColumn = headers.findIndex((header) => header.startsWith("Order total"));
    expect(statusColumn).toBeGreaterThan(-1);
    expect(totalColumn).toBeGreaterThan(-1);

    for (const row of await rows.all()) {
      const cells = row.getByRole("cell");
      if ((await cells.count()) === 0) continue; // header row
      // Fixture orders carry no grand total: it must say so, never show zero.
      await expect(cells.nth(totalColumn)).toHaveText("Not available");
      const status =
        (
          await cells.nth(statusColumn).locator('[data-slot="badge"]').first().textContent()
        )?.trim() ?? "";
      // One status per order: Amazon's, or Returned / Partially returned / Delivered.
      expect(ORDER_STATUS_LABELS.has(status), `unexpected status text "${status}"`).toBe(true);
    }
    await expect(page.getByRole("table")).not.toContainText("₹0.00");
  });

  test("timestamps display in Asia/Kolkata although the server runs in UTC", async ({ page }) => {
    await page.goto("/orders");
    // Fixture order 408-1000012-1212121: created 2026-11-26T04:00:00Z, updated 05:30Z.
    const row = page.getByRole("row").filter({ hasText: "408-1000012-1212121" });
    await expect(row).toContainText("26 Nov 2026, 9:30 am");
    await expect(row).toContainText("26 Nov 2026, 11:00 am");
    await expect(row).toContainText("Unshipped");

    await row.getByRole("link", { name: "408-1000012-1212121" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("408-1000012-1212121");
    const main = page.getByRole("main");
    await expect(main.getByText("26 Nov 2026, 9:30 am", { exact: true })).toBeVisible();
    const details = await openDetails(page);
    await expect(details.getByText("26 Nov 2026, 11:00 am", { exact: true })).toBeVisible();
  });

  test("order detail shows items, proceeds and package with formatted INR", async ({ page }) => {
    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000002-2222222" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("408-1000002-2222222");

    const main = page.getByRole("main");
    const details = await openDetails(page);
    // A missing Orders API total shows as not available, never as zero.
    await expect(details).toContainText(/Order total \(Orders API\)\s*Not available/);

    const breakdown = main.getByRole("region", { name: "Detailed financial breakdown" });
    const proceeds = breakdown
      .getByRole("table")
      .filter({ has: page.getByRole("columnheader", { name: "Applies to" }) });
    await expect(proceeds.getByRole("row").filter({ hasText: "ITEM" }).first()).toContainText(
      "₹1,698.00",
    );
    await expect(proceeds.getByRole("row").filter({ hasText: "DISCOUNT" }).first()).toContainText(
      "-₹100.00",
    );

    const shipment = main.getByRole("region", { name: "Shipment tracking" });
    await shipment.getByText("View package details", { exact: true }).click();
    await expect(shipment).toContainText("pkg-1000002-1");
    await expect(shipment).toContainText("In transit");
    // Shipped 2026-11-21T14:00:00Z.
    await expect(shipment).toContainText("21 Nov 2026, 7:30 pm");
  });

  test("shows the loading skeleton while the orders data is on its way", async ({ page }) => {
    let releaseOrders: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      releaseOrders = resolve;
    });
    let heldRequest = false;

    const isOrdersRequest = (url: URL) => url.pathname === "/orders";
    const isPrefetch = (headers: Record<string, string>) =>
      headers["next-router-prefetch"] !== undefined ||
      headers["next-router-segment-prefetch"] !== undefined;

    // Hold the client-side navigation request for /orders (not prefetches) until asserted.
    await page.route(isOrdersRequest, async (route) => {
      const headers = route.request().headers();
      if (headers.rsc === "1" && !isPrefetch(headers)) {
        heldRequest = true;
        await held;
      }
      await route.continue();
    });

    // The skeleton comes from the prefetched loading shell, so wait until the link's
    // prefetch has completed (otherwise Next.js waits for the held server response).
    const prefetched = page.waitForResponse(
      (response) =>
        isOrdersRequest(new URL(response.url())) && isPrefetch(response.request().headers()),
    );
    await page.goto("/");
    await prefetched;
    await page.waitForLoadState("networkidle");

    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: "Orders" })
      .click();
    await expect(page.getByRole("status").filter({ hasText: "Loading page…" })).toBeAttached();
    expect(heldRequest).toBe(true);

    releaseOrders();
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Loading page…" })).toHaveCount(0);
  });
});
