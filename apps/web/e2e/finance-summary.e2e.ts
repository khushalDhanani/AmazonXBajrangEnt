import { expect, test } from "@playwright/test";
import { signIn } from "./support/helpers";

test.describe("monthly summary (synthetic test fixtures)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("shows Amazon's summary by account type with totals", async ({ page }) => {
    await page.goto("/");
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: "Monthly summary" })
      .click();
    await expect(page).toHaveURL(/\/finance-summary$/);
    await expect(page.getByRole("heading", { level: 1, name: "Monthly summary" })).toBeVisible();
    await expect(page.getByText(/not reconciled with order data/)).toBeVisible();

    const month = page.getByRole("region", { name: "November 2026" });
    const table = month.getByRole("table");
    // Amazon's codes read as words; the exact code stays available on hover.
    await expect(table.getByRole("columnheader", { name: "COD fees" })).toBeVisible();
    await expect(table.getByTitle("ELECTRONIC_TRANSACTIONS")).toHaveText("Electronic transactions");

    // Advertising is named, only the prepaid account has it, and the total adds the parts.
    const advertising = table.getByRole("row").filter({ hasText: "Advertising" });
    await expect(advertising.getByRole("cell")).toHaveText([
      "Advertising",
      "Not available",
      "-₹120.00",
      "-₹120.00",
    ]);
    const net = table.getByRole("row").filter({ hasText: "Net proceeds" });
    await expect(net.getByRole("cell")).toHaveText([
      "Net proceeds",
      "₹850.25",
      "₹1,500.00",
      "₹2,350.25",
    ]);
    // Fetched at 1 Dec 2026 00:00 UTC, shown in India time.
    await expect(month).toContainText("Last updated 1 Dec 2026, 5:30 am");

    await expect(page.getByRole("link", { name: "November 2026" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  test("shows Amazon's latest balances with sub-balances under their parent", async ({ page }) => {
    await page.goto("/finance-summary");
    const section = page.getByRole("region", { name: "Balances" });
    // Fetched at 1 Dec 2026 04:00 UTC, shown in India time.
    await expect(section).toContainText("As of 1 December 2026. Last updated 1 Dec 2026, 9:30 am.");
    const table = section.getByRole("table");
    for (const accountType of ["COD fees", "Electronic transactions"]) {
      await expect(table.getByRole("columnheader", { name: accountType })).toBeVisible();
    }
    await expect(table.getByRole("row")).toHaveText([
      /^Balance\s*COD fees\s*Electronic transactions$/,
      /^Total\s*₹300\.00\s*₹1,250\.75$/,
      /^Available\s*₹250\.00\s*₹1,000\.50$/,
      /^Reserved\s*₹50\.00\s*₹250\.25$/,
      /^Account level reserve\s*₹0\.00\s*₹50\.00$/,
      /^Deferred\s*₹50\.00\s*₹200\.25$/,
    ]);
  });

  test("a month with no stored summary shows the empty state", async ({ page }) => {
    const response = await page.goto("/finance-summary?month=2026-10");
    expect(response?.status()).toBe(200);
    await expect(page.getByText("Not synced yet", { exact: true })).toBeVisible();
  });
});
