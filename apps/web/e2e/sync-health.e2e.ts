import { expect, test } from "@playwright/test";
import { signIn } from "./support/helpers";

test.describe("sync health (synthetic test fixtures)", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test("lists every sync job with its status as text, and the failed-order counts", async ({
    page,
  }) => {
    await page.goto("/");
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: "Sync health" })
      .click();
    await expect(page).toHaveURL(/\/sync-health$/);
    await expect(page.getByRole("heading", { level: 1, name: "Sync health" })).toBeVisible();

    // The E2E servers never run a sync, so every job has never run.
    const jobs = page.getByRole("region", { name: "Sync jobs" });
    for (const job of [
      "Orders",
      "Finances",
      "Monthly summary",
      "Balances",
      "Returns",
      "Listings",
    ]) {
      const row = jobs
        .getByRole("row")
        .filter({ has: page.getByRole("cell", { name: job, exact: true }) });
      await expect(row).toContainText("Never run");
    }
    // The seed records one quarantined and one retrying synthetic order.
    await expect(jobs).toContainText(
      "Orders that failed to save: 1 waiting for a retry, 1 quarantined.",
    );
  });
});
