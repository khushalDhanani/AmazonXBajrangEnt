import { expect, test } from "@playwright/test";
import {
  expectNoPageHorizontalScroll,
  expectTablesFillScreenBelowTopBar,
  orderLinks,
  signIn,
  tabTo,
} from "./support/helpers";

const MIN_TOUCH_TARGET = 44;

test.describe("360px wide screen", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });
  test("pages never scroll sideways; wide tables scroll inside their own container", async ({
    page,
  }) => {
    for (const path of [
      "/",
      "/orders",
      "/finance",
      "/returns-to-mark",
      "/finance-summary",
      "/data-quality",
      "/sync-health",
    ]) {
      await page.goto(path);
      await expectNoPageHorizontalScroll(page);
    }
    await page.goto("/orders");

    const table = page.getByRole("table");
    const scrollsInside = await table.evaluate((element) => {
      const container = element.parentElement;
      return container !== null && container.scrollWidth > container.clientWidth;
    });
    expect(scrollsInside, "orders table should scroll inside its container").toBe(true);

    await orderLinks(page).first().click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expectNoPageHorizontalScroll(page);
  });

  test("the profit card's Net GST payable and TCS rows fit the screen (E2E-09)", async ({
    page,
  }) => {
    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000010-1010101" }).click();
    const profit = page.getByRole("main").getByRole("region", { name: "Financial summary" });
    for (const label of ["Net GST payable", "TCS added back (claimable)"]) {
      const row = profit.getByText(label, { exact: true }).first();
      await row.scrollIntoViewIfNeeded();
      await expect(row).toBeInViewport();
      const box = await row.boundingBox();
      expect(box && box.x >= 0 && box.x + box.width <= 360).toBe(true);
    }
    await expectNoPageHorizontalScroll(page);
  });

  test("the sidebar is replaced by a drawer that works with the keyboard", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeHidden();

    const openNav = page.getByRole("button", { name: "Open navigation" });
    await tabTo(page, openNav);
    await page.keyboard.press("Enter");

    const drawer = page.getByRole("dialog", { name: "Seller Dashboard" });
    await expect(drawer).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(openNav).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(drawer).toBeVisible();
    const ordersLink = drawer.getByRole("link", { name: "Orders" });
    await tabTo(page, ordersLink);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/orders$/);
    await expect(drawer).toBeHidden();
  });

  test("the drawer locks page scroll and closes on a backdrop tap and the back button", async ({
    page,
  }) => {
    await page.goto("/");
    const openNav = page.getByRole("button", { name: "Open navigation" });
    const drawer = page.getByRole("dialog", { name: "Seller Dashboard" });
    const bodyOverflow = () => page.evaluate(() => getComputedStyle(document.body).overflow);

    await openNav.click();
    await expect(drawer).toBeVisible();
    expect(await bodyOverflow()).toBe("hidden");
    // The backdrop covers the strip to the right of the 240px drawer.
    await page.mouse.click(340, 400);
    await expect(drawer).toBeHidden();
    expect(await bodyOverflow()).not.toBe("hidden");

    // Client-side navigation, then back with the drawer open.
    await openNav.click();
    await drawer.getByRole("link", { name: "Orders" }).click();
    await expect(page).toHaveURL(/\/orders$/);
    await openNav.click();
    await expect(drawer).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(drawer).toBeHidden();
  });

  test("the top bar names the current page in full, on one row", async ({ page }) => {
    const bar = page.getByRole("banner");
    for (const [path, name] of [
      ["/", "Dashboard"],
      ["/orders", "Orders"],
      ["/returns-to-mark", "Returns to mark"],
      ["/finance", "Finance"],
      ["/finance-summary", "Monthly summary"],
      ["/sku-costs", "SKU Costs"],
      ["/data-quality", "Data quality"],
      ["/sync-health", "Sync health"],
    ] as const) {
      await page.goto(path);
      const title = bar.getByText(name, { exact: true });
      await expect(title).toBeVisible();
      expect(await title.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true,
      );
      const menu = await bar.getByRole("button", { name: "Open navigation" }).boundingBox();
      const signOut = await bar.getByRole("button", { name: "Sign out" }).boundingBox();
      expect(signOut?.y).toBe(menu?.y);
      // Icon only on phones, still a 44px target.
      expect(signOut?.width ?? 0).toBeLessThan(60);
    }

    await page.goto("/orders");
    await orderLinks(page).first().click();
    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
    await expect(bar.getByText("Orders", { exact: true })).toBeVisible();
  });

  test("Orders, Finance and SKU costs tables fill the screen below the top bar", async ({
    page,
  }) => {
    await expectTablesFillScreenBelowTopBar(page);
  });

  test("shell controls are at least 44px touch targets", async ({ page }) => {
    await page.goto("/");
    for (const name of ["Open navigation", "Change theme", "Sign out"]) {
      const box = await page.getByRole("button", { name }).boundingBox();
      expect(box?.width ?? 0, `${name} width`).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
      expect(box?.height ?? 0, `${name} height`).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
    }

    await page.getByRole("button", { name: "Open navigation" }).click();
    const drawer = page.getByRole("dialog", { name: "Seller Dashboard" });
    for (const link of await drawer.getByRole("link").all()) {
      const box = await link.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
    }
  });
});
