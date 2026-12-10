import { expect, test } from "@playwright/test";
import {
  expectTablesFillScreenBelowTopBar,
  NOT_FOUND_TEXT,
  orderLinks,
  signIn,
} from "./support/helpers";

test.describe("routes (production build)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });
  test("Dashboard renders live shipping and finance metrics and Orders to ship soon", async ({
    page,
  }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
    const metrics = page.getByRole("region", { name: "Key metrics" });
    for (const [label, expectedValue] of [
      ["To ship", "5"],
      ["Late risk", "4"],
      ["In transit", "3"],
      ["Fees pending", "7"],
    ] as const) {
      await expect(metrics.getByText(label, { exact: true })).toBeVisible();
      await expect(metrics.getByText(expectedValue, { exact: true })).toBeVisible();
    }
    await expect(metrics.getByText("No data yet", { exact: true })).toHaveCount(0);

    const urgent = page.getByRole("region", { name: "Orders to ship soon" });
    await expect(urgent).toBeVisible();
    await expect(urgent.getByRole("row").filter({ hasText: "408-1000001-1111111" })).toContainText(
      "Overdue by 4d",
    );
    await expect(urgent.getByRole("row").filter({ hasText: "408-1000011-1111112" })).toContainText(
      "Due in 6h",
    );
    await expect(urgent.getByRole("row").filter({ hasText: "408-1000012-1212121" })).toContainText(
      "Due in 1d",
    );
  });

  test("the Fees pending card opens Finance filtered to the same orders", async ({ page }) => {
    await page.goto("/");
    const metrics = page.getByRole("region", { name: "Key metrics" });
    // Only Fees pending has a page listing exactly what it counts.
    await expect(metrics.getByRole("link")).toHaveCount(1);
    await metrics.getByRole("link", { name: /Fees pending/ }).click();
    await expect(page).toHaveURL(/\/finance\?status=pending$/);
    await expect(page.getByText("Pending finances: 7")).toBeVisible();
  });

  test("Orders, Finance and SKU costs tables fill the screen below the top bar", async ({
    page,
  }) => {
    await expectTablesFillScreenBelowTopBar(page);
  });

  test("Finance page renders", async ({ page }) => {
    const response = await page.goto("/finance");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Finance" })).toBeVisible();
  });

  test("SKU Costs page renders", async ({ page }) => {
    const response = await page.goto("/sku-costs");
    expect(response?.status()).toBe(200);
    await expect(
      page.getByRole("heading", { level: 1, name: "SKU Cost Management" }),
    ).toBeVisible();
  });

  test("Orders list and an order detail page render", async ({ page }) => {
    const response = await page.goto("/orders");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();

    const firstOrder = orderLinks(page).first();
    const detail = await page.goto((await firstOrder.getAttribute("href")) ?? "");
    expect(detail?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^408-\d{7}-\d{7}$/);

    const amazonOrderId = (await page.getByRole("heading", { level: 1 }).innerText()).trim();
    const byAmazonId = await page.goto(`/orders/${encodeURIComponent(amazonOrderId)}`);
    expect(byAmazonId?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(amazonOrderId);
  });

  test("/design is not available in a production build", async ({ page }) => {
    const response = await page.goto("/design");
    expect(response?.status()).toBe(404);
    await expect(page.getByText(NOT_FOUND_TEXT)).toBeVisible();
    await expect(page.getByText(NOT_FOUND_TEXT)).toHaveCSS("font-family", /^Geist,/);
  });

  test("an invalid or unknown order id returns 404", async ({ page }) => {
    for (const path of ["/orders/not-a-uuid", "/orders/00000000-0000-4000-8000-000000000000"]) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(404);
      await expect(page.getByText(NOT_FOUND_TEXT)).toBeVisible();
    }
  });

  test("routes that are not built yet have no page", async ({ page }) => {
    const response = await page.goto("/shipping");
    expect(response?.status()).toBe(404);
    await expect(page.getByText(NOT_FOUND_TEXT)).toHaveCSS("font-family", /^Geist,/);
  });
});
