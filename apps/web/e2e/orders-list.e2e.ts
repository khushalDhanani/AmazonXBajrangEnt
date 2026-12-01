import { expect, test, type Page } from "@playwright/test";
import { IST_OFFSET_MS } from "@amazonxbaj/shared";
import { ORDER_FIXTURES } from "@amazonxbaj/shared/testing";
import { orderLinks, SEEDED_ORDER_COUNT, signIn } from "./support/helpers";

/** Calendar date of an ISO instant in Asia/Kolkata (YYYY-MM-DD). */
function istDate(iso: string): string {
  return new Date(Date.parse(iso) + IST_OFFSET_MS).toISOString().slice(0, 10);
}

async function shownOrderIds(page: Page): Promise<string[]> {
  return (await orderLinks(page).allTextContents()).map((text) => text.trim());
}

/** Picks an option in one of the filter bar's selects (Radix Select). */
async function chooseFilter(page: Page, label: string, option: string): Promise<void> {
  await page.getByRole("search", { name: "Filter orders" }).getByLabel(label).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

/** Submits the filter form (a plain GET form) and waits for the new page to load and hydrate. */
async function applyFilters(page: Page): Promise<void> {
  await Promise.all([
    page.waitForEvent("load"),
    page.getByRole("button", { name: "Apply" }).click(),
  ]);
}

test.describe("orders list (synthetic test fixtures)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });
  test("shows how many orders the sync quarantined or will retry, as text", async ({ page }) => {
    await page.goto("/orders");
    await expect(
      page
        .getByRole("main")
        .getByText(
          "1 order quarantined (skipped until Amazon updates it) · 1 order failed to sync and will be retried",
        ),
    ).toBeVisible();
  });

  test("filters by status and fulfillment channel, and clears back to every order", async ({
    page,
  }) => {
    await page.goto("/orders");

    await chooseFilter(page, "Status", "Unshipped");
    await applyFilters(page);
    await expect(page).toHaveURL(/status=UNSHIPPED/);
    const unshipped = ORDER_FIXTURES.filter(
      (o) => o.fulfillment?.fulfillmentStatus === "UNSHIPPED",
    );
    await expect(orderLinks(page)).toHaveCount(unshipped.length);
    expect((await shownOrderIds(page)).sort()).toEqual(unshipped.map((o) => o.orderId).sort());

    await chooseFilter(page, "Status", "All statuses");
    await chooseFilter(page, "Channel", "AMAZON");
    await applyFilters(page);
    const amazon = ORDER_FIXTURES.filter((o) => o.fulfillment?.fulfilledBy === "AMAZON");
    await expect(orderLinks(page)).toHaveCount(amazon.length);
    expect((await shownOrderIds(page)).sort()).toEqual(amazon.map((o) => o.orderId).sort());

    await page.getByRole("link", { name: "Clear filters" }).click();
    await expect(page).toHaveURL(/\/orders$/);
    await expect(orderLinks(page)).toHaveCount(SEEDED_ORDER_COUNT);
  });

  test("shows the configured India marketplace by name, in rows and in the filter", async ({
    page,
  }) => {
    await page.goto("/orders");
    const table = page.getByRole("table");
    await expect(table.getByRole("cell", { name: "Amazon.in", exact: true }).first()).toBeVisible();
    await expect(table.getByText("A21TJRUUN4KGV")).toHaveCount(0);
    // The option reads "Amazon.in" but still filters by the marketplace ID.
    await chooseFilter(page, "Marketplace", "Amazon.in");
    await applyFilters(page);
    await expect(page).toHaveURL(/marketplace=A21TJRUUN4KGV/);
  });

  test("text search matches order IDs and SKUs", async ({ page }) => {
    await page.goto("/orders");
    const search = page.getByRole("searchbox", { name: "Search" });

    await search.fill("1000012");
    await applyFilters(page);
    await expect(page).toHaveURL(/q=1000012/);
    await expect(orderLinks(page)).toHaveText(["408-1000012-1212121"]);

    const sku = ORDER_FIXTURES[0]?.orderItems[0]?.product?.sellerSku ?? "";
    await search.fill(sku.toLowerCase());
    await applyFilters(page);
    await expect(page).toHaveURL(new RegExp(`q=${encodeURIComponent(sku.toLowerCase())}`));
    await expect(
      orderLinks(page).filter({ hasText: ORDER_FIXTURES[0]?.orderId ?? "" }),
    ).toHaveCount(1);
  });

  // The Asia/Kolkata day boundaries themselves are pinned by the unit tests (orders-query.test.ts):
  // no fixture order falls in the 18:30–24:00 UTC window where IST and UTC days differ.
  test("filters by a purchase-date range", async ({ page }) => {
    await page.goto("/orders");
    await page.getByLabel("Purchased from").fill("2026-11-22");
    await page.getByLabel("Purchased to").fill("2026-11-23");
    await applyFilters(page);

    const expected = ORDER_FIXTURES.filter((o) => {
      const day = istDate(o.createdTime);
      return day >= "2026-11-22" && day <= "2026-11-23";
    });
    expect(expected.length).toBeGreaterThan(0);
    await expect(orderLinks(page)).toHaveCount(expected.length);
    expect((await shownOrderIds(page)).sort()).toEqual(expected.map((o) => o.orderId).sort());
  });

  test("shows a clear empty state when nothing matches", async ({ page }) => {
    await page.goto("/orders?q=no-such-order");
    await expect(page.getByText("No orders match these filters", { exact: true })).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    await page.getByRole("main").getByRole("link", { name: "Clear filters" }).last().click();
    await expect(orderLinks(page)).toHaveCount(SEEDED_ORDER_COUNT);
  });

  test("sorts by a column and flips the direction on a second click", async ({ page }) => {
    await page.goto("/orders");
    const header = page.getByRole("columnheader", { name: /^Order ID/ });
    await expect(header).toHaveAttribute("aria-sort", "none");

    await header.getByRole("link").click();
    await expect(header).toHaveAttribute("aria-sort", "ascending");
    const ascending = await shownOrderIds(page);
    expect(ascending).toEqual([...ascending].sort());

    await header.getByRole("link").click();
    await expect(header).toHaveAttribute("aria-sort", "descending");
    const descending = await shownOrderIds(page);
    expect(descending).toEqual([...ascending].reverse());

    // Default: newest purchase first.
    await page.goto("/orders");
    await expect(page.getByRole("columnheader", { name: /^Purchase date/ })).toHaveAttribute(
      "aria-sort",
      "descending",
    );
  });

  test("pages with Next and Previous and a rows-per-page selector", async ({ page }) => {
    await page.goto("/orders");
    await page.getByLabel("Rows per page").click();
    await page.getByRole("option", { name: "10", exact: true }).click();
    await expect(page).toHaveURL(/size=10/);
    await expect(orderLinks(page)).toHaveCount(10);
    await expect(page.getByText(`Showing 1–10 of ${SEEDED_ORDER_COUNT} orders`)).toBeVisible();
    await expect(page.getByRole("button", { name: "Previous" })).toBeDisabled();
    const firstPage = await shownOrderIds(page);

    await page.getByRole("link", { name: "Next" }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(orderLinks(page)).toHaveCount(SEEDED_ORDER_COUNT - 10);
    await expect(
      page.getByText(`Showing 11–${SEEDED_ORDER_COUNT} of ${SEEDED_ORDER_COUNT} orders`),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Next" })).toBeDisabled();
    const secondPage = await shownOrderIds(page);
    expect(secondPage.some((id) => firstPage.includes(id))).toBe(false);

    await page.getByRole("link", { name: "Previous" }).click();
    await expect(page).not.toHaveURL(/page=2/);
    await expect(orderLinks(page)).toHaveText(firstPage);
  });

  test("columns can be hidden and shown, and the choice is remembered", async ({ page }) => {
    // While the Columns menu is open the rest of the page is hidden from assistive technology,
    // so every assertion below waits for the menu to close first.
    async function toggleColumn(name: string): Promise<void> {
      await page.getByRole("button", { name: "Columns" }).click();
      await page.getByRole("menuitemcheckbox", { name }).click();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toBeHidden();
    }
    const programsHeader = page.getByRole("columnheader", { name: "Programs" });

    await page.goto("/orders");
    await expect(programsHeader).toBeVisible();

    await toggleColumn("Programs");
    await expect(programsHeader).toHaveCount(0);
    await expect(page.getByRole("columnheader", { name: /^Status/ })).toBeVisible();

    await page.reload();
    await expect(orderLinks(page)).toHaveCount(SEEDED_ORDER_COUNT);
    await expect(programsHeader).toHaveCount(0);

    await toggleColumn("Programs");
    await expect(programsHeader).toBeVisible();
    await page.reload();
    await expect(orderLinks(page)).toHaveCount(SEEDED_ORDER_COUNT);
    await expect(programsHeader).toBeVisible();
  });

  test("Refresh re-reads the data from the server without leaving the page", async ({ page }) => {
    await page.goto("/orders?status=SHIPPED");
    // Let link prefetches finish so only the refresh itself can satisfy the wait below.
    await page.waitForLoadState("networkidle");
    const refetch = page.waitForRequest((request) => {
      const url = new URL(request.url());
      const headers = request.headers();
      return (
        url.pathname === "/orders" &&
        url.searchParams.get("status") === "SHIPPED" &&
        !url.searchParams.has("sort") &&
        headers.rsc === "1" &&
        headers["next-router-prefetch"] === undefined &&
        headers["next-router-segment-prefetch"] === undefined
      );
    });
    await page.getByRole("button", { name: "Refresh" }).click();
    await refetch;
    await expect(page.getByRole("button", { name: "Refresh" })).toBeEnabled();
    await expect(page).toHaveURL(/status=SHIPPED/);
    await expect(orderLinks(page).first()).toBeVisible();
  });

  test("the table uses the full width and its header stays visible while scrolling", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 600 });
    await page.goto("/orders");
    const table = page.getByRole("table");
    const container = table.locator("xpath=..");
    const width = (await container.boundingBox())?.width ?? 0;
    // Viewport 1440 minus the 240px sidebar and page padding: no narrow centred container.
    expect(width).toBeGreaterThan(1100);

    const header = page.getByRole("columnheader", { name: /^Order ID/ });
    const before = (await header.boundingBox())?.y ?? 0;
    await container.evaluate((element) => element.scrollBy(0, 200));
    await expect
      .poll(async () => (await container.evaluate((element) => element.scrollTop)) > 0)
      .toBe(true);
    const after = (await header.boundingBox())?.y ?? -1;
    expect(Math.abs(after - before)).toBeLessThan(2);
  });

  test("uses the comfortable type scale: 14px nav, buttons and table cells, 12px badges", async ({
    page,
  }) => {
    await page.goto("/orders");
    const fontSize = (locator: ReturnType<Page["getByRole"]>) =>
      locator.evaluate((element) => getComputedStyle(element).fontSize);

    const nav = page.getByRole("navigation", { name: "Main" });
    expect(await fontSize(nav.getByRole("link", { name: "Orders" }))).toBe("14px");
    expect(await fontSize(page.getByRole("button", { name: "Refresh" }))).toBe("14px");
    expect(await fontSize(page.getByRole("table").getByRole("cell").nth(1))).toBe("14px");
    const badge = page.getByRole("table").getByText("Shipped", { exact: true }).first();
    expect(await badge.evaluate((element) => getComputedStyle(element).fontSize)).toBe("12px");
  });
});
