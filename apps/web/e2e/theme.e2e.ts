import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./support/helpers";

async function surfaceColours(page: Page) {
  return page.evaluate(() => {
    const body = getComputedStyle(document.body);
    return { background: body.backgroundColor, text: body.color };
  });
}

test.describe("themes", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });
  test("follows the system light and dark preference by default", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/orders");
    await expect(page.locator("html")).toHaveClass(/\blight\b/);
    const light = await surfaceColours(page);

    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    const dark = await surfaceColours(page);

    expect(dark.background).not.toBe(light.background);
    expect(dark.text).not.toBe(light.text);
  });

  test("a chosen theme overrides the system preference and survives a reload", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/");
    await page.getByRole("button", { name: "Change theme" }).click();
    await page.getByRole("menuitemradio", { name: "Light" }).click();
    await expect(page.locator("html")).toHaveClass(/\blight\b/);

    await page.reload();
    await expect(page.locator("html")).toHaveClass(/\blight\b/);
  });

  test("status labels stay readable as text in both themes", async ({ page }) => {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto("/orders");
      const table = page.getByRole("table");
      await expect(table.getByText("Unshipped", { exact: true }).first()).toBeVisible();
      await expect(table.getByText("Shipped", { exact: true }).first()).toBeVisible();
    }
  });
});
