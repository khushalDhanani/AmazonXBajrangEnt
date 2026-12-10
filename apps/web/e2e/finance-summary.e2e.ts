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
    await expect(
      page.getByRole("heading", { level: 1, name: "Monthly Financial Summary" }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "These are Amazon-reported account-level figures. They are not reconciled with order-level financial data and are not used for seller profit calculations.",
      ),
    ).toBeVisible();

    const kpis = page.getByRole("region", { name: "Monthly financial overview" });
    await expect(kpis.getByText("Amazon-reported earnings")).toBeVisible();
    await expect(kpis.getByText("₹3,000.50")).toBeVisible();
    await expect(kpis.getByText("Amazon service charges and fees")).toBeVisible();
    await expect(kpis.getByText("-₹650.25")).toBeVisible();
    await expect(kpis.getByText("Deductions and withholdings")).toBeVisible();
    await expect(kpis.getByText("Net proceeds")).toBeVisible();
    await expect(kpis.getByText("₹2,350.25")).toBeVisible();

    const selector = page.getByRole("region", { name: "Reporting month selector" });
    await expect(selector.getByRole("button", { name: "Previous month" })).toBeVisible();
    await expect(selector.getByRole("button", { name: "Next month" })).toBeVisible();
    await expect(selector.getByRole("button", { name: "Current month" })).toBeVisible();

    const month = page.getByRole("region", { name: "November 2026 breakdown" });
    await expect(month.getByRole("button", { name: /Earnings/ })).toBeVisible();
    await expect(month.getByRole("button", { name: /Amazon charges/ })).toBeVisible();
    await expect(month.getByRole("button", { name: "Expand all" })).toBeVisible();
    await expect(month.getByRole("button", { name: "Collapse all" })).toBeVisible();
    await expect(month.getByRole("button", { name: "Download monthly CSV" })).toBeVisible();
    await expect(month.getByRole("button", { name: "Export category CSV" })).toBeVisible();

    // Advertising is named with its Amazon code, only the electronic account has it, and the total adds the parts.
    const advertisingRow = month.getByRole("row").filter({ hasText: "ADVERTISING" });
    await expect(advertisingRow.getByRole("cell")).toHaveText([
      /Advertising\s*ADVERTISING/,
      "Not available",
      "-₹120.00",
      "-₹120.00",
    ]);

    const netRow = month.getByRole("row").filter({ hasText: "Amazon-reported net proceeds" });
    await expect(netRow.getByRole("cell")).toHaveText([
      /Amazon-reported net proceeds/,
      "₹850.25",
      "₹1,500.00",
      "₹2,350.25",
    ]);
    // Fetched at 1 Dec 2026 00:00 UTC, shown in India time.
    await expect(month).toContainText("Last updated 1 Dec 2026, 5:30 am");

    const trends = page.getByRole("region", { name: "Monthly trends" });
    await expect(trends.getByText("Sales growth")).toBeVisible();
    await expect(trends.getByText("Category-wise fee breakdown (November 2026)")).toBeVisible();
  });

  test("shows Amazon's latest balances with overview cards and expandable breakdown", async ({
    page,
  }) => {
    await page.goto("/finance-summary");
    const section = page.getByRole("region", { name: "Balances" });
    // Fetched at 1 Dec 2026 04:00 UTC, shown in India time.
    await expect(section).toContainText("As of 1 December 2026. Last updated 1 Dec 2026, 9:30 am.");
    await expect(section.getByText("Total account balance")).toBeVisible();
    await expect(section.getByText("₹1,250.75")).toBeVisible();
    await expect(section.getByText("Available balance")).toBeVisible();
    await expect(section.getByText("₹1,000.50")).toBeVisible();
    await expect(section.getByText("Reserved balance")).toBeVisible();
    await expect(section.getByText("₹250.25")).toBeVisible();
    await expect(section.getByText("Deferred balance")).toBeVisible();
    await expect(section.getByText("₹200.25")).toBeVisible();

    await section.getByText("Detailed balance breakdown").click();
    const table = section.getByRole("table");
    await expect(table.getByRole("columnheader", { name: "COD fees" })).toBeVisible();
    await expect(
      table.getByRole("columnheader", { name: "Electronic transactions" }),
    ).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "Standard Orders" })).toBeVisible();
    await expect(table.getByRole("columnheader", { name: "Total" })).toBeVisible();
  });

  test("a month with no stored summary shows the empty state", async ({ page }) => {
    const response = await page.goto("/finance-summary?month=2026-10");
    expect(response?.status()).toBe(200);
    await expect(page.getByText("Not synced yet", { exact: true })).toBeVisible();
  });
});
