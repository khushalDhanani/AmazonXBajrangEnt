import { expect, test } from "@playwright/test";

test.describe("finance, SKU costs, and profit (synthetic test fixtures)", () => {
  test("displays settlement breakdowns, Other / unclassified charges, and pending finances", async ({
    page,
  }) => {
    await page.goto("/finance");
    await expect(page.getByRole("heading", { level: 1, name: "Finance" })).toBeVisible();

    const metrics = page.getByRole("region", { name: "Finance metrics" });
    // All synthetic finance fixtures are DEFERRED: 649.48 + 783.76 - 56.64 = 1376.60 is shown as
    // deferred, never as posted settlement, fees or profit.
    await expect(metrics).toContainText("Deferred");
    await expect(metrics).toContainText("₹1,376.60");
    await expect(metrics).toContainText("Amazon, not yet released, 3 order(s)");
    await expect(metrics).toContainText("No posted orders yet");
    await expect(metrics).not.toContainText("-₹258.42");
    await expect(metrics).toContainText("Not available");
    // 12 orders - 2 cancelled - 3 settled = 7 pending.
    await expect(metrics.getByText("7", { exact: true })).toBeVisible();

    const table = page.getByRole("region", { name: "Orders and finance" });
    await expect(table.getByRole("columnheader", { name: "Promotions" })).toBeVisible();
    await expect(
      table.getByRole("columnheader", { name: "Amazon Finances API transactions" }),
    ).toBeVisible();
    await expect(
      table.getByRole("columnheader", {
        name: "Your SKU costs and derived profit (not Amazon data)",
      }),
    ).toBeVisible();

    const rowPartial = page.getByRole("row").filter({ hasText: "408-1000002-2222222" });
    await expect(rowPartial).toContainText("Deferred");
    await expect(rowPartial).toContainText("₹719.49");
    await expect(rowPartial).toContainText("-₹5.00");
    await expect(rowPartial).toContainText("₹783.76");
    await expect(rowPartial).toContainText("Not yet released");
    await expect(rowPartial).toContainText("Missing SKU cost");

    const rowCancelled = page.getByRole("row").filter({ hasText: "408-1000004-4444444" });
    await expect(rowCancelled).toContainText("Not applicable");
    await expect(rowCancelled).not.toContainText("₹0.00");

    await expect(page.getByText("Unclassified breakdown lines")).toBeVisible();
    await expect(page.getByText("SyntheticUnknownCharge")).toBeVisible();
  });

  test("order detail shows Finances & profit when settled and pending message when missing", async ({
    page,
  }) => {
    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000002-2222222" }).click();
    const main = page.getByRole("main");

    await expect(
      main.getByText("Finances & profit (Finances API v2024-06-19)", { exact: true }),
    ).toBeVisible();
    await expect(main).toContainText("₹783.76");
    await expect(main).toContainText("SyntheticUnknownCharge");
    await expect(main.getByRole("link", { name: "Enter SKU costs" })).toBeVisible();

    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000001-1111111" }).click();
    await expect(main).toContainText("No financial transactions posted yet");
  });

  test("entering SKU costs validates inputs, persists across reload, and shows costs separately from deferred finances", async ({
    page,
  }) => {
    await page.goto("/finance?tab=costs");
    await expect(page.getByRole("tab", { name: "SKU costs" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // Invalid input (3 decimal places) shows inline validation error without crashing.
    const kurtiRow = page.getByRole("row").filter({ hasText: "KURTI-RD-L" });
    await kurtiRow.getByLabel("COGS for KURTI-RD-L").fill("300.123");
    await kurtiRow.getByRole("button", { name: "Save" }).click();
    await expect(kurtiRow.getByRole("alert")).toContainText("at most 2 decimal places");

    // Save valid costs for all 3 settled orders' SKUs:
    // STOLE-BG-OS (qty 2): 150 + 20 = 340.00
    // KURTI-RD-L (qty 2): 300 + 25 = 650.00
    // SAREE-SLK-MR (qty 1): 800 + 50 = 850.00
    // Total cost = 1840.00, but the finances are deferred, so no net profit is derived.
    const entries: [string, string, string][] = [
      ["STOLE-BG-OS", "150", "20"],
      ["KURTI-RD-L", "300", "25"],
      ["SAREE-SLK-MR", "800", "50"],
    ];
    for (const [sku, cogs, packaging] of entries) {
      const row = page.getByRole("row").filter({ hasText: sku });
      await row.getByLabel(`COGS for ${sku}`).fill(cogs);
      await row.getByLabel(`Packaging for ${sku}`).fill(packaging);
      await Promise.all([
        page.waitForResponse(
          (res) => res.url().endsWith("/api/sku-costs") && res.request().method() === "POST",
        ),
        row.getByRole("button", { name: "Save" }).click(),
      ]);
    }

    await page.reload();
    const metrics = page.getByRole("region", { name: "Finance metrics" });
    await expect(metrics).not.toContainText("-₹463.40");

    await page.getByRole("tab", { name: "Orders and finance" }).click();
    const row2 = page.getByRole("row").filter({ hasText: "408-1000002-2222222" });
    // COGS 2 × 300 = 600.00, packaging 2 × 25 = 50.00, total 650.00.
    await expect(row2).toContainText("₹600.00");
    await expect(row2).toContainText("₹50.00");
    await expect(row2).toContainText("₹650.00");
    await expect(row2).toContainText("Deferred, not yet released");
    await expect(row2).not.toContainText("₹133.76");
  });
});
