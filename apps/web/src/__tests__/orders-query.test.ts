import { istDayStart } from "@amazonxbaj/shared";
import { describe, expect, it } from "vitest";
import {
  activeFilterCount,
  buildOrdersDatePresets,
  DEFAULT_PAGE_SIZE,
  hasActiveFilters,
  ordersHref,
  parseOrdersPageState,
  safeOrdersReturnTo,
  sortHref,
  toOrderListQuery,
} from "../lib/orders-query";

describe("parseOrdersPageState", () => {
  it("defaults to newest first, page 1, 50 per page and no filters", () => {
    const state = parseOrdersPageState({});
    expect(state).toEqual({
      from: null,
      to: null,
      marketplace: null,
      status: null,
      attention: null,
      channel: null,
      program: null,
      q: null,
      sort: "createdTime",
      dir: "desc",
      page: 1,
      size: DEFAULT_PAGE_SIZE,
      after: null,
      before: null,
    });
    expect(hasActiveFilters(state)).toBe(false);
  });

  it("accepts valid values and falls back on unknown or malformed ones", () => {
    const valid = parseOrdersPageState({
      from: "2026-11-01",
      to: "2026-11-30",
      marketplace: "A21TJRUUN4KGV",
      status: "UNSHIPPED",
      channel: "AMAZON",
      q: "  408-1  ",
      sort: "grandTotal",
      dir: "asc",
      page: "3",
      size: "25",
    });
    expect(valid).toMatchObject({
      from: "2026-11-01",
      status: "UNSHIPPED",
      channel: "AMAZON",
      q: "408-1",
      sort: "grandTotal",
      dir: "asc",
      page: 3,
      size: 25,
    });
    expect(hasActiveFilters(valid)).toBe(true);

    const invalid = parseOrdersPageState({
      from: "2026-02-30",
      to: "30/11/2026",
      status: "SHIPPED; DROP TABLE",
      channel: "MFN",
      sort: "buyerName",
      dir: "sideways",
      page: "-2",
      size: "1000",
    });
    expect(invalid).toMatchObject({
      from: null,
      to: null,
      status: null,
      attention: null,
      channel: null,
      sort: "createdTime",
      dir: "desc",
      page: 1,
      size: DEFAULT_PAGE_SIZE,
    });
    expect(parseOrdersPageState({ q: "x".repeat(500) }).q).toHaveLength(100);
    expect(parseOrdersPageState({ status: ["SHIPPED", "CANCELLED"] }).status).toBe("SHIPPED");
    expect(parseOrdersPageState({ status: "RETURNED" }).status).toBe("RETURNED");
    expect(toOrderListQuery(parseOrdersPageState({ status: "RETURNED" })).status).toBe("RETURNED");
    expect(
      parseOrdersPageState({ marketplace: "all", status: "all", channel: "all" }),
    ).toMatchObject({ marketplace: null, status: null, attention: null, channel: null });

    const attention = parseOrdersPageState({ attention: "needs_attention" });
    expect(attention.attention).toBe("needs_attention");
    expect(hasActiveFilters(attention)).toBe(true);
    expect(toOrderListQuery(attention).attention).toBe("needs_attention");
    expect(ordersHref(attention)).toBe("/orders?attention=needs_attention");
    expect(parseOrdersPageState({ attention: "invalid" }).attention).toBeNull();

    const withProgram = parseOrdersPageState({ program: "PRIME", q: "kurti", status: "SHIPPED" });
    expect(withProgram.program).toBe("PRIME");
    expect(activeFilterCount(withProgram)).toBe(3);
    expect(toOrderListQuery(withProgram).program).toBe("PRIME");
    expect(ordersHref(withProgram)).toBe("/orders?status=SHIPPED&program=PRIME&q=kurti");
    expect(parseOrdersPageState({ program: "all" }).program).toBeNull();

    const presets = buildOrdersDatePresets(new Date("2026-12-10T10:00:00.000Z"));
    expect(presets).toEqual({
      today: "2026-12-10",
      yesterday: "2026-12-09",
      last7From: "2026-12-04",
      last30From: "2026-11-11",
    });

    expect(safeOrdersReturnTo("/orders?status=UNSHIPPED&page=2")).toBe(
      "/orders?status=UNSHIPPED&page=2",
    );
    expect(safeOrdersReturnTo("https://evil.example")).toBe("/orders");
    expect(safeOrdersReturnTo("//evil.example")).toBe("/orders");
  });
});

describe("toOrderListQuery", () => {
  it("treats from/to as whole days in Asia/Kolkata regardless of the server timezone", () => {
    const query = toOrderListQuery(parseOrdersPageState({ from: "2026-11-01", to: "2026-11-01" }));
    expect(query.createdFrom?.toISOString()).toBe("2026-10-31T18:30:00.000Z");
    expect(query.createdBefore?.toISOString()).toBe("2026-11-01T18:30:00.000Z");
    expect(istDayStart("2026-11-27").toISOString()).toBe("2026-11-26T18:30:00.000Z");
  });

  it("turns page and size into limit and offset, or uses keyset cursor when provided", () => {
    expect(toOrderListQuery(parseOrdersPageState({ page: "3", size: "25" }))).toMatchObject({
      limit: 25,
      offset: 50,
    });

    const afterQuery = toOrderListQuery(
      parseOrdersPageState({ page: "2", size: "10", after: "cur-after-1" }),
    );
    expect(afterQuery.after).toBe("cur-after-1");
    expect(afterQuery.offset).toBeUndefined();

    const beforeQuery = toOrderListQuery(
      parseOrdersPageState({ page: "2", size: "10", before: "cur-before-2" }),
    );
    expect(beforeQuery.before).toBe("cur-before-2");
    expect(beforeQuery.offset).toBeUndefined();
  });
});

describe("ordersHref and sortHref", () => {
  it("keeps filters, omits defaults, and resets cursors on sort or size changes", () => {
    const state = parseOrdersPageState({
      status: "SHIPPED",
      q: "kurti",
      page: "2",
      size: "10",
      after: "cur-1",
    });
    expect(ordersHref(state)).toBe("/orders?status=SHIPPED&q=kurti&size=10&page=2&after=cur-1");
    expect(ordersHref(parseOrdersPageState({}))).toBe("/orders");
    expect(sortHref(state, "grandTotal")).toBe(
      "/orders?status=SHIPPED&q=kurti&sort=grandTotal&size=10",
    );
    expect(ordersHref(state, { size: 25, page: 1 })).toBe("/orders?status=SHIPPED&q=kurti&size=25");
  });

  it("flips direction when the current sort column is chosen again", () => {
    const newest = parseOrdersPageState({});
    expect(sortHref(newest, "createdTime")).toBe("/orders?dir=asc");
    expect(sortHref(parseOrdersPageState({ dir: "asc" }), "createdTime")).toBe("/orders");
    expect(sortHref(newest, "amazonOrderId")).toBe("/orders?sort=amazonOrderId&dir=asc");
  });
});
