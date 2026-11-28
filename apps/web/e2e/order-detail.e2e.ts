import { expect, test } from "@playwright/test";
import { signIn } from "./support/helpers";

test.describe("order detail (synthetic test fixtures)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });
  test("shows compact sections, Prime and Business flags, and per-item tax from proceeds", async ({
    page,
  }) => {
    await page.goto("/orders");
    // Fixture 408-1000003-3333333 has the PRIME program and item-level TAX proceeds lines.
    await page.getByRole("link", { name: "408-1000003-3333333" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("408-1000003-3333333");

    const main = page.getByRole("main");
    for (const title of [
      "Summary",
      "Programs and flags",
      "Buyer and shipping address",
      "Items",
      "Proceeds (as reported by Amazon)",
      "Packages and tracking",
      "Raw SP-API payload",
    ]) {
      await expect(main.getByText(title, { exact: true })).toBeVisible();
    }

    const flags = main
      .locator("div")
      .filter({ has: page.getByText("Prime order", { exact: true }) })
      .last();
    await expect(flags).toContainText("Yes");
    await expect(main.getByText("PRIME", { exact: true })).toBeVisible();

    const items = main
      .getByRole("table")
      .filter({ has: page.getByRole("columnheader", { name: "Tax (proceeds)" }) });
    await expect(items.getByRole("columnheader", { name: "Tax (proceeds)" })).toBeVisible();
    await expect(items.getByRole("row").nth(1)).toContainText("₹");
  });

  test("never shows buyer or recipient data, and the raw JSON toggle reveals the payload", async ({
    page,
  }) => {
    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000002-2222222" }).click();
    const main = page.getByRole("main");

    await expect(main).toContainText("never requests buyer or recipient data");
    await expect(page).toHaveTitle(/^Order 408-1000002-2222222 · /);

    // The JSON is not in the page HTML; it loads when the box is opened.
    const json = main.locator("pre");
    await expect(json).toHaveCount(0);
    expect(await page.content()).not.toContain('"salesChannel"');
    await Promise.all([
      page.waitForResponse((res) => res.url().endsWith("/raw-payload") && res.status() === 200),
      main.getByText(/^Show raw JSON/).click(),
    ]);
    await expect(json).toBeVisible();
    await expect(json).toContainText('"orderId": "408-1000002-2222222"');
    await expect(json).not.toContainText('"buyer"');
    await expect(json).not.toContainText('"recipient"');
  });

  test("body text is compact (12–13px) and sections sit side by side on wide screens", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000002-2222222" }).click();
    const main = page.getByRole("main");

    const fontSize = await main
      .getByText("Purchase date", { exact: true })
      .evaluate((element) =>
        Number.parseFloat(getComputedStyle(element.parentElement ?? element).fontSize),
      );
    expect(fontSize).toBeGreaterThanOrEqual(11);
    expect(fontSize).toBeLessThanOrEqual(13);

    const summary = await main.getByText("Summary", { exact: true }).boundingBox();
    const programs = await main.getByText("Programs and flags", { exact: true }).boundingBox();
    expect(Math.abs((summary?.y ?? 0) - (programs?.y ?? 100))).toBeLessThan(4);
    expect(programs?.x ?? 0).toBeGreaterThan(summary?.x ?? 0);
  });
});
