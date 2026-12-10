import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { SESSION_COOKIE_NAME, signSessionToken } from "../../src/server/auth";
import { E2E_ENV } from "./e2e-env";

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
  username: E2E_ENV.AUTH_USERNAME,
  password: E2E_ENV.AUTH_PASSWORD,
} as const;

/**
 * Puts a validly signed session cookie in the browser without calling /api/auth/login, for the
 * database-unavailable server, where signing in cannot store a session. The app accepts the
 * signature alone only while its database is unreachable.
 */
export async function signInWithoutDatabase(page: Page): Promise<void> {
  const { baseURL } = test.info().project.use;
  if (!baseURL) throw new Error("Playwright project has no baseURL");
  const token = signSessionToken(
    {
      username: E2E_ENV.AUTH_USERNAME,
      sid: randomUUID(),
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    E2E_ENV.AUTH_SECRET,
  );
  await page.context().addCookies([{ name: SESSION_COOKIE_NAME, value: token, url: baseURL }]);
}

/** The Origin a browser sends for this project's server; the write routes require it. */
export function sameOriginHeaders(): { origin: string } {
  const { baseURL } = test.info().project.use;
  if (!baseURL) throw new Error("Playwright project has no baseURL");
  return { origin: new URL(baseURL).origin };
}

/** Opens the order detail page's collapsed Technical Details group; returns its region. */
export async function openDetails(page: Page): Promise<Locator> {
  const details = page.getByRole("main").getByRole("region", { name: "Technical Details" });
  await details.getByText("Technical Details", { exact: true }).click();
  await expect(details.getByText(/^Buyer and shipping address/)).toBeVisible();
  return details;
}

/** Expands every Finances transaction in the ledger inside `details`. */
export async function expandLedger(details: Locator): Promise<void> {
  const summaries = details.getByText(/^[A-Za-z]+ · [A-Z_]+( \(superseded\))?$/);
  const count = await summaries.count();
  for (let index = 0; index < count; index += 1) {
    await summaries.nth(index).click();
  }
}

/** Signs into the E2E server using the real /api/auth/login endpoint. */
export async function signIn(page: Page): Promise<void> {
  const response = await page.request.post("/api/auth/login", {
    data: E2E_AUTH,
    headers: sameOriginHeaders(),
  });
  expect(response.status(), "E2E login failed").toBe(200);
}

/** Orders, Finance and SKU costs tables scroll inside a box sized to the screen below the top bar. */
export async function expectTablesFillScreenBelowTopBar(page: Page): Promise<void> {
  for (const path of ["/orders", "/finance", "/sku-costs"]) {
    await page.goto(path);
    const table = page.getByRole("main").getByRole("table").first();
    await expect(table).toBeVisible();
    const topBar = (await page.getByRole("banner").boundingBox())?.height ?? 0;
    const viewport = page.viewportSize()?.height ?? 0;
    // The table's own scroll box: its cap is the screen height below the sticky top bar.
    const cap = await table.evaluate((element) =>
      parseFloat(getComputedStyle(element.parentElement as HTMLElement).maxHeight),
    );
    expect(Math.round(cap), path).toBe(Math.round(viewport - topBar));
  }
}
