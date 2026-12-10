import { expect, test } from "@playwright/test";
import { expandLedger, signIn } from "./support/helpers";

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

  test("order detail shows one profit waterfall, the items and costs table, and a collapsed ledger", async ({
    page,
  }) => {
    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000002-2222222" }).click();
    const main = page.getByRole("main");

    // Profit: one waterfall in calculation order; a missing seller input keeps profit null.
    const profit = main.getByRole("region", { name: "Financial summary" });
    for (const label of [
      "Customer paid (product charges + tax)",
      "Amazon fees",
      "COGS",
      "GST on costs",
    ]) {
      await expect(profit.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(profit.getByText(/^Amazon settlement/)).toBeVisible();
    await expect(profit).toContainText("₹783.76");
    await expect(profit).toContainText("COGS not set");
    await expect(profit).not.toContainText("Amazon net:");

    // Items and costs: the Finances ProductContext has no ASIN, so the row is flagged and one
    // summary alert says so.
    const items = main.getByRole("region", { name: "Product information" });
    await expect(items).toContainText("KURTI-RD-L");
    await expect(items.getByText("ASIN missing in Finances").first()).toBeVisible();
    await expect(items.getByText(/^Finances: /).first()).toBeVisible();
    await expect(items.getByRole("alert")).toHaveCount(1);

    // Returned order: costs count only once the seller marks them.
    await expect(items).toContainText("Not marked. Profit is not calculated until you mark it.");
    await Promise.all([
      page.waitForResponse((res) => res.url().endsWith("/api/order-cost-treatment")),
      items.getByRole("button", { name: "Lost", exact: true }).click(),
    ]);
    await expect(items).toContainText("Marked lost");
    await Promise.all([
      page.waitForResponse((res) => res.url().endsWith("/api/order-cost-treatment")),
      items.getByRole("button", { name: "Clear mark", exact: true }).click(),
    ]);
    await expect(items).toContainText("Not marked.");

    // Ledger: one accordion per transaction in Finance ledger, item lines grouped by SKU.
    const ledger = main.getByRole("region", { name: "Finance ledger" });
    await expect(ledger.getByText("SyntheticUnknownCharge")).toBeHidden();
    await expandLedger(ledger);
    // Sale and refund totals appear once each in the ledger; their net once, in Financial summary.
    await expect(ledger).toContainText("₹1,634.16");
    await expect(ledger).toContainText("-₹850.40");
    await expect(ledger).not.toContainText("₹783.76");
    await expect(ledger).toContainText("SyntheticUnknownCharge");
    await expect(ledger).toContainText("OurPricePrincipal");
    await expect(ledger.getByText("KURTI-RD-L", { exact: true }).first()).toBeVisible();
    await expect(ledger.getByText(/^(Reconciled|Does not reconcile)$/).first()).toBeVisible();
    await expect(ledger).not.toContainText("Item 1 breakdowns");
  });

  test("profit is GST-correct: net GST payable shown, TCS added back (golden W1)", async ({
    page,
  }) => {
    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000010-1010101" }).click();
    const main = page.getByRole("main");
    const profit = main.getByRole("region", { name: "Financial summary" });
    const items = main.getByRole("region", { name: "Product information" });
    const sku = "STOLE-BG-OS";
    // Only this test costs STOLE-BG-OS: the first saved cost version applies to this earlier order,
    // so a later edit (the inclusive W2 case) cannot change it here; UT-03 covers W2.
    await items.getByRole("button", { name: `Edit costs for ${sku}` }).click();
    await items.getByLabel(`COGS for ${sku}`).fill("245.76");
    await items.getByLabel(`Packing for ${sku}`).fill("0");
    await items.getByLabel(`GST % for ${sku}`).fill("18");
    await items.getByLabel(`GST mode for ${sku}`).click();
    await page.getByRole("option", { name: "Exclusive" }).click();
    await Promise.all([
      page.waitForResponse(
        (res) => res.url().endsWith("/api/sku-costs") && res.request().method() === "POST",
      ),
      items.getByRole("button", { name: `Save costs for ${sku}` }).click(),
    ]);
    await page.reload();

    // W1: qty 2 at 245.76 exclusive 18%. Net GST 12173 - 2214 - 8847 = 11.12; the deferred
    // estimate is 649.48 - 491.52 - 88.47 - 11.12 + 3.38 (TCS) = 61.75.
    await expect(profit).toContainText("₹649.48");
    await expect(profit.getByText("Net GST payable", { exact: true }).first()).toBeVisible();
    await expect(profit).toContainText("-₹11.12");
    await expect(profit.getByText("TCS added back (claimable)", { exact: true })).toBeVisible();
    await expect(profit).toContainText("Estimate: settlement deferred until delivery");
    await expect(profit).toContainText("₹61.75");
  });

  test("a network failure while saving re-enables the buttons and says why", async ({ page }) => {
    const message = "Could not reach the server. Check your connection and try again.";
    await page.route("**/api/order-cost-treatment", (route) => route.abort("failed"));
    await page.route("**/api/sku-costs", (route) => route.abort("failed"));

    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000002-2222222" }).click();
    const items = page.getByRole("main").getByRole("region", { name: "Product information" });
    const lost = items.getByRole("button", { name: "Lost", exact: true });
    await lost.click();
    await expect(page.getByText(message)).toBeVisible();
    await expect(lost).toBeEnabled();
    await expect(items).toContainText("Not marked.");

    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000001-1111111" }).click();
    await items.getByRole("button", { name: "Edit costs for KURTI-BL-M" }).click();
    await items.getByLabel("COGS for KURTI-BL-M").fill("250");
    const save = items.getByRole("button", { name: "Save costs for KURTI-BL-M" });
    await save.click();
    await expect(items.getByText(message)).toBeVisible();
    await expect(save).toBeEnabled();
  });

  test("a backdated COGS applies to an earlier order without replacing the current cost", async ({
    page,
  }) => {
    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000005-5555555" }).click();
    const main = page.getByRole("main");
    const profit = main.getByRole("region", { name: "Financial summary" });
    const items = main.getByRole("region", { name: "Product information" });
    // Only this test costs KURTI-GR-S (qty 1, bought 2026-11-22).
    const sku = "KURTI-GR-S";
    const save = async (cogs: string) => {
      await items.getByRole("button", { name: `Edit costs for ${sku}` }).click();
      await items.getByLabel(`COGS for ${sku}`).fill(cogs);
      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().endsWith("/api/sku-costs") &&
            res.request().method() === "POST" &&
            res.status() === 200,
        ),
        items.getByRole("button", { name: `Save costs for ${sku}` }).click(),
      ]);
      await page.reload();
    };

    // Saved today: the order predates every version, so it falls back to this first one.
    await save("100");
    await expect(profit).toContainText("-₹100.00");
    // Backdated before the order: it becomes the version in force on the purchase date.
    await items.getByRole("button", { name: `Edit costs for ${sku}` }).click();
    await items.getByLabel(`COGS for ${sku}`).fill("40");
    await items.getByLabel(`Effective from for ${sku}`).fill("2026-11-01");
    const [request] = await Promise.all([
      page.waitForRequest((req) => req.url().endsWith("/api/sku-costs") && req.method() === "POST"),
      items.getByRole("button", { name: `Save costs for ${sku}` }).click(),
    ]);
    // The form always sends all four cost fields, so the saved version is exactly what was sent.
    expect(Object.keys(request.postDataJSON() as object)).toEqual(
      expect.arrayContaining(["cogs", "packaging", "gstRate", "gstMode", "effectiveFrom"]),
    );
    const toast = page.getByText(/^Saved from 1 Nov 2026/);
    await expect(toast).toContainText("COGS ₹40.00");
    await expect(toast).toHaveCSS("font-family", /^Geist,/);
    await expect(toast).toContainText("Today's cost is unchanged: COGS ₹100.00");
    // The form goes back to today's cost with the date cleared.
    await expect(items.getByLabel(`COGS for ${sku}`)).toHaveValue("100.00");
    await expect(items.getByLabel(`Effective from for ${sku}`)).toHaveValue("");
    await expect(profit).toContainText("-₹40.00");
    await expect(profit).not.toContainText("-₹100.00");

    // Saving again without a date keeps today's cost, not the backdated value.
    await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().endsWith("/api/sku-costs") &&
          res.request().method() === "POST" &&
          res.status() === 200,
      ),
      items.getByRole("button", { name: `Save costs for ${sku}` }).click(),
    ]);
    await page.goto("/sku-costs");
    const row = page.getByRole("row").filter({ hasText: sku });
    await expect(row.getByLabel(`COGS for ${sku}`)).toHaveValue("100.00");
  });

  test("order without finances: inputs start empty, save per SKU, and profit stays pending", async ({
    page,
  }) => {
    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000001-1111111" }).click();
    const main = page.getByRole("main");
    const profit = main.getByRole("region", { name: "Financial summary" });
    await expect(profit).toContainText("Pending: no Finances transactions synced yet");

    const items = main.getByRole("region", { name: "Product information" });
    await expect(items.getByText("No Finances transactions synced yet").first()).toBeVisible();
    // Flagged rows share one summary alert instead of one alert each.
    await expect(items.getByRole("alert")).toHaveCount(1);
    await expect(items).toContainText("COGS not set");
    const edit = items.getByRole("button", { name: "Edit costs for KURTI-BL-M" });
    await edit.click();
    await expect(edit).toHaveAttribute("aria-expanded", "true");
    await expect(items.getByLabel("COGS for KURTI-BL-M")).toHaveValue("");
    await expect(items.getByLabel("GST % for KURTI-BL-M")).toHaveValue("");

    await items.getByLabel("COGS for KURTI-BL-M").fill("250");
    await items.getByLabel("Packing for KURTI-BL-M").fill("20");
    await items.getByLabel("GST % for KURTI-BL-M").fill("5");
    await items.getByLabel("GST mode for KURTI-BL-M").click();
    await page.getByRole("option", { name: "Exclusive" }).click();
    await Promise.all([
      page.waitForResponse(
        (res) => res.url().endsWith("/api/sku-costs") && res.request().method() === "POST",
      ),
      items.getByRole("button", { name: "Save costs for KURTI-BL-M" }).click(),
    ]);

    await page.reload();
    await expect(items).not.toContainText("COGS not set");
    await expect(items).toContainText("₹250.00");
    await items.getByRole("button", { name: "Edit costs for KURTI-BL-M" }).click();
    await expect(items.getByLabel("COGS for KURTI-BL-M")).toHaveValue("250.00");
    // qty 1: COGS 250.00, packing 20.00, GST 5% exclusive of 270.00 = 13.50, shown as costs.
    await expect(profit).toContainText("-₹250.00");
    await expect(profit).toContainText("-₹13.50");
    await expect(profit).toContainText("Pending finances");
  });

  test("SKU Costs page validates inputs, persists across reload, and leaves Finance unchanged", async ({
    page,
  }) => {
    await page.goto("/finance");
    const metrics = page.getByRole("region", { name: "Finance metrics" });
    const financeBefore = await metrics.innerText();

    await page.goto("/sku-costs");
    await expect(
      page.getByRole("heading", { level: 1, name: "SKU Cost Management" }),
    ).toBeVisible();

    // Invalid input (3 decimal places) shows inline validation error without crashing.
    const kurtiRow = page.getByRole("row").filter({ hasText: "KURTI-RD-L" });
    await kurtiRow.getByLabel("COGS for KURTI-RD-L").fill("300.123");
    await kurtiRow.getByRole("button", { name: "Save" }).click();
    await expect(kurtiRow.getByRole("alert")).toContainText("at most 2 decimal places");

    // STOLE-BG-OS is costed only by the GST profit test, whose golden figures need its first version.
    const entries: [string, string, string][] = [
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

    // The costs apply on the order page. The returns report has 1 of the 2 units back, so costs
    // wait for the seller's mark on that item.
    await page.goto("/orders");
    await page.getByRole("link", { name: "408-1000002-2222222" }).click();
    const main = page.getByRole("main");
    const profit = main.getByRole("region", { name: "Financial summary" });
    const items = main.getByRole("region", { name: "Product information" });
    await expect(items).toContainText("₹300.00");
    await expect(items).toContainText("Returned: 1 of 2 (from the returns report)");
    await expect(profit).not.toContainText("₹600.00");

    // Lost: the kept unit and the lost returned unit are charged: COGS 2 × 300, packing 2 × 25.
    await Promise.all([
      page.waitForResponse((res) => res.url().endsWith("/api/order-cost-treatment")),
      items.getByRole("button", { name: "Mark KURTI-RD-L returned units lost" }).click(),
    ]);
    await expect(profit).toContainText("-₹600.00");
    await expect(profit).toContainText("-₹50.00");
    await expect(profit).toContainText("GST % not set");

    // Recovered: only the kept unit is charged.
    await Promise.all([
      page.waitForResponse((res) => res.url().endsWith("/api/order-cost-treatment")),
      items.getByRole("button", { name: "Mark KURTI-RD-L returned units recovered" }).click(),
    ]);
    await expect(profit).toContainText("-₹300.00");
    await expect(profit).toContainText("-₹25.00");
    await Promise.all([
      page.waitForResponse((res) => res.url().endsWith("/api/order-cost-treatment")),
      items.getByRole("button", { name: "Clear the mark for KURTI-RD-L" }).click(),
    ]);
    await expect(profit).not.toContainText("-₹300.00");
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

  test("SKU Costs row edits are not overwritten by stale values after a bulk save", async ({
    page,
  }) => {
    await page.goto("/sku-costs");
    const table = page.getByRole("region", { name: "SKU costs" });
    // Only this test costs DUPATTA-YL-OS.
    const sku = "DUPATTA-YL-OS";
    const row = table.getByRole("row").filter({ hasText: sku });
    const saveRow = () =>
      Promise.all([
        page.waitForResponse(
          (res) => res.url().endsWith("/api/sku-costs") && res.request().method() === "POST",
        ),
        row.getByRole("button", { name: "Save" }).click(),
      ]);
    const applyBulk = () =>
      Promise.all([
        page.waitForResponse((res) => res.url().endsWith("/api/sku-costs/bulk")),
        page.getByRole("button", { name: "Apply to 1 selected" }).click(),
      ]);

    await row.getByLabel(`COGS for ${sku}`).fill("50");
    await row.getByLabel(`Packing for ${sku}`).fill("5");
    await saveRow();

    // A bulk save changes packing; the row shows it instead of the value typed earlier.
    await table.getByLabel(`Select ${sku}`).check();
    await page.getByLabel("Packing (₹)", { exact: true }).fill("9");
    await applyBulk();
    await expect(row.getByLabel(`Packing for ${sku}`)).toHaveValue("9.00");

    // An unsaved edit keeps the typed field, while untouched fields follow a bulk save.
    await row.getByLabel(`COGS for ${sku}`).fill("60");
    await table.getByLabel(`Select ${sku}`).check();
    await page.getByLabel("Packing (₹)", { exact: true }).fill("8");
    await applyBulk();
    await expect(row.getByLabel(`Packing for ${sku}`)).toHaveValue("8.00");
    await expect(row.getByLabel(`COGS for ${sku}`)).toHaveValue("60");

    // Saving the row keeps the bulk packing, not the value shown before the bulk save.
    await saveRow();
    await page.reload();
    await expect(row.getByLabel(`COGS for ${sku}`)).toHaveValue("60.00");
    await expect(row.getByLabel(`Packing for ${sku}`)).toHaveValue("8.00");

    // A dated bulk save says today's cost changes only where no later price exists.
    await table.getByLabel(`Select ${sku}`).check();
    await page.getByLabel("Packing (₹)", { exact: true }).fill("7");
    await page.getByLabel("Effective from", { exact: true }).fill("2026-11-01");
    await applyBulk();
    await expect(
      page.getByText(
        "Rows with an effective date change today's cost only where no later price exists.",
        { exact: false },
      ),
    ).toBeVisible();
    await expect(row.getByLabel(`Packing for ${sku}`)).toHaveValue("8.00");
  });
});
