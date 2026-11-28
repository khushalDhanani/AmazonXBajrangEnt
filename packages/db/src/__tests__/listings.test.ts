import { ORDER_FIXTURES } from "@amazonxbaj/shared/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  acquireLease,
  bulkUpsertSkuCosts,
  ensureSellerAccount,
  listAsinsMissingCatalog,
  listSkuCatalog,
  markSyncSuccess,
  saveCatalogItem,
  saveListingItems,
  saveFinTransactions,
  saveOrder,
  upsertSkuCost,
  type ListingItemInput,
} from "../index.ts";
import { createTestDatabase, type TestDatabase } from "../testing.ts";

const MARKETPLACE = "A21TJRUUN4KGV";

// Synthetic listings (test data only). KURTI-BL-M is also in ORDER_FIXTURES (ASIN B0TESTKURT01).
const listing = (sku: string, asin: string | null, status: string[] = ["BUYABLE"]) => ({
  sku,
  summaries: [
    {
      marketplaceId: MARKETPLACE,
      asin,
      itemName: "Synthetic LISTING title (must not be shown)",
      status,
      productType: "SYNTHETIC",
      createdDate: "2026-01-01T00:00:00Z",
      lastUpdatedDate: "2026-02-01T00:00:00Z",
    },
  ],
});

describe("listings, catalog titles and the SKU catalog (synthetic test data)", () => {
  let testDb: TestDatabase | null = null;

  beforeEach(async (ctx) => {
    try {
      testDb = await createTestDatabase();
    } catch (error: unknown) {
      ctx.skip(
        `PostgreSQL unreachable (${error instanceof Error ? error.message : String(error)})`,
      );
    }
  });

  afterEach(async () => {
    await testDb?.drop();
    testDb = null;
  });

  function database(): TestDatabase {
    if (!testDb) throw new Error("test database not created");
    return testDb;
  }

  async function syncListings(accountId: string, items: ListingItemInput[], seenAt: Date) {
    const { db } = database();
    await acquireLease(db, accountId, "listings", 60);
    await saveListingItems(db, accountId, MARKETPLACE, items, seenAt);
    await markSyncSuccess(db, accountId, "listings", seenAt);
  }

  it("merges listings, Orders and Finances SKUs and flags what Amazon did not return", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");
    for (const order of ORDER_FIXTURES) await saveOrder(db, account.id, order);

    // Before any listings sync: every SKU says so, nothing is called "unlisted".
    const before = await listSkuCatalog(db);
    const kurtiBefore = before.rows.find((r) => r.sku === "KURTI-BL-M");
    expect(kurtiBefore?.flags).toEqual(["Listings not synced yet"]);
    expect(before.syncs[0]?.syncedFrom).toBeNull();

    const run1 = new Date("2026-11-01T00:00:00Z");
    await syncListings(
      account.id,
      [
        listing("KURTI-BL-M", "B0TESTKURT01", ["BUYABLE", "DISCOVERABLE"]),
        listing("LISTED-ONLY-1", "B0TESTLIST01", []),
        listing("ASIN-CONFLICT", "B0TESTCONF01"),
      ],
      run1,
    );
    await saveCatalogItem(db, {
      marketplaceId: MARKETPLACE,
      asin: "B0TESTKURT01",
      itemName: "Synthetic CATALOG title",
      fetchStatus: "ok",
      fetchedAt: run1,
    });
    await upsertSkuCost(db, { sellerAccountId: account.id, sku: "COST-ONLY-1", cogsMinor: 100n });

    const after = await listSkuCatalog(db);
    const bySku = new Map(after.rows.map((r) => [r.sku, r]));
    expect(bySku.get("KURTI-BL-M")).toMatchObject({
      asin: "B0TESTKURT01",
      title: "Synthetic CATALOG title",
      inOrders: true,
      flags: [],
      listing: { statuses: ["BUYABLE", "DISCOVERABLE"], inLatestResults: true },
      cogsMinor: null,
      gstMode: null,
    });
    // Listed but never ordered: no catalog row yet, so the title is not available (never the
    // listing's own itemName), and an empty status array stays empty.
    expect(bySku.get("LISTED-ONLY-1")).toMatchObject({
      title: null,
      inOrders: false,
      flags: [],
      listing: { statuses: [] },
    });
    // In orders but not in the listing results: kept and flagged.
    expect(bySku.get("STOLE-BG-OS")?.flags).toEqual(["Not in latest listing results"]);
    expect(bySku.get("STOLE-BG-OS")?.listing).toBeNull();
    // A cost record for a SKU Amazon never returned.
    expect(bySku.get("COST-ONLY-1")?.flags).toEqual([
      "Not found in any Amazon data (cost record only)",
    ]);

    // A later run that no longer returns LISTED-ONLY-1 marks it as not in the latest results.
    const run2 = new Date("2026-11-02T00:00:00Z");
    await syncListings(account.id, [listing("KURTI-BL-M", "B0TESTKURT01")], run2);
    const later = new Map((await listSkuCatalog(db)).rows.map((r) => [r.sku, r]));
    expect(later.get("LISTED-ONLY-1")?.listing?.inLatestResults).toBe(false);
    expect(later.get("LISTED-ONLY-1")?.flags).toEqual(["Not in latest listing results"]);
    expect(later.get("KURTI-BL-M")?.listing?.inLatestResults).toBe(true);
  });

  it("flags an ASIN that differs between the listing and the Orders API", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");
    for (const order of ORDER_FIXTURES) await saveOrder(db, account.id, order);
    await syncListings(account.id, [listing("KURTI-BL-M", "B0OTHERASIN1")], new Date());

    const row = (await listSkuCatalog(db)).rows.find((r) => r.sku === "KURTI-BL-M");
    expect(row?.asin).toBeNull();
    expect(row?.title).toBeNull();
    expect(row?.flags).toEqual(["ASIN differs between Amazon sources: B0OTHERASIN1, B0TESTKURT01"]);
  });

  it("stores listing fields as returned, null when absent, and rejects an invalid date", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");
    await syncListings(account.id, [{ sku: "NO-SUMMARY-1", summaries: null }], new Date());
    const row = (await listSkuCatalog(db)).rows.find((r) => r.sku === "NO-SUMMARY-1");
    expect(row).toMatchObject({ asin: null, listing: { asin: null, statuses: null } });

    await expect(
      saveListingItems(
        db,
        account.id,
        MARKETPLACE,
        [{ sku: "BAD-DATE", summaries: [{ marketplaceId: MARKETPLACE, createdDate: "soon" }] }],
        new Date(),
      ),
    ).rejects.toThrow("createdDate");
  });

  it("lists ASINs that still need a catalog title", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");
    for (const order of ORDER_FIXTURES) await saveOrder(db, account.id, order);
    await syncListings(account.id, [listing("LISTED-ONLY-1", "B0TESTLIST01")], new Date());

    const missing = await listAsinsMissingCatalog(db, account.id, MARKETPLACE);
    expect(missing).toContain("B0TESTLIST01");
    expect(missing).toContain("B0TESTKURT01");
    await saveCatalogItem(db, {
      marketplaceId: MARKETPLACE,
      asin: "B0TESTLIST01",
      itemName: "Synthetic catalog title",
      fetchStatus: "ok",
      fetchedAt: new Date(),
    });
    expect(await listAsinsMissingCatalog(db, account.id, MARKETPLACE)).not.toContain(
      "B0TESTLIST01",
    );
    // A stored 404 (no title) is retried on the next run; only stored titles are skipped.
    await saveCatalogItem(db, {
      marketplaceId: MARKETPLACE,
      asin: "B0TESTKURT01",
      itemName: null,
      fetchStatus: "not_found",
      fetchedAt: new Date(),
    });
    expect(await listAsinsMissingCatalog(db, account.id, MARKETPLACE)).toContain("B0TESTKURT01");
  });

  it("includes Finances-only ASINs and explains every missing title", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");
    for (const order of ORDER_FIXTURES) await saveOrder(db, account.id, order);
    // A Finances ProductContext ASIN that no order item has (synthetic).
    await saveFinTransactions(db, account.id, [
      {
        transactionId: "TX-TEST-FINONLY",
        transactionType: "Shipment",
        transactionStatus: "RELEASED",
        postedDate: "2026-11-20T00:00:00Z",
        totalAmount: { currencyCode: "INR", currencyAmount: 1 },
        relatedIdentifiers: [
          { relatedIdentifierName: "ORDER_ID", relatedIdentifierValue: "408-1000010-1010101" },
        ],
        items: [
          {
            contexts: [
              { contextType: "ProductContext", sku: "FIN-ONLY-SKU", asin: "B0TESTFINO01" },
            ],
            breakdowns: [
              {
                breakdownType: "ProductCharges",
                breakdownAmount: { currencyCode: "INR", currencyAmount: 1 },
              },
            ],
          },
        ],
      },
    ]);
    expect(await listAsinsMissingCatalog(db, account.id, MARKETPLACE)).toContain("B0TESTFINO01");

    const save = (asin: string, fetchStatus: "ok" | "not_found" | "error", fetchError?: string) =>
      saveCatalogItem(db, {
        marketplaceId: MARKETPLACE,
        asin,
        itemName: null,
        fetchStatus,
        fetchError,
        fetchedAt: new Date(),
      });
    await save("B0TESTKURT01", "not_found");
    await save("B0TESTSTOL01", "error", "HTTP 403");
    await save("B0TESTFINO01", "ok");

    const reasons = new Map((await listSkuCatalog(db)).rows.map((r) => [r.sku, r]));
    expect(reasons.get("KURTI-BL-M")).toMatchObject({
      title: null,
      titleReason: "Catalog Items API returned 404 for this ASIN",
    });
    expect(reasons.get("STOLE-BG-OS")?.titleReason).toBe("Last catalog fetch failed (HTTP 403)");
    expect(reasons.get("FIN-ONLY-SKU")?.titleReason).toBe(
      "Catalog Items API returned no itemName for this marketplace",
    );
    expect(reasons.get("SAREE-SLK-MR")?.titleReason).toBe("Not fetched yet (run catalog:sync)");
  });

  it("bulk saves only known SKUs, all or nothing, leaving absent fields unchanged", async () => {
    const { db } = database();
    const account = await ensureSellerAccount(db, "My store");
    for (const order of ORDER_FIXTURES) await saveOrder(db, account.id, order);
    await upsertSkuCost(db, {
      sellerAccountId: account.id,
      sku: "KURTI-BL-M",
      cogsMinor: 25000n,
      packagingMinor: 2000n,
      gstRateBp: 500,
      gstMode: "exclusive",
    });

    // One unknown SKU rejects the whole batch: nothing is saved.
    await expect(
      bulkUpsertSkuCosts(db, account.id, [
        { sku: "STOLE-BG-OS", cogsMinor: 15000n },
        { sku: "NOT-AN-AMAZON-SKU", cogsMinor: 1n },
      ]),
    ).rejects.toThrow("SKUs not found in Amazon data: NOT-AN-AMAZON-SKU");
    const afterReject = new Map((await listSkuCatalog(db)).rows.map((r) => [r.sku, r]));
    expect(afterReject.get("STOLE-BG-OS")?.cogsMinor).toBeNull();
    expect(afterReject.has("NOT-AN-AMAZON-SKU")).toBe(false);

    await expect(
      bulkUpsertSkuCosts(db, account.id, [
        { sku: "STOLE-BG-OS", cogsMinor: 1n },
        { sku: "STOLE-BG-OS", cogsMinor: 2n },
      ]),
    ).rejects.toThrow("Duplicate SKUs");

    // Only the given fields change.
    await bulkUpsertSkuCosts(db, account.id, [
      { sku: "KURTI-BL-M", gstRateBp: 1200 },
      { sku: "STOLE-BG-OS", cogsMinor: 15000n },
    ]);
    const saved = new Map((await listSkuCatalog(db)).rows.map((r) => [r.sku, r]));
    expect(saved.get("KURTI-BL-M")).toMatchObject({
      cogsMinor: 25000n,
      packagingMinor: 2000n,
      gstRateBp: 1200,
      gstMode: "exclusive",
    });
    expect(saved.get("STOLE-BG-OS")).toMatchObject({
      cogsMinor: 15000n,
      packagingMinor: null,
      gstRateBp: null,
      gstMode: null,
    });
  });
});
