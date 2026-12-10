import { expect, test } from "@playwright/test";
import { expectNoPageHorizontalScroll, orderLinks, signIn } from "./support/helpers";

test.describe("navigation", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });
  test("the sidebar groups items into Operations, Finance and System", async ({ page }) => {
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Main" });
    for (const [section, items] of [
      ["Operations", ["Dashboard", "Orders", "Returns to mark", "Shipping"]],
      ["Finance", ["Finance", "Monthly summary", "SKU Costs", "GST and Tax"]],
      ["System", ["Data quality", "Sync health", "Settings"]],
    ] as const) {
      const group = nav.getByRole("group", { name: section });
      await expect(group.getByRole("listitem")).toHaveText(
        items.map((item) => new RegExp(`^${item}`)),
      );
    }
  });

  test("Dashboard → Orders → order detail → back to Orders", async ({ page }) => {
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Dashboard" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    await nav.getByRole("link", { name: "Orders" }).click();
    await expect(page).toHaveURL(/\/orders$/);
    await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Orders" })).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("link", { name: "Dashboard" })).not.toHaveAttribute(
      "aria-current",
      "page",
    );

    const firstOrder = orderLinks(page).first();
    const orderId = (await firstOrder.textContent())?.trim() ?? "";
    await firstOrder.click();
    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(orderId);
    await expect(nav.getByRole("link", { name: "Orders" })).toHaveAttribute("aria-current", "page");

    await page.getByRole("main").getByRole("link", { name: "Orders" }).click();
    await expect(page).toHaveURL(/\/orders$/);
  });

  test("Finance and SKU Costs are separate pages with their own active state", async ({ page }) => {
    await page.goto("/finance");
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Finance" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(nav.getByRole("link", { name: "SKU Costs" })).toHaveAttribute(
      "href",
      "/sku-costs",
    );

    await nav.getByRole("link", { name: "SKU Costs" }).click();
    await expect(page).toHaveURL(/\/sku-costs$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "SKU Cost Management" }),
    ).toBeVisible();
    await expect(nav.getByRole("link", { name: "SKU Costs" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(nav.getByRole("link", { name: "Finance" })).not.toHaveAttribute(
      "aria-current",
      "page",
    );

    await nav.getByRole("link", { name: "Finance" }).click();
    await expect(page).toHaveURL(/\/finance$/);
    await expect(page.getByRole("heading", { level: 1, name: "Finance" })).toBeVisible();
  });

  test("sections that are not built yet are disabled, labelled Soon and not links", async ({
    page,
  }) => {
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link", { name: "Finance" })).toHaveAttribute("href", "/finance");
    for (const label of ["Shipping", "GST and Tax", "Settings"]) {
      await expect(nav.getByRole("link", { name: label })).toHaveCount(0);
      const item = nav.getByRole("listitem").filter({ hasText: label });
      await expect(item).toContainText("Soon");
      await expect(item.locator('[aria-disabled="true"]')).toHaveCount(1);
    }
  });

  test("the desktop sidebar collapses to icons and expands again", async ({ page }) => {
    await page.goto("/orders");
    const collapse = page.getByRole("button", { name: "Collapse sidebar" });
    await expect(collapse).toHaveAttribute("aria-expanded", "true");
    await collapse.click();

    const expand = page.getByRole("button", { name: "Expand sidebar" });
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    const nav = page.getByRole("navigation", { name: "Main" });
    // Labels stay available to assistive technology while hidden visually.
    await expect(nav.getByRole("link", { name: "Orders" })).toBeVisible();

    await expand.click();
    await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeVisible();
  });

  test("collapsing animates the width and leaves the menu icons in place", async ({ page }) => {
    await page.goto("/orders");
    const sidebar = page.getByRole("complementary");
    const nav = page.getByRole("navigation", { name: "Main" });
    const ordersIcon = nav.getByRole("link", { name: "Orders" }).locator("svg");
    const content = page.getByRole("main");
    await expect(sidebar).toHaveCSS("transition-property", "width");
    await expect(sidebar).toHaveCSS("transition-duration", "0.2s");
    await expect(sidebar).toHaveCSS("transition-timing-function", "cubic-bezier(0.4, 0, 0.2, 1)");
    expect((await sidebar.boundingBox())?.width).toBe(260);
    const before = await ordersIcon.boundingBox();

    // Mid-transition the content's left edge stays on the sidebar's right edge.
    const edgeGaps = () =>
      content.evaluate((main) => {
        const panel = document.querySelector("aside") as HTMLElement;
        const transitions = document
          .getAnimations()
          .filter((animation) => animation instanceof CSSTransition);
        transitions.forEach((transition) => transition.pause());
        const gaps = [50, 100, 150].map((time) => {
          transitions.forEach((transition) => (transition.currentTime = time));
          return Math.round(
            main.getBoundingClientRect().left - panel.getBoundingClientRect().right,
          );
        });
        transitions.forEach((transition) => transition.finish());
        return gaps;
      });

    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    expect(await edgeGaps()).toEqual([0, 0, 0]);
    await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(72);
    expect((await content.boundingBox())?.x).toBe(72);
    expect(await ordersIcon.boundingBox()).toEqual(before);

    await page.getByRole("button", { name: "Expand sidebar" }).click();
    expect(await edgeGaps()).toEqual([0, 0, 0]);
    await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(260);
    expect((await content.boundingBox())?.x).toBe(260);
    expect(await ordersIcon.boundingBox()).toEqual(before);
  });

  test("the collapsed state survives a reload with no flash, and shows tooltips", async ({
    page,
  }) => {
    await page.goto("/orders");
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    // Record the state when the sidebar is parsed, before any app JavaScript (hydration) runs.
    await page.addInitScript(() => {
      new MutationObserver((_, observer) => {
        if (!document.querySelector("aside")) return;
        document.documentElement.dataset.collapsedAtParse = String(
          document.documentElement.hasAttribute("data-sidebar-collapsed"),
        );
        observer.disconnect();
      }).observe(document, { childList: true, subtree: true });
    });
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-collapsed-at-parse", "true");

    const sidebar = page.getByRole("complementary");
    // First paint is already collapsed: nothing transitions on load.
    expect(
      await sidebar.evaluate((aside) => ({
        width: aside.getBoundingClientRect().width,
        transitions: document
          .getAnimations()
          // A flash would animate width or opacity; hover colours under the pointer don't count.
          .filter(
            (animation) =>
              animation instanceof CSSTransition &&
              ["width", "opacity"].includes(animation.transitionProperty),
          )
          .map(
            (transition) =>
              `${(transition.effect as KeyframeEffect).target?.tagName}:${(transition as CSSTransition).transitionProperty}`,
          ),
      })),
    ).toEqual({ width: 72, transitions: [] });
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );

    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: "Finance" })
      .hover();
    await expect(page.getByRole("tooltip", { name: "Finance" })).toBeVisible();

    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await page.reload();
    expect((await sidebar.boundingBox())?.width).toBe(260);
  });

  test("the sidebar still toggles when storage is blocked", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new DOMException("Blocked", "SecurityError");
        },
      });
    });
    await page.goto("/orders");
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect
      .poll(async () => (await page.getByRole("complementary").boundingBox())?.width)
      .toBe(72);
    expect(errors).toEqual([]);
  });

  test("arrow keys, Home and End move focus between sidebar links", async ({ page }) => {
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Main" });
    await nav.getByRole("link", { name: "Dashboard" }).focus();
    for (const [key, name] of [
      ["ArrowDown", "Orders"],
      ["ArrowDown", "Returns to mark"],
      ["ArrowDown", "Finance"],
      ["ArrowUp", "Returns to mark"],
      ["End", "Sync health"],
      ["ArrowDown", "Dashboard"],
      ["ArrowUp", "Sync health"],
      ["Home", "Dashboard"],
    ] as const) {
      await page.keyboard.press(key);
      await expect(nav.getByRole("link", { name, exact: true })).toBeFocused();
    }
  });

  test("the active item follows reloads and the back button", async ({ page }) => {
    await page.goto("/orders");
    const nav = page.getByRole("navigation", { name: "Main" });
    await orderLinks(page).first().click();
    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
    await page.reload();
    await expect(nav.getByRole("link", { name: "Orders" })).toHaveAttribute("aria-current", "page");

    await nav.getByRole("link", { name: "Finance" }).click();
    await expect(page).toHaveURL(/\/finance$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
    await expect(nav.getByRole("link", { name: "Orders" })).toHaveAttribute("aria-current", "page");
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
  });

  test("reduced motion turns the sidebar transition off", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    const duration = await page
      .getByRole("complementary")
      .evaluate((aside) => parseFloat(getComputedStyle(aside).transitionDuration));
    expect(duration).toBeLessThan(0.001);
  });

  for (const width of [1440, 1024, 768, 375]) {
    test(`at ${width}px the layout has no sideways scroll, expanded or collapsed`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/finance");
      if (width < 768) {
        await expect(page.getByRole("complementary")).toBeHidden();
        await expect(page.getByRole("button", { name: "Open navigation" })).toBeVisible();
        await expectNoPageHorizontalScroll(page);
        return;
      }
      await expect(page.getByRole("button", { name: "Open navigation" })).toBeHidden();
      // The sidebar names the page here, so the top bar doesn't; Sign out keeps its label.
      await expect(page.getByRole("banner").getByText("Finance", { exact: true })).toBeHidden();
      expect(
        (await page.getByRole("button", { name: "Sign out" }).boundingBox())?.width,
      ).toBeGreaterThan(60);
      await expectNoPageHorizontalScroll(page);
      const expandedWidth = (await page.getByRole("main").boundingBox())?.width ?? 0;
      await page.getByRole("button", { name: "Collapse sidebar" }).click();
      await expect
        .poll(async () => (await page.getByRole("main").boundingBox())?.width)
        .toBe(expandedWidth + 188);
      await expectNoPageHorizontalScroll(page);
    });
  }
});
