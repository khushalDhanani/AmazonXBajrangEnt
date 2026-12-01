import { ensureSellerAccount, listSkuCatalog, saveOrder, type Database } from "@amazonxbaj/db";
import { createTestDatabase, type TestDatabase } from "@amazonxbaj/db/testing";
import { ORDER_FIXTURES } from "@amazonxbaj/shared/testing";
import {
  createSpApiLogger,
  SpApiAuthError,
  type CatalogItem,
  type ListingItem,
} from "@amazonxbaj/spapi";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  syncAllAccountsListings,
  type ListingsClient,
  type ListingsSyncDeps,
} from "../sync/listings-sync.js";

const silentLogger = createSpApiLogger({ level: "silent" });
const MARKETPLACE = "A21TJRUUN4KGV";
const RUN_AT = new Date("2026-11-28T00:00:00.000Z");

// Synthetic listings (test data only). KURTI-BL-M / B0TESTKURT01 is also in ORDER_FIXTURES.
const LISTINGS: ListingItem[] = [
  {
    sku: "KURTI-BL-M",
    summaries: [
      {
        marketplaceId: MARKETPLACE,
        asin: "B0TESTKURT01",
        status: ["BUYABLE"],
        itemName: "Synthetic listing title",
      },
    ],
  },
];

let testDb: TestDatabase | null = null;
let skipReason = "PostgreSQL unreachable";

beforeEach(async () => {
  try {
    testDb = await createTestDatabase();
  } catch (error: unknown) {
    testDb = null;
    skipReason = `PostgreSQL unreachable (${error instanceof Error ? error.message : String(error)})`;
  }
});

afterEach(async () => {
  await testDb?.drop();
});

function client(options: {
  listings?: () => Promise<ListingItem[]>;
  catalog?: (asin: string) => Promise<CatalogItem | null>;
}): ListingsClient & { catalogCalls: string[] } {
  const catalogCalls: string[] = [];
  return {
    catalogCalls,
    searchAllListingsItems: options.listings ?? (async () => LISTINGS),
    async getCatalogItem(asin) {
      catalogCalls.push(asin);
      if (options.catalog) return options.catalog(asin);
      return { asin, summaries: [{ marketplaceId: MARKETPLACE, itemName: `Catalog ${asin}` }] };
    },
  };
}

function deps(db: Database, listingsClient: ListingsClient): ListingsSyncDeps {
  return {
    db,
    createClient: () => listingsClient,
    logger: silentLogger,
    marketplaceId: MARKETPLACE,
    trigger: "manual",
    now: () => RUN_AT,
  };
}

async function listingsState() {
  if (!testDb) throw new Error("no test database");
  const res = await testDb.pool.query<{ cursor_time: Date | null; last_error: string | null }>(
    `SELECT cursor_time, last_error FROM sync_state WHERE stream = 'listings'`,
  );
  return res.rows[0];
}

async function rawSources(): Promise<string[]> {
  if (!testDb) throw new Error("no test database");
  const res = await testDb.pool.query<{ source: string }>(
    "SELECT DISTINCT source FROM raw_payloads",
  );
  return res.rows.map((r) => r.source);
}

describe("listings sync (fake client, synthetic data)", () => {
  it("saves listings and catalog titles with raw payloads, then moves the cursor", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    for (const order of ORDER_FIXTURES) await saveOrder(db, account.id, order);
    const fake = client({});

    const [result] = await syncAllAccountsListings(deps(db, fake));

    expect(result).toMatchObject({ status: "success", listingsSaved: 1, catalogFailures: 0 });
    // Titles are fetched for listing ASINs and order-item ASINs alike.
    expect(fake.catalogCalls).toContain("B0TESTKURT01");
    expect(result?.catalogItemsFetched).toBe(fake.catalogCalls.length);
    const state = await listingsState();
    expect(state?.cursor_time?.toISOString()).toBe(RUN_AT.toISOString());
    const sources = await rawSources();
    expect(sources).toContain("listings_items_v2021_08_01");
    expect(sources).toContain("catalog_items_v2022_04_01");

    const kurti = (await listSkuCatalog(db)).rows.find((r) => r.sku === "KURTI-BL-M");
    expect(kurti).toMatchObject({ title: "Catalog B0TESTKURT01", flags: [] });

    // A second run does not refetch titles that are already stored.
    const again = client({});
    await syncAllAccountsListings(deps(db, again));
    expect(again.catalogCalls).toEqual([]);
  });

  it("logs a clear line, with the trigger, before every Amazon call", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    await ensureSellerAccount(db, "My store");
    const events: string[] = [];
    const recordingLogger = createSpApiLogger({ level: "silent" });
    recordingLogger.info = ((obj: { operation?: string; trigger?: string }, msg?: string) => {
      if (msg?.startsWith("Calling Amazon SP-API")) {
        events.push(`log:${obj.operation}:${obj.trigger}`);
      }
    }) as typeof recordingLogger.info;
    const fake: ListingsClient = {
      async searchAllListingsItems() {
        events.push("call:searchListingsItems");
        return LISTINGS;
      },
      async getCatalogItem(asin) {
        events.push("call:getCatalogItem");
        return { asin, summaries: [] };
      },
    };

    await syncAllAccountsListings({
      ...deps(db, fake),
      logger: recordingLogger,
      trigger: "schedule",
    });

    expect(events).toEqual([
      "log:searchListingsItems:schedule",
      "call:searchListingsItems",
      "log:getCatalogItem:schedule",
      "call:getCatalogItem",
    ]);
  });

  it("does not move the cursor when listings or a catalog title fail", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    for (const order of ORDER_FIXTURES) await saveOrder(db, account.id, order);

    const [listingsFailed] = await syncAllAccountsListings(
      deps(
        db,
        client({
          listings: async () => {
            throw new Error("SPAPI_SELLER_ID is required for searchListingsItems");
          },
        }),
      ),
    );
    expect(listingsFailed?.status).toBe("failed");
    expect((await listingsState())?.cursor_time).toBeNull();
    expect((await listingsState())?.last_error).toContain("SPAPI_SELLER_ID");
    // Never synced: SKUs are not reported as unlisted.
    const row = (await listSkuCatalog(db)).rows.find((r) => r.sku === "KURTI-BL-M");
    expect(row?.flags).toEqual(["Listings not synced yet"]);

    const [catalogFailed] = await syncAllAccountsListings(
      deps(
        db,
        client({
          catalog: async () => {
            throw new Error("synthetic catalog failure");
          },
        }),
      ),
    );
    expect(catalogFailed?.status).toBe("failed");
    expect(catalogFailed?.catalogFailures).toBeGreaterThan(0);
    expect((await listingsState())?.cursor_time).toBeNull();
  });

  it("stores a 404 catalog item as no title and stops other accounts after an auth error", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    await ensureSellerAccount(db, "My store");
    await ensureSellerAccount(db, "Second store");

    const results = await syncAllAccountsListings(
      deps(
        db,
        client({
          listings: async () => {
            throw new SpApiAuthError({ status: 401, message: "synthetic auth failure" });
          },
        }),
      ),
    );
    expect(results.map((r) => r.status)).toEqual(["auth_failed", "skipped_auth_error"]);

    const notFound = client({ catalog: async () => null });
    const [first] = await syncAllAccountsListings(deps(db, notFound));
    expect(first?.status).toBe("success");
    const kurti = (await listSkuCatalog(db)).rows.find((r) => r.sku === "KURTI-BL-M");
    expect(kurti?.title).toBeNull();
  });

  it("syncs each seller account against its own marketplace_id", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db, pool } = testDb;
    const first = await ensureSellerAccount(db, "India store");
    const second = await ensureSellerAccount(db, "UK store");
    await pool.query("UPDATE seller_accounts SET marketplace_id = $1 WHERE id = $2", [
      "A1F83G8C2ARO7P",
      second.id,
    ]);

    const seen: { accountId: string; clientMarketplace?: string; queryMarketplace?: string }[] = [];
    const results = await syncAllAccountsListings({
      db,
      createClient: (accountId, clientMarketplace) => ({
        async searchAllListingsItems(options) {
          seen.push({
            accountId,
            clientMarketplace,
            queryMarketplace: options?.marketplaceId,
          });
          return [
            {
              sku: `SKU-${accountId.slice(0, 6)}`,
              summaries: [
                {
                  marketplaceId: options?.marketplaceId ?? "",
                  asin: `B0${accountId.slice(0, 8)}`,
                  itemName: "Multi marketplace item",
                },
              ],
            },
          ];
        },
        async getCatalogItem() {
          return null;
        },
      }),
      logger: silentLogger,
      trigger: "manual",
      now: () => RUN_AT,
    });

    expect(results.map((r) => r.status)).toEqual(["success", "success"]);
    expect(seen).toEqual([
      {
        accountId: first.id,
        clientMarketplace: "A21TJRUUN4KGV",
        queryMarketplace: "A21TJRUUN4KGV",
      },
      {
        accountId: second.id,
        clientMarketplace: "A1F83G8C2ARO7P",
        queryMarketplace: "A1F83G8C2ARO7P",
      },
    ]);
    const storedListings = await pool.query<{ seller_account_id: string; marketplace_id: string }>(
      "SELECT seller_account_id, marketplace_id FROM listing_items ORDER BY created_at",
    );
    expect(storedListings.rows).toEqual([
      { seller_account_id: first.id, marketplace_id: "A21TJRUUN4KGV" },
      { seller_account_id: second.id, marketplace_id: "A1F83G8C2ARO7P" },
    ]);
  });
});
