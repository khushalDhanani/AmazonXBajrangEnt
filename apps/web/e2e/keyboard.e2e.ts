import { expect, test } from "@playwright/test";
import { expectVisibleFocus, signIn, tabTo } from "./support/helpers";

test.describe("keyboard use", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });
  test("the first Tab reveals the skip link, which moves focus to the main content", async ({
    page,
  }) => {
    await page.goto("/orders");
    await page.keyboard.press("Tab");
    const skipLink = page.getByRole("link", { name: "Skip to content" });
    await expect(skipLink).toBeFocused();
    await expect(skipLink).toBeInViewport();
    const box = await skipLink.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(1);

    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
  });

  test("sidebar links are reachable by Tab, show focus and navigate with Enter", async ({
    page,
  }) => {
    await page.goto("/");
    const ordersLink = page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: "Orders" });
    await tabTo(page, ordersLink);
    await expectVisibleFocus(ordersLink);

    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/orders$/);
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  });

  test("disabled sections cannot receive keyboard focus", async ({ page }) => {
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Main" });
    const visited: string[] = [];
    for (let press = 0; press < 13; press += 1) {
      await page.keyboard.press("Tab");
      visited.push(await page.evaluate(() => document.activeElement?.textContent?.trim() ?? ""));
    }
    for (const label of ["Shipping", "GST and Tax", "Settings"]) {
      expect(
        visited.some((text) => text.startsWith(label)),
        label,
      ).toBe(false);
    }
    // Dashboard, Orders, Finance, Monthly summary, Returns to mark, Data quality, Sync health and
    // SKU Costs.
    await expect(nav.getByRole("link")).toHaveCount(8);
  });

  test("the theme menu opens, changes theme and closes with the keyboard", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    // Keys pressed before hydration reach the plain server-rendered button, not the menu.
    await page.waitForLoadState("networkidle");
    const themeButton = page.getByRole("button", { name: "Change theme" });
    await tabTo(page, themeButton);
    await expectVisibleFocus(themeButton);

    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    // Radix moves focus into the menu just after opening; wait for it before navigating.
    await expect
      .poll(() => menu.evaluate((element) => element.contains(document.activeElement)))
      .toBe(true);
    const dark = menu.getByRole("menuitemradio", { name: "Dark" });
    // Type-ahead ("d") focuses "Dark" wherever focus starts; retried until Radix has moved
    // focus into the menu (it does so just after opening).
    await expect(async () => {
      await page.keyboard.press("d");
      await expect(dark).toBeFocused({ timeout: 250 });
    }).toPass();
    await page.keyboard.press("Enter");

    await expect(menu).toBeHidden();
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await expect(themeButton).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitemradio", { name: "Dark" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toBeHidden();
  });
});
