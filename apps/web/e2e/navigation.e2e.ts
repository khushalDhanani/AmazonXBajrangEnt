import { expect, test } from "@playwright/test";
import { orderLinks, signIn } from "./support/helpers";

test.describe("navigation", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });
  test("Dashboard → Orders → order detail → back to Orders", async ({ page }) => {
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Dashboard" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    await nav.getByRole("link", { name: "Orders" }).click();
    await expect(page).toHaveURL(/\/orders$/);
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Orders" })).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("link", { name: "Dashboard" })).not.toHaveAttribute(
      "aria-current",
      "page",
    );

    const firstOrder = orderLinks(page).first();
    const orderId = (await firstOrder.textContent())?.trim() ?? "";
    await firstOrder.click();
    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(orderId);
    await expect(nav.getByRole("link", { name: "Orders" })).toHaveAttribute("aria-current", "page");

    await page.getByRole("main").getByRole("link", { name: "Orders" }).click();
    await expect(page).toHaveURL(/\/orders$/);
  });

  test("Finance and SKU Costs are separate pages with their own active state", async ({ page }) => {
    await page.goto("/finance");
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Finance" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(nav.getByRole("link", { name: "SKU Costs" })).toHaveAttribute(
      "href",
      "/sku-costs",
    );

    await nav.getByRole("link", { name: "SKU Costs" }).click();
    await expect(page).toHaveURL(/\/sku-costs$/);
    await expect(page.getByRole("heading", { level: 1, name: "SKU Costs" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "SKU Costs" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(nav.getByRole("link", { name: "Finance" })).not.toHaveAttribute(
      "aria-current",
      "page",
    );

    await nav.getByRole("link", { name: "Finance" }).click();
    await expect(page).toHaveURL(/\/finance$/);
    await expect(page.getByRole("heading", { level: 1, name: "Finance" })).toBeVisible();
  });

  test("sections that are not built yet are disabled, labelled Soon and not links", async ({
    page,
  }) => {
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Finance" })).toHaveAttribute("href", "/finance");
    for (const label of ["Shipping", "GST and Tax", "Settings"]) {
      await expect(nav.getByRole("link", { name: label })).toHaveCount(0);
      const item = nav.getByRole("listitem").filter({ hasText: label });
      await expect(item).toContainText("Soon");
      await expect(item.locator('[aria-disabled="true"]')).toHaveCount(1);
    }
  });

  test("the desktop sidebar collapses to icons and expands again", async ({ page }) => {
    await page.goto("/orders");
    const collapse = page.getByRole("button", { name: "Collapse sidebar" });
    await expect(collapse).toHaveAttribute("aria-expanded", "true");
    await collapse.click();

    const expand = page.getByRole("button", { name: "Expand sidebar" });
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    const nav = page.getByRole("navigation", { name: "Main" });
    // Labels stay available to assistive technology while hidden visually.
    await expect(nav.getByRole("link", { name: "Orders" })).toBeVisible();

    await expand.click();
    await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeVisible();
  });
});
