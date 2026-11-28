import { expect, type Locator, type Page } from "@playwright/test";

/** Presses Tab until `target` has keyboard focus, failing after `maxPresses`. */
export async function tabTo(page: Page, target: Locator, maxPresses = 25): Promise<void> {
  for (let press = 0; press < maxPresses; press += 1) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((element) => element === document.activeElement)) {
      return;
    }
  }
  throw new Error(`Element not reached after ${maxPresses} Tab presses`);
}

/** Asserts the focused element shows a focus indicator (outline or ring box-shadow). */
export async function expectVisibleFocus(target: Locator): Promise<void> {
  const indicator = await target.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      outline: style.outlineStyle !== "none" && style.outlineWidth !== "0px",
      ring: style.boxShadow !== "none",
    };
  });
  expect(indicator.outline || indicator.ring, "focused element has no visible focus style").toBe(
    true,
  );
}

/** Asserts the page itself never scrolls sideways. */
export async function expectNoPageHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, "page scrolls horizontally").toBeLessThanOrEqual(0);
}

export const SEEDED_ORDER_COUNT = 12;

/** Order links in the orders table (column headers are sort links too). */
export function orderLinks(page: Page): Locator {
  return page.getByRole("table").getByRole("link", { name: /^\d{3}-\d{7}-\d{7}$/ });
}
export const NOT_FOUND_TEXT = "This page could not be found.";

export const E2E_AUTH = {
  username: "e2e-operator",
  password: "e2e-test-password",
} as const;

/** Signs into the E2E server using the real /api/auth/login endpoint. */
export async function signIn(page: Page): Promise<void> {
  const response = await page.request.post("/api/auth/login", { data: E2E_AUTH });
  expect(response.status(), "E2E login failed").toBe(200);
}
