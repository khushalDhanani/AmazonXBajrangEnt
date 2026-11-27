import { expect, test } from "@playwright/test";
import { NOT_FOUND_TEXT, orderLinks } from "./support/helpers";

test.describe("routes (production build)", () => {
  test("Dashboard renders shipping placeholders and live Fees pending count", async ({ page }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
    const metrics = page.getByRole("region", { name: "Key metrics" });
    for (const label of ["To ship", "Late risk", "In transit", "Fees pending"]) {
      await expect(metrics.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(metrics.getByText("No data yet", { exact: true })).toHaveCount(3);
    // 12 fixture orders - 2 cancelled - 3 with finances = 7 pending.
    await expect(metrics.getByText("7", { exact: true })).toBeVisible();
  });

  test("Finance page renders", async ({ page }) => {
    const response = await page.goto("/finance");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Finance" })).toBeVisible();
  });

  test("Orders list and an order detail page render", async ({ page }) => {
    const response = await page.goto("/orders");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();

    const firstOrder = orderLinks(page).first();
    const detail = await page.goto((await firstOrder.getAttribute("href")) ?? "");
    expect(detail?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^408-\d{7}-\d{7}$/);
  });

  test("/design is not available in a production build", async ({ page }) => {
    const response = await page.goto("/design");
    expect(response?.status()).toBe(404);
    await expect(page.getByText(NOT_FOUND_TEXT)).toBeVisible();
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
  });
});
