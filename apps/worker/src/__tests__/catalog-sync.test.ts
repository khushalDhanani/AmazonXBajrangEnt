import { ensureSellerAccount, listSkuCatalog, saveOrder } from "@amazonxbaj/db";
import { createTestDatabase, type TestDatabase } from "@amazonxbaj/db/testing";
import { ORDER_FIXTURES } from "@amazonxbaj/shared/testing";
import { createSpApiLogger, SpApiAuthError, SpApiError } from "@amazonxbaj/spapi";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { syncAllAccountsCatalogTitles, type CatalogClient } from "../sync/catalog-sync.js";

const MARKETPLACE = "A21TJRUUN4KGV";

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

describe("catalog titles sync (fake client, synthetic data)", () => {
  it("fetches titles for order ASINs without listings, logging before each call and storing reasons", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    for (const order of ORDER_FIXTURES) await saveOrder(db, account.id, order);

    const events: string[] = [];
    const logger = createSpApiLogger({ level: "silent" });
    logger.info = ((obj: { operation?: string; asin?: string }, msg?: string) => {
      if (msg === "Calling Amazon SP-API: getCatalogItem") events.push(`log:${obj.asin}`);
    }) as typeof logger.info;
    const client: CatalogClient = {
      async getCatalogItem(asin) {
        events.push(`call:${asin}`);
        if (asin === "B0TESTKURT01") return null;
        if (asin === "B0TESTSTOL01") {
          throw new SpApiError({ status: 403, errors: [{ code: "Unauthorized", message: "x" }] });
        }
        return { asin, summaries: [{ marketplaceId: MARKETPLACE, itemName: `Title ${asin}` }] };
      },
    };

    const [result] = await syncAllAccountsCatalogTitles({
      db,
      createClient: () => client,
      logger,
      marketplaceId: MARKETPLACE,
    });

    expect(result?.asinsToFetch).toBeGreaterThan(2);
    expect(result).toMatchObject({ notFound: 1, failures: 1, aborted: false });
    expect(result?.fetched).toBe((result?.asinsToFetch ?? 0) - 2);
    // Every call is preceded by its own log line.
    for (let i = 0; i < events.length; i += 2) {
      expect(events[i]?.replace("log:", "")).toBe(events[i + 1]?.replace("call:", ""));
      expect(events[i]?.startsWith("log:")).toBe(true);
    }

    const rows = new Map((await listSkuCatalog(db)).rows.map((r) => [r.sku, r]));
    expect(rows.get("SAREE-SLK-MR")).toMatchObject({
      title: "Title B0TESTSARE01",
      titleReason: null,
    });
    expect(rows.get("KURTI-BL-M")?.titleReason).toBe(
      "Catalog Items API returned 404 for this ASIN",
    );
    expect(rows.get("STOLE-BG-OS")?.titleReason).toBe("Last catalog fetch failed (HTTP 403)");
    // Listing status is untouched: still not synced.
    expect(rows.get("SAREE-SLK-MR")?.flags).toEqual(["Listings not synced yet"]);

    // Second run: stored titles are skipped; only the 404 and the failure are retried.
    const retried: string[] = [];
    await syncAllAccountsCatalogTitles({
      db,
      createClient: () => ({
        async getCatalogItem(asin) {
          retried.push(asin);
          return null;
        },
      }),
      logger: createSpApiLogger({ level: "silent" }),
      marketplaceId: MARKETPLACE,
    });
    expect(retried.sort()).toEqual(["B0TESTKURT01", "B0TESTSTOL01"]);
  });

  it("stops at an auth error", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "My store");
    for (const order of ORDER_FIXTURES) await saveOrder(db, account.id, order);
    let calls = 0;
    await expect(
      syncAllAccountsCatalogTitles({
        db,
        createClient: () => ({
          async getCatalogItem() {
            calls += 1;
            throw new SpApiAuthError({ status: 401, message: "synthetic auth failure" });
          },
        }),
        logger: createSpApiLogger({ level: "silent" }),
        marketplaceId: MARKETPLACE,
      }),
    ).rejects.toBeInstanceOf(SpApiAuthError);
    expect(calls).toBe(1);
  });
});
