import { expect, test } from "@playwright/test";
import { E2E_AUTH, sameOriginHeaders } from "./support/helpers";

test.describe("authentication and route protection", () => {
  test("redirects unauthenticated pages to /login and rejects unauthenticated API calls", async ({
    page,
  }) => {
    const health = await page.request.get("/api/health");
    expect(health.status()).toBe(200);

    for (const [endpoint, data] of [
      ["/api/order-cost-treatment", { amazonOrderId: "408-1000001-1111111", treatment: "lost" }],
      ["/api/sku-costs", { sku: "KURTI-RD-L", cogs: "100", packaging: "5" }],
      ["/api/sku-costs/bulk", { rows: [{ sku: "KURTI-RD-L", cogs: "100" }] }],
      ["/api/session/account", { sellerAccountId: "00000000-0000-4000-8000-000000000000" }],
    ] as const) {
      const res = await page.request.post(endpoint, { data, headers: sameOriginHeaders() });
      expect(res.status(), endpoint).toBe(401);
    }

    await page.goto("/orders");
    await expect(page).toHaveURL(/\/login\?next=%2Forders$/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  });

  test("signs in via /login, reaches protected pages, and signs out", async ({ page }) => {
    await page.goto("/orders");
    await expect(page).toHaveURL(/\/login\?next=%2Forders$/);

    await page.getByLabel("Username").fill(E2E_AUTH.username);
    await page.getByLabel("Password").fill("wrong-password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "Invalid username or password" }),
    ).toBeVisible();

    await page.getByLabel("Password").fill(E2E_AUTH.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/orders$/);
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();

    // Keep a copy of the session cookie, as a thief would.
    const stolen = (await page.context().cookies()).filter((c) => c.name === "amazonxbaj_session");
    expect(stolen).toHaveLength(1);

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login$/);

    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);

    // Signing out revoked the session on the server: the copied cookie no longer works.
    await page.context().addCookies(stolen);
    await page.goto("/orders");
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  });
});
