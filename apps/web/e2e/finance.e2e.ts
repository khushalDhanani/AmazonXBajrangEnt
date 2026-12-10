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
    await expect(metrics).toContainText("Deferred amount");
    await expect(metrics).toContainText("₹1,376.60");
    await expect(metrics).toContainText("Amazon, not yet released, 3 order(s)");
    await expect(metrics).toContainText("No posted orders yet");
    await expect(metrics).not.toContainText("-₹258.42");
    await expect(metrics).toContainText("Not available");
    // 12 orders - 2 cancelled - 3 settled = 7 pending.
    await expect(page.getByText("Pending finances: 7")).toBeVisible();

    // Finance navigation structure (Overview active; future sections disabled as Soon).
    const financeNav = page.getByRole("navigation", { name: "Finance sections" });
    await expect(financeNav.getByRole("link", { name: "Overview" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    for (const label of ["Settlements", "Transactions", "Fee Analysis", "Reconciliation"]) {
      await expect(financeNav.getByText(label)).toBeVisible();
    }

    // Finance overview has no order-level table, no SKU cost/profit columns, and no tabs.
    await expect(page.getByRole("table")).toHaveCount(0);
    await expect(metrics.getByText("Net profit", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("tab")).toHaveCount(0);

    await expect(page.getByRole("region", { name: "Financial breakdown" })).toBeVisible();
    await expect(page.getByText("Unclassified breakdown lines")).toHaveCount(0);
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
    await expect(row).toContainText("₹100.00");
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
    await kurtiRow.getByRole("button", { name: "Edit costs for KURTI-RD-L" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("COGS for KURTI-RD-L").fill("300.123");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog.getByRole("alert")).toContainText("at most 2 decimal places");
    await dialog.getByRole("button", { name: "Cancel" }).click();

    // STOLE-BG-OS is costed only by the GST profit test, whose golden figures need its first version.
    const entries: [string, string, string][] = [
      ["KURTI-RD-L", "300", "25"],
      ["SAREE-SLK-MR", "800", "50"],
    ];
    for (const [sku, cogs, packaging] of entries) {
      const row = page.getByRole("row").filter({ hasText: sku });
      await row.getByRole("button", { name: `Edit costs for ${sku}` }).click();
      const sheet = page.getByRole("dialog");
      await sheet.getByLabel(`COGS for ${sku}`).fill(cogs);
      await sheet.getByLabel(`Packing for ${sku}`).fill(packaging);
      await Promise.all([
        page.waitForResponse(
          (res) => res.url().endsWith("/api/sku-costs") && res.request().method() === "POST",
        ),
        sheet.getByRole("button", { name: "Save" }).click(),
      ]);
    }

    // Saved values survive a full reload of the SKU Costs page.
    await page.reload();
    await expect(page.getByRole("row").filter({ hasText: "KURTI-RD-L" })).toContainText("₹300.00");
    await expect(page.getByRole("row").filter({ hasText: "KURTI-RD-L" })).toContainText("₹25.00");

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
    await expect(palazzo).toContainText("Multiple missing fields");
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
    await page.getByRole("button", { name: "Apply changes" }).click();
    await Promise.all([
      page.waitForResponse((res) => res.url().endsWith("/api/sku-costs/bulk")),
      page.getByRole("button", { name: "Confirm & Apply" }).click(),
    ]);
    await expect(palazzo).toContainText("12.00%");
    await expect(palazzo).toContainText("Exclusive");

    // CSV import with an unknown SKU saves nothing and lists the problem.
    await page.getByRole("button", { name: "Import CSV" }).click();
    const importDialog = page.getByRole("dialog");
    const csvInput = importDialog.getByLabel("Step 2: Upload CSV file");
    await csvInput.setInputFiles({
      name: "costs.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("sku,cogs,packing\nPALAZZO-NV-M,400,30\nNOT-AN-AMAZON-SKU,1,1\n"),
    });
    await expect(
      importDialog.getByRole("alert").filter({ hasText: "NOT-AN-AMAZON-SKU" }),
    ).toBeVisible();
    await importDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(palazzo).not.toContainText("₹400.00");

    // A valid CSV saves; GST values from the bulk edit are left unchanged.
    await page.getByRole("button", { name: "Import CSV" }).click();
    await importDialog.getByLabel("Step 2: Upload CSV file").setInputFiles({
      name: "costs.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("sku,cogs,packing\nPALAZZO-NV-M,400,30\n"),
    });
    await Promise.all([
      page.waitForResponse((res) => res.url().endsWith("/api/sku-costs/bulk")),
      importDialog.getByRole("button", { name: "Confirm import (1)" }).click(),
    ]);
    await importDialog.getByRole("button", { name: "Close" }).first().click();
    await page.reload();
    await expect(palazzo).toContainText("₹400.00");
    await expect(palazzo).toContainText("₹30.00");
    await expect(palazzo).toContainText("12.00%");
    await expect(palazzo).toContainText("Complete");

    // "Cost not set" hides PALAZZO (all four inputs set) and keeps LEHENGA (COGS not set).
    await page.getByLabel("Show", { exact: true }).selectOption("not_set");
    await expect(table.getByRole("row").filter({ hasText: "PALAZZO-NV-M" })).toHaveCount(0);
    await expect(table.getByRole("row").filter({ hasText: "LEHENGA-PK-M" })).toHaveCount(1);
  });

  test("SKU Costs drawer edits, shows history, and dated bulk saves keep today's cost when newer exists", async ({
    page,
  }) => {
    await page.goto("/sku-costs");
    const table = page.getByRole("region", { name: "SKU costs" });
    // Only this test costs DUPATTA-YL-OS.
    const sku = "DUPATTA-YL-OS";
    const row = table.getByRole("row").filter({ hasText: sku });
    const applyBulk = async () => {
      await page.getByRole("button", { name: "Apply changes" }).click();
      await Promise.all([
        page.waitForResponse((res) => res.url().endsWith("/api/sku-costs/bulk")),
        page.getByRole("button", { name: "Confirm & Apply" }).click(),
      ]);
    };

    await row.getByRole("button", { name: `Edit costs for ${sku}` }).click();
    const sheet = page.getByRole("dialog");
    await sheet.getByLabel(`COGS for ${sku}`).fill("50");
    await sheet.getByLabel(`Packing for ${sku}`).fill("5");
    await Promise.all([
      page.waitForResponse(
        (res) => res.url().endsWith("/api/sku-costs") && res.request().method() === "POST",
      ),
      sheet.getByRole("button", { name: "Save" }).click(),
    ]);
    await expect(row).toContainText("₹50.00");
    await expect(row).toContainText("₹5.00");

    // A bulk save changes packing; the row shows it.
    await table.getByLabel(`Select ${sku}`).check();
    await page.getByLabel("Packing (₹)", { exact: true }).fill("8");
    await applyBulk();
    await expect(row).toContainText("₹8.00");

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
    await expect(row).toContainText("₹8.00");
  });

  test("SKU Costs renders cleanly without horizontal overflow across desktop and mobile viewports", async ({
    page,
  }) => {
    await page.goto("/sku-costs");
    for (const width of [1920, 1440, 1366, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(page.getByRole("region", { name: "SKU cost overview" })).toBeVisible();
      await expect(page.getByRole("region", { name: "SKU costs" })).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow, `horizontal overflow at ${width}px`).toBe(false);
    }
  });

  test("Finance Settlements page navigates from Finance Overview and shows unavailable settlement states honestly", async ({
    page,
  }) => {
    await page.goto("/finance");
    const nav = page.getByRole("navigation", { name: "Finance sections" });
    await expect(nav.getByRole("link", { name: "Overview" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await nav.getByRole("link", { name: "Settlements" }).click();

    await expect(page).toHaveURL(/\/finance\/settlements$/);
    await expect(nav.getByRole("link", { name: "Settlements" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByRole("tab")).toHaveCount(0);

    const summary = page.getByRole("region", { name: "Settlement summary" });
    await expect(summary).toBeVisible();
    await expect(summary).toContainText("Total settlement amount");
    await expect(summary).toContainText("Paid / disbursed amount");
    await expect(summary).toContainText("Pending settlement amount");
    await expect(summary).toContainText("Deferred amount");
    await expect(summary).toContainText("Total settlement count");
    await expect(summary).toContainText("Not available");

    // Seeded fixtures carry SETTLEMENT_ID "00000000001" (net ₹1,376.60 across 6 transactions).
    const row = page.getByRole("row").filter({ hasText: "00000000001" });
    await expect(row).toBeVisible();
    await expect(row).toContainText("₹5,009.19");
    await expect(row).toContainText("-₹3,632.59");
    await expect(row).toContainText("₹1,376.60");
    await expect(row).toContainText("Deferred");

    // Drill-down into settlement detail reconciles credits, deductions, and underlying transactions.
    await row.getByRole("link", { name: "View breakdown" }).click();
    await expect(page).toHaveURL(/\/finance\/settlements\/00000000001$/);
    await expect(page.getByRole("heading", { level: 1, name: /00000000001/ })).toBeVisible();
    const totals = page.getByRole("region", { name: "Settlement totals" });
    await expect(totals).toContainText("₹5,009.19");
    await expect(totals).toContainText("-₹3,632.59");
    await expect(totals).toContainText("₹1,376.60");
    await expect(page.getByText("Underlying transactions")).toBeVisible();

    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow, `horizontal overflow at ${width}px`).toBe(false);
    }
  });

  test("Finance Transactions page navigates from Finance nav, filters transactions, and drills into breakdown lines", async ({
    page,
  }) => {
    await page.goto("/finance");
    const nav = page.getByRole("navigation", { name: "Finance sections" });
    await nav.getByRole("link", { name: "Transactions" }).click();

    await expect(page).toHaveURL(/\/finance\/transactions$/);
    await expect(nav.getByRole("link", { name: "Transactions" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByRole("tab")).toHaveCount(0);

    const summary = page.getByRole("region", { name: "Transactions summary" });
    await expect(summary).toBeVisible();
    await expect(summary).toContainText("Matching transactions");
    await expect(summary).toContainText("Net transaction total");

    const firstView = page.getByRole("link", { name: "View lines" }).first();
    await expect(firstView).toBeVisible();
    await firstView.click();
    await expect(page).toHaveURL(/\/finance\/transactions\/.+$/);
    await expect(page.getByText("Breakdown lines", { exact: true })).toBeVisible();

    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow, `horizontal overflow at ${width}px`).toBe(false);
    }
  });

  test("Finance Fee Analysis page navigates from Finance nav and shows fee types and SKU breakdown", async ({
    page,
  }) => {
    await page.goto("/finance");
    const nav = page.getByRole("navigation", { name: "Finance sections" });
    await nav.getByRole("link", { name: "Fee Analysis" }).click();

    await expect(page).toHaveURL(/\/finance\/fee-analysis$/);
    await expect(nav.getByRole("link", { name: "Fee Analysis" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByRole("tab")).toHaveCount(0);

    const summary = page.getByRole("region", { name: "Fee summary" });
    await expect(summary).toBeVisible();
    await expect(summary).toContainText("Total Amazon fees");
    await expect(summary).toContainText("Base marketplace fees");
    await expect(summary).toContainText("GST on Amazon fees");

    await expect(page.getByText("Fee breakdown by type", { exact: true })).toBeVisible();
    await expect(page.getByText("Fees by SKU", { exact: true })).toBeVisible();

    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow, `horizontal overflow at ${width}px`).toBe(false);
    }
  });

  test("Finance Reconciliation page navigates from Finance nav and shows coverage and integrity checks", async ({
    page,
  }) => {
    await page.goto("/finance");
    const nav = page.getByRole("navigation", { name: "Finance sections" });
    await nav.getByRole("link", { name: "Reconciliation" }).click();

    await expect(page).toHaveURL(/\/finance\/reconciliation$/);
    await expect(nav.getByRole("link", { name: "Reconciliation" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByRole("tab")).toHaveCount(0);

    const summary = page.getByRole("region", { name: "Reconciliation summary" });
    await expect(summary).toBeVisible();
    await expect(summary).toContainText("Orders with finances");
    await expect(summary).toContainText("Pending finances");
    await expect(summary).toContainText("Reconciled transactions");
    await expect(summary).toContainText("Breakdown discrepancies");

    await expect(page.getByText("Reconciliation checks", { exact: true })).toBeVisible();

    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow, `horizontal overflow at ${width}px`).toBe(false);
    }
  });
});
