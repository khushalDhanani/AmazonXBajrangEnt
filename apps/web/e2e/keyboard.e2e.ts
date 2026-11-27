import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectVisibleFocus, tabTo } from "./support/helpers";

test.describe("keyboard use", () => {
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
    for (let press = 0; press < 8; press += 1) {
      await page.keyboard.press("Tab");
      visited.push(await page.evaluate(() => document.activeElement?.textContent?.trim() ?? ""));
    }
    for (const label of ["Shipping", "Finance", "GST and Tax", "Settings"]) {
      expect(
        visited.some((text) => text.startsWith(label)),
        label,
      ).toBe(false);
    }
    await expect(nav.getByRole("link")).toHaveCount(2);
  });

  test("the theme menu opens, changes theme and closes with the keyboard", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    const themeButton = page.getByRole("button", { name: "Change theme" });
    await tabTo(page, themeButton);
    await expectVisibleFocus(themeButton);

    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    const dark = menu.getByRole("menuitemradio", { name: "Dark" });
    await tabFocusMenuItem(page, dark);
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

/** Moves through an open menu with ArrowDown until `item` is focused. */
async function tabFocusMenuItem(page: Page, item: Locator): Promise<void> {
  for (let press = 0; press < 6; press += 1) {
    if (await item.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("ArrowDown");
  }
  await expect(item).toBeFocused();
}
