import { expect, test } from "@playwright/test";
import { openDetails, signIn } from "./support/helpers";

test.describe("order detail (synthetic test fixtures)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });
  test("shows each section once, programs as chips, and the product information cards", async ({
    page,
  }) => {
    await page.goto("/orders");
    // Fixture 408-1000003-3333333 has the PRIME program.
    await page.getByRole("link", { name: "408-1000003-3333333" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("408-1000003-3333333");
    await expect(page).toHaveTitle(/^Order 408-1000003-3333333 · /);

    const main = page.getByRole("main");
    for (const name of [
      "Order overview",
      "Financial summary",
      "Product information",
      "Technical Details",
    ]) {
      await expect(main.getByRole("region", { name })).toHaveCount(1);
    }
    for (const removed of [
      "Summary",
      "Programs and flags",
      "Buyer and shipping address",
      "Items and your costs",
      "Prime order",
    ]) {
      await expect(main.getByText(removed, { exact: true })).toHaveCount(0);
    }

    await expect(main.getByText("PRIME", { exact: true })).toBeVisible();

    const items = main.getByRole("region", { name: "Product information" });
    for (const label of ["ASIN:", "SKU:", "Quantity", "Unit selling price", "COGS / unit", "GST"]) {
      await expect(items.getByText(label, { exact: true }).first()).toBeVisible();
    }
    await expect(items).toContainText("₹");
  });

  test("never shows buyer or recipient data, and the raw JSON toggle reveals the payload", async ({
    page,
  }) => {
    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000002-2222222" }).click();
    const main = page.getByRole("main");

    await expect(page).toHaveTitle(/^Order 408-1000002-2222222 · /);

    // The JSON is not in the page HTML; it loads when the box is opened.
    const details = await openDetails(page);
    await expect(details).toContainText("never requests buyer or recipient data");
    await expect(main.getByRole("button", { name: "Copy JSON" })).toHaveCount(0);
    expect(await page.content()).not.toContain('"salesChannel"');
    await Promise.all([
      page.waitForResponse((res) => res.url().endsWith("/raw-payload") && res.status() === 200),
      main.getByText(/^Show raw JSON/).click(),
    ]);
    await expect(main.getByRole("button", { name: "Copy JSON" })).toBeVisible();
    await main.getByRole("button", { name: "Expand all nodes" }).click();
    await expect(details).toContainText('"orderId"');
    await expect(details).toContainText('"408-1000002-2222222"');
    await expect(details).not.toContainText('"buyer"');
    await expect(details).not.toContainText('"recipient"');
  });

  test("body text is compact (12–13px) and sections follow the reading order", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000002-2222222" }).click();
    const main = page.getByRole("main");

    const fontSize = await main
      .getByText("Purchase date", { exact: true })
      .evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
    expect(fontSize).toBeGreaterThanOrEqual(11);
    expect(fontSize).toBeLessThanOrEqual(13);

    // Header, Order overview, Financial summary, Product information, Technical Details.
    const tops: number[] = [];
    for (const name of [
      "Order overview",
      "Financial summary",
      "Product information",
      "Technical Details",
    ]) {
      const box = await main.getByRole("region", { name }).boundingBox();
      tops.push(box?.y ?? -1);
    }
    const heading = await page.getByRole("heading", { level: 1 }).boundingBox();
    expect(tops.every((top) => top > (heading?.y ?? 0))).toBe(true);
    expect([...tops].sort((a, b) => a - b)).toEqual(tops);
  });
});
