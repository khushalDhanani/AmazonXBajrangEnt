import type { OrderDetail, OrderFinanceDetail } from "@amazonxbaj/db";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DetailsGroup } from "../components/order-detail/details-group";
import { RawPayloadToggle } from "../components/order-detail/raw-payload-toggle";

describe("RawPayloadToggle", () => {
  it("renders collapsed by default and does not embed raw JSON in initial HTML", () => {
    const html = renderToStaticMarkup(
      createElement(RawPayloadToggle, {
        orderId: "53d10486-614a-4f10-9ad8-d86cee9105a9",
        label: "Show raw JSON (buyer data removed)",
      }),
    );
    expect(html).toContain("<details");
    expect(html).not.toMatch(/<details[^>]* open/);
    expect(html).toContain("Show raw JSON (buyer data removed)");
    expect(html).toContain("Loading raw JSON…");
  });
});

describe("DetailsGroup Technical Details", () => {
  it("keeps Technical Details collapsed, displays data freshness, and preserves privacy notice", () => {
    const order = {
      id: "53d10486-614a-4f10-9ad8-d86cee9105a9",
      sellerAccountId: "seller-1",
      amazonOrderId: "403-9440857-0925160",
      sellerOrderId: "SEL-123",
      marketplaceId: "A21TJRUUN4KGV",
      createdTime: new Date("2026-12-09T01:33:00Z"),
      lastUpdatedTime: new Date("2026-12-09T09:00:00Z"),
      fulfillmentStatus: "SHIPPED",
      displayStatus: "SHIPPED",
      fulfilledBy: "MERCHANT",
      serviceLevel: "STANDARD",
      shipByLatest: null,
      deliverByLatest: null,
      programs: [],
      grandTotalMinor: 49900n,
      currency: "INR",
      createdAt: new Date("2026-12-09T01:35:00Z"),
      updatedAt: new Date("2026-12-09T09:05:00Z"),
      items: [],
      proceedsLines: [],
      packages: [{ id: "p1", packageReferenceId: "PKG-REF-99" }],
      returns: [],
      rawPayloadFetchedAt: new Date("2026-12-09T09:05:00Z"),
    } as unknown as OrderDetail;

    const finance = {
      transactions: [],
      reconciliations: [],
      supersededTransactionIds: new Set<string>(),
    } as unknown as OrderFinanceDetail;

    const html = renderToStaticMarkup(createElement(DetailsGroup, { order, finance }));
    expect(html).toContain("Technical Details");
    expect(html).not.toMatch(/<details[^>]* open/);
    expect(html).toContain("Last updated by Amazon");
    expect(html).toContain("Last synchronized");
    expect(html).toContain("PKG-REF-99");
    expect(html).toContain("Buyer and shipping address: not available");
  });
});
