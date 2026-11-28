import { expect, test } from "@playwright/test";
import { signIn } from "./support/helpers";

test.describe("finance, SKU costs, and profit (synthetic test fixtures)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });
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
    // Finance is Amazon data only: no SKU cost or profit columns, card or tabs.
    for (const name of ["COGS", "Packaging", "GST", "Total cost", "Net profit"]) {
      await expect(table.getByRole("columnheader", { name, exact: true })).toHaveCount(0);
    }
    await expect(metrics.getByText("Net profit", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("tab")).toHaveCount(0);
    await expect(page.getByRole("option", { name: "Missing SKU costs" })).toHaveCount(0);

    const rowPartial = page.getByRole("row").filter({ hasText: "408-1000002-2222222" });
    await expect(rowPartial).toContainText("Deferred");
    await expect(rowPartial).toContainText("₹719.49");
    await expect(rowPartial).toContainText("-₹5.00");
    await expect(rowPartial).toContainText("₹783.76");
    await expect(rowPartial).toContainText("Not yet released");
    await expect(rowPartial).not.toContainText("COGS not set");

    const rowCancelled = page.getByRole("row").filter({ hasText: "408-1000004-4444444" });
    await expect(rowCancelled).toContainText("Not applicable");
    await expect(rowCancelled).not.toContainText("₹0.00");

    await expect(page.getByText("Unclassified breakdown lines")).toBeVisible();
    await expect(page.getByText("SyntheticUnknownCharge")).toBeVisible();
  });

  test("order detail shows Amazon money lines, a separate items and costs panel, and profit terms", async ({
    page,
  }) => {
    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000002-2222222" }).click();
    const main = page.getByRole("main");

    // Finances: money lines only, nested as returned, with reconciliation. No SKU shown.
    const finances = main.getByRole("region", { name: "Finances" });
    await expect(finances).toContainText("₹783.76");
    await expect(finances).toContainText("SyntheticUnknownCharge");
    await expect(finances).toContainText("OurPricePrincipal");
    await expect(finances).toContainText("Reconciliation: item breakdowns − Amazon total");
    await expect(finances).not.toContainText("KURTI-RD-L");

    // Sale and refund are separate rows; deferred finances give no profit.
    const profit = main.getByRole("region", { name: "Profit" });
    await expect(profit).toContainText("Amazon net: Shipment");
    await expect(profit).toContainText("Amazon net: Refund");
    // A missing seller input is reported before the (deferred) finance state.
    await expect(profit).toContainText("COGS not set");
    await expect(profit).not.toContainText("Amazon lines not linked to a SKU");

    // Panel: the synthetic Finances ProductContext has no ASIN, so it is flagged.
    const panel = main.getByRole("complementary", { name: "Items and your costs" });
    await expect(panel).toContainText("KURTI-RD-L");
    await expect(panel).toContainText("ASIN (Finances API)");
    await expect(panel.getByText("ASIN missing in Finances").first()).toBeVisible();

    // Returned order: costs count only once the seller marks them.
    await expect(panel).toContainText("Not marked. Profit is not calculated until you mark it.");
    await Promise.all([
      page.waitForResponse((res) => res.url().endsWith("/api/order-cost-treatment")),
      panel.getByRole("button", { name: "Lost" }).click(),
    ]);
    await expect(panel).toContainText("Marked lost");
    await Promise.all([
      page.waitForResponse((res) => res.url().endsWith("/api/order-cost-treatment")),
      panel.getByRole("button", { name: "Clear mark" }).click(),
    ]);
    await expect(panel).toContainText("Not marked.");
  });

  test("a network failure while saving re-enables the buttons and says why", async ({ page }) => {
    const message = "Could not reach the server. Check your connection and try again.";
    await page.route("**/api/order-cost-treatment", (route) => route.abort("failed"));
    await page.route("**/api/sku-costs", (route) => route.abort("failed"));

    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000002-2222222" }).click();
    const panel = page
      .getByRole("main")
      .getByRole("complementary", { name: "Items and your costs" });
    const lost = panel.getByRole("button", { name: "Lost" });
    await lost.click();
    await expect(page.getByText(message)).toBeVisible();
    await expect(lost).toBeEnabled();
    await expect(panel).toContainText("Not marked.");

    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000001-1111111" }).click();
    await panel.getByLabel("COGS for KURTI-BL-M").fill("250");
    const save = panel.getByRole("button", { name: "Save costs for KURTI-BL-M" });
    await save.click();
    await expect(panel.getByText(message)).toBeVisible();
    await expect(save).toBeEnabled();
  });

  test("order without finances: inputs start empty, save per SKU, and profit stays pending", async ({
    page,
  }) => {
    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000001-1111111" }).click();
    const main = page.getByRole("main");
    await expect(main).toContainText("No financial transactions posted yet");

    const panel = main.getByRole("complementary", { name: "Items and your costs" });
    await expect(panel.getByText("No Finances transactions synced yet").first()).toBeVisible();
    // Static item flags are plain text, not alerts announced on page load.
    await expect(panel.getByRole("alert")).toHaveCount(0);
    await expect(panel).toContainText("COGS not set");
    await expect(panel.getByLabel("COGS for KURTI-BL-M")).toHaveValue("");
    await expect(panel.getByLabel("GST % for KURTI-BL-M")).toHaveValue("");

    await panel.getByLabel("COGS for KURTI-BL-M").fill("250");
    await panel.getByLabel("Packing for KURTI-BL-M").fill("20");
    await panel.getByLabel("GST % for KURTI-BL-M").fill("5");
    await panel.getByLabel("GST mode for KURTI-BL-M").click();
    await page.getByRole("option", { name: "Exclusive" }).click();
    await Promise.all([
      page.waitForResponse(
        (res) => res.url().endsWith("/api/sku-costs") && res.request().method() === "POST",
      ),
      panel.getByRole("button", { name: "Save costs for KURTI-BL-M" }).click(),
    ]);

    await page.reload();
    await expect(panel.getByLabel("COGS for KURTI-BL-M")).toHaveValue("250.00");
    await expect(panel).not.toContainText("COGS not set");
    const profit = main.getByRole("region", { name: "Profit" });
    // qty 1: COGS 250.00, packing 20.00, GST 5% exclusive of 270.00 = 13.50.
    await expect(profit).toContainText("₹250.00");
    await expect(profit).toContainText("₹13.50");
    await expect(profit).toContainText("Pending finances");
  });

  test("SKU Costs page validates inputs, persists across reload, and leaves Finance unchanged", async ({
    page,
  }) => {
    await page.goto("/finance");
    const metrics = page.getByRole("region", { name: "Finance metrics" });
    const financeBefore = await metrics.innerText();

    await page.goto("/sku-costs");
    await expect(page.getByRole("heading", { level: 1, name: "SKU Costs" })).toBeVisible();

    // Invalid input (3 decimal places) shows inline validation error without crashing.
    const kurtiRow = page.getByRole("row").filter({ hasText: "KURTI-RD-L" });
    await kurtiRow.getByLabel("COGS for KURTI-RD-L").fill("300.123");
    await kurtiRow.getByRole("button", { name: "Save" }).click();
    await expect(kurtiRow.getByRole("alert")).toContainText("at most 2 decimal places");

    const entries: [string, string, string][] = [
      ["STOLE-BG-OS", "150", "20"],
      ["KURTI-RD-L", "300", "25"],
      ["SAREE-SLK-MR", "800", "50"],
    ];
    for (const [sku, cogs, packaging] of entries) {
      const row = page.getByRole("row").filter({ hasText: sku });
      await row.getByLabel(`COGS for ${sku}`).fill(cogs);
      await row.getByLabel(`Packing for ${sku}`).fill(packaging);
      await Promise.all([
        page.waitForResponse(
          (res) => res.url().endsWith("/api/sku-costs") && res.request().method() === "POST",
        ),
        row.getByRole("button", { name: "Save" }).click(),
      ]);
    }

    // Saved values survive a full reload of the SKU Costs page.
    await page.reload();
    await expect(page.getByLabel("COGS for KURTI-RD-L")).toHaveValue("300.00");
    await expect(page.getByLabel("Packing for KURTI-RD-L")).toHaveValue("25.00");

    // Finance (Amazon data) is unchanged by SKU cost edits.
    await page.goto("/finance");
    await expect(page.getByRole("heading", { level: 1, name: "Finance" })).toBeVisible();
    expect(await metrics.innerText()).toBe(financeBefore);

    // The costs apply on the order page: COGS 2 × 300 = 600.00, packing 2 × 25 = 50.00.
    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000002-2222222" }).click();
    const profit = page.getByRole("main").getByRole("region", { name: "Profit" });
    await expect(profit).toContainText("₹600.00");
    await expect(profit).toContainText("₹50.00");
    await expect(profit).toContainText("GST % not set");
  });

  test("SKU Costs lists Amazon SKUs with flags, and supports search, filter, bulk edit and CSV import", async ({
    page,
  }) => {
    await page.goto("/sku-costs");
    const table = page.getByRole("region", { name: "SKU costs" });

    // No listings sync has run (mock mode): order SKUs are listed and flagged, never invented.
    const palazzo = table.getByRole("row").filter({ hasText: "PALAZZO-NV-M" });
    await expect(palazzo).toContainText("Orders API");
    await expect(palazzo).toContainText("Listings not synced yet");
    await expect(palazzo).toContainText("Not available");
    await expect(palazzo.getByLabel("COGS for PALAZZO-NV-M")).toHaveValue("");
    await expect(palazzo.getByLabel("GST mode for PALAZZO-NV-M")).toHaveValue("");
    await expect(page.getByText("last successful listings sync never")).toBeVisible();

    // Search narrows the list by SKU.
    await page.getByLabel("Search").fill("lehenga");
    await expect(table.getByRole("row")).toHaveCount(2);
    await page.getByLabel("Search").fill("");

    // Bulk edit: set GST for two selected SKUs; other fields stay unchanged (empty).
    await table.getByLabel("Select PALAZZO-NV-M").check();
    await table.getByLabel("Select LEHENGA-PK-M").check();
    await page.getByLabel("GST %", { exact: true }).fill("12");
    await page.getByLabel("GST mode", { exact: true }).selectOption("exclusive");
    await Promise.all([
      page.waitForResponse((res) => res.url().endsWith("/api/sku-costs/bulk")),
      page.getByRole("button", { name: "Apply to 2 selected" }).click(),
    ]);
    await expect(palazzo.getByLabel("GST % for PALAZZO-NV-M")).toHaveValue("12.00");
    await expect(palazzo.getByLabel("GST mode for PALAZZO-NV-M")).toHaveValue("exclusive");
    await expect(palazzo.getByLabel("COGS for PALAZZO-NV-M")).toHaveValue("");

    // CSV import with an unknown SKU saves nothing and lists the problem.
    const csvInput = page.getByLabel("Import CSV");
    await Promise.all([
      page.waitForResponse((res) => res.url().endsWith("/api/sku-costs/bulk")),
      csvInput.setInputFiles({
        name: "costs.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("sku,cogs,packing\nPALAZZO-NV-M,400,30\nNOT-AN-AMAZON-SKU,1,1\n"),
      }),
    ]);
    await expect(page.getByRole("alert").filter({ hasText: "NOT-AN-AMAZON-SKU" })).toBeVisible();
    await expect(palazzo.getByLabel("COGS for PALAZZO-NV-M")).toHaveValue("");

    // A valid CSV saves; GST values from the bulk edit are left unchanged.
    await Promise.all([
      page.waitForResponse((res) => res.url().endsWith("/api/sku-costs/bulk")),
      csvInput.setInputFiles({
        name: "costs.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("sku,cogs,packing\nPALAZZO-NV-M,400,30\n"),
      }),
    ]);
    await page.reload();
    await expect(palazzo.getByLabel("COGS for PALAZZO-NV-M")).toHaveValue("400.00");
    await expect(palazzo.getByLabel("Packing for PALAZZO-NV-M")).toHaveValue("30.00");
    await expect(palazzo.getByLabel("GST % for PALAZZO-NV-M")).toHaveValue("12.00");

    // "Cost not set" hides PALAZZO (all four inputs set) and keeps LEHENGA (COGS not set).
    await page.getByLabel("Show", { exact: true }).selectOption("not_set");
    await expect(table.getByRole("row").filter({ hasText: "PALAZZO-NV-M" })).toHaveCount(0);
    await expect(table.getByRole("row").filter({ hasText: "LEHENGA-PK-M" })).toHaveCount(1);
  });
});
