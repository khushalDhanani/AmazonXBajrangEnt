import { acquireLease, ensureSellerAccount, listOrders, saveOrder } from "@amazonxbaj/db";
import { createTestDatabase, type TestDatabase } from "@amazonxbaj/db/testing";
import type { Order } from "@amazonxbaj/shared";
import {
  createSpApiLogger,
  RETURNS_REPORT_TYPES,
  SpApiAuthError,
  SpApiError,
  SpApiReportError,
  type ReportRequest,
  type ReportRow,
} from "@amazonxbaj/spapi";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  mapFbaReturnRow,
  mapMfnReturnRow,
  parseMfnReportDate,
  reportWindows,
  syncAllAccountsReturns,
  type ReturnsClient,
  type ReturnsSyncDeps,
} from "../sync/returns-sync.js";

const silentLogger = createSpApiLogger({ level: "silent" });
const RUN_AT = new Date("2026-11-27T00:00:00.000Z");

// Synthetic report rows and orders for tests only: not real Amazon data.
const FBA_ROWS: ReportRow[] = [
  {
    "return-date": "2026-11-20T10:00:00+00:00",
    "order-id": "408-0000001-0000001",
    sku: "SKU-A",
    asin: "B0TEST0001",
    quantity: "1",
    reason: "DEFECTIVE",
    status: "Reimbursed",
    "license-plate-number": "LPN-1",
  },
  {
    "return-date": "2026-11-21T10:00:00+00:00",
    "order-id": "",
    sku: "SKU-X",
    quantity: "1",
    "license-plate-number": "LPN-BAD",
  },
];
// MFN row with the real report headers (confirmed against real report files): the shape of the
// row for 171-6455966-0873155, without the item name. Seller data only, no buyer data.
const MFN_ROW_171: ReportRow = {
  "Order ID": "171-6455966-0873155",
  "Order date": "18-Nov-2026",
  "Return request date": "26-Nov-2026",
  "Return request status": "Approved",
  "Amazon RMA ID": "Dbq5rTrMRRMA",
  "Merchant RMA ID": "",
  "Label type": "AmazonPrePaidLabel",
  "Currency code": "INR",
  ASIN: "B0HJ1WZSHY",
  "Merchant SKU": "Memory Foam Pillow-p-1",
  "Return quantity": "1",
  "Return Reason": "CR-QUALITY_UNACCEPTABLE",
  Resolution: "StandardRefund",
  "Refunded Amount": "",
  "Order Item ID": "71033449516562",
  "Order quantity": "1",
};
const MFN_ROWS: ReportRow[] = [MFN_ROW_171];

const MULTI_ITEM_ORDER: Order = {
  orderId: "408-0000001-0000001",
  createdTime: "2026-11-10T08:00:00.000Z",
  lastUpdatedTime: "2026-11-12T08:00:00.000Z",
  salesChannel: { marketplaceId: "A21TJRUUN4KGV" },
  fulfillment: { fulfillmentStatus: "SHIPPED", fulfilledBy: "AMAZON" },
  orderItems: [
    { orderItemId: "i-1", quantityOrdered: 1, product: { sellerSku: "SKU-A" } },
    { orderItemId: "i-2", quantityOrdered: 2, product: { sellerSku: "SKU-B" } },
  ],
};

interface RecordingClient extends ReturnsClient {
  requests: ReportRequest[];
}

function recordingClient(
  rowsFor: (request: ReportRequest, call: number) => ReportRow[] | Error,
): RecordingClient {
  const requests: ReportRequest[] = [];
  return {
    requests,
    async fetchReportRows(request) {
      requests.push(request);
      const result = rowsFor(request, requests.length);
      if (result instanceof Error) throw result;
      return result;
    },
  };
}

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

function deps(
  db: TestDatabase["db"],
  client: ReturnsClient,
  sleeps: number[] = [],
): ReturnsSyncDeps {
  return {
    db,
    createClient: () => client,
    logger: silentLogger,
    marketplaceId: "A21TJRUUN4KGV",
    lookbackDays: 90,
    now: () => RUN_AT,
    retryDelayMs: 1000,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  };
}

async function count(sql: string, params: unknown[] = []): Promise<number> {
  if (!testDb) throw new Error("no test database");
  const result = await testDb.pool.query<{ n: number }>(sql, params);
  return result.rows[0]?.n ?? -1;
}

describe("reportWindows", () => {
  it("splits a range into windows of at most 60 days with no gaps", () => {
    const windows = reportWindows(
      new Date("2026-08-29T00:00:00.000Z"),
      new Date("2026-11-27T00:00:00.000Z"),
      60,
    );
    expect(windows.map((w) => [w.start.toISOString(), w.end.toISOString()])).toEqual([
      ["2026-08-29T00:00:00.000Z", "2026-10-28T00:00:00.000Z"],
      ["2026-10-28T00:00:00.000Z", "2026-11-27T00:00:00.000Z"],
    ]);
  });
});

describe("mapFbaReturnRow", () => {
  it("maps the documented FBA columns and leaves RMA and refund empty", () => {
    expect(mapFbaReturnRow(FBA_ROWS[0] ?? {})).toMatchObject({
      fulfillmentType: "FBA",
      amazonOrderId: "408-0000001-0000001",
      sku: "SKU-A",
      returnEventId: "LPN-1",
      quantity: 1,
      rmaId: null,
      refundAmountMinor: null,
      returnDate: new Date("2026-11-20T10:00:00.000Z"),
    });
  });

  it("rejects rows without an order ID, and keeps unparseable values as null", () => {
    expect(mapFbaReturnRow(FBA_ROWS[1] ?? {})).toBeNull();
    expect(
      mapFbaReturnRow({
        "order-id": "408-1",
        sku: "S",
        "return-date": "not a date",
        quantity: "x",
      }),
    ).toMatchObject({ returnEventId: "not a date", returnDate: null, quantity: null });
  });
});

describe("mapMfnReturnRow (real report headers)", () => {
  it("maps 171-6455966-0873155 with its RMA ID, quantity and an India-time return date", () => {
    expect(mapMfnReturnRow(MFN_ROW_171)).toEqual({
      fulfillmentType: "MFN",
      amazonOrderId: "171-6455966-0873155",
      sku: "Memory Foam Pillow-p-1",
      asin: "B0HJ1WZSHY",
      returnEventId: "Dbq5rTrMRRMA",
      returnDate: new Date("2026-11-26T00:00:00+05:30"),
      quantity: 1,
      reason: "CR-QUALITY_UNACCEPTABLE",
      status: "Approved",
      resolution: "StandardRefund",
      rmaId: "Dbq5rTrMRRMA",
      refundAmountMinor: null,
      currency: null,
      reportType: RETURNS_REPORT_TYPES.MFN,
    });
  });

  it("converts a refunded amount to paise, and falls back to order item + date without an RMA", () => {
    expect(
      mapMfnReturnRow({ ...MFN_ROW_171, "Amazon RMA ID": "", "Refunded Amount": "549.00" }),
    ).toMatchObject({
      returnEventId: "71033449516562@26-Nov-2026",
      rmaId: null,
      refundAmountMinor: 54900n,
      currency: "INR",
    });
    expect(mapMfnReturnRow({ ...MFN_ROW_171, "Order ID": "" })).toBeNull();
    expect(
      mapMfnReturnRow({ ...MFN_ROW_171, "Amazon RMA ID": "", "Return request date": "" }),
    ).toBeNull();
  });

  it("parses DD-Mon-YYYY as a calendar day in Asia/Kolkata and rejects anything else", () => {
    expect(parseMfnReportDate("02-Nov-2026")?.toISOString()).toBe("2026-11-01T18:30:00.000Z");
    expect(parseMfnReportDate("31-Feb-2026")).toBeNull();
    expect(parseMfnReportDate("2026-11-26")).toBeNull();
    expect(parseMfnReportDate(null)).toBeNull();
  });
});

describe("returns sync (mocked reports, synthetic rows)", () => {
  it("requests MFN and FBA reports in 60-day windows and saves both as return events", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Fixture store");
    await saveOrder(db, account.id, MULTI_ITEM_ORDER);
    const client = recordingClient((request) =>
      request.reportType === RETURNS_REPORT_TYPES.FBA
        ? request.dataEndTime === RUN_AT.toISOString()
          ? FBA_ROWS
          : []
        : MFN_ROWS,
    );

    const [result] = await syncAllAccountsReturns(deps(db, client));

    expect(client.requests.map((r) => r.reportType)).toEqual([
      RETURNS_REPORT_TYPES.MFN,
      RETURNS_REPORT_TYPES.MFN,
      RETURNS_REPORT_TYPES.FBA,
      RETURNS_REPORT_TYPES.FBA,
    ]);
    for (const request of client.requests) {
      const days =
        (Date.parse(request.dataEndTime) - Date.parse(request.dataStartTime)) / 86_400_000;
      expect(days).toBeLessThanOrEqual(60);
      expect(request.marketplaceIds).toEqual(["A21TJRUUN4KGV"]);
    }
    expect(result).toMatchObject({
      status: "success",
      reports: 4,
      // MFN row in both windows (same RMA, upserted once) + 1 valid FBA row.
      returnsSaved: 3,
      rowsSkipped: 1,
      failedReports: [],
    });

    // Multi-item order: SKU-A fully returned, SKU-B not, so the order is partially returned.
    const { rows } = await listOrders(db, { limit: 10 });
    expect(rows.find((r) => r.amazonOrderId === "408-0000001-0000001")?.displayStatus).toBe(
      "PARTIALLY_RETURNED",
    );
    expect(rows[0]?.fulfillmentStatus).toBe("SHIPPED");
    expect(await count("SELECT count(*)::int AS n FROM order_returns")).toBe(2);
    expect(
      await count("SELECT count(*)::int AS n FROM raw_payloads WHERE source = $1", [
        `returns_report_${RETURNS_REPORT_TYPES.MFN}`,
      ]),
    ).toBe(1);

    // A second run re-reads the same reports without duplicating rows.
    await syncAllAccountsReturns(deps(db, client));
    expect(await count("SELECT count(*)::int AS n FROM order_returns")).toBe(2);
    // Raw storage keeps every row as sent, including the FBA row skipped for a missing order ID:
    // 1 MFN row + 2 FBA rows, deduplicated across both runs.
    expect(
      await count("SELECT count(*)::int AS n FROM raw_payloads WHERE source LIKE 'returns_%'"),
    ).toBe(3);
  });

  it("retries a failed report with exponential backoff, then succeeds", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    await ensureSellerAccount(db, "Fixture store");
    const sleeps: number[] = [];
    const client = recordingClient((_request, call) =>
      call <= 2
        ? new SpApiError({ status: 503, errors: [{ message: "Service unavailable" }] })
        : [],
    );

    const [result] = await syncAllAccountsReturns(deps(db, client, sleeps));

    expect(result?.status).toBe("success");
    expect(sleeps).toEqual([1000, 2000]);
  });

  it("gives up after the attempt limit, records the error and leaves no lease", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Fixture store");
    const client = recordingClient(
      () => new SpApiError({ status: 500, errors: [{ message: "boom" }] }),
    );

    const [result] = await syncAllAccountsReturns(deps(db, client));

    expect(result?.status).toBe("failed");
    // Both report types are tried (3 attempts each); each fails on its own.
    expect(client.requests).toHaveLength(6);
    const state = await testDb.pool.query<{ last_error: string | null; lease_until: Date | null }>(
      "SELECT last_error, lease_until FROM sync_state WHERE seller_account_id = $1 AND stream = 'returns'",
      [account.id],
    );
    expect(state.rows[0]?.last_error).toContain("boom");
    expect(state.rows[0]?.lease_until).toBeNull();
  });

  it("a failed FBA report (e.g. CANCELLED) does not discard MFN returns", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Fixture store");
    const client = recordingClient((request) =>
      request.reportType === RETURNS_REPORT_TYPES.FBA
        ? new SpApiReportError("R9", "CANCELLED", "Report R9 ended with status CANCELLED")
        : MFN_ROWS,
    );

    const [result] = await syncAllAccountsReturns({ ...deps(db, client), maxAttempts: 1 });

    expect(result).toMatchObject({
      status: "partially_failed",
      failedReports: [RETURNS_REPORT_TYPES.FBA],
    });
    expect(await count("SELECT count(*)::int AS n FROM order_returns")).toBe(1);
    const state = await testDb.pool.query<{
      last_error: string | null;
      last_success_at: Date | null;
    }>(
      "SELECT last_error, last_success_at FROM sync_state WHERE seller_account_id = $1 AND stream = 'returns'",
      [account.id],
    );
    expect(state.rows[0]?.last_error).toContain("CANCELLED");
    expect(state.rows[0]?.last_success_at).toBeNull();
  });

  it("never retries an authentication error", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    await ensureSellerAccount(db, "Fixture store");
    const sleeps: number[] = [];
    const client = recordingClient(
      () => new SpApiAuthError({ status: 400, code: "invalid_grant" }),
    );

    const [result] = await syncAllAccountsReturns(deps(db, client, sleeps));

    expect(result?.status).toBe("failed");
    expect(client.requests).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("skips an account whose returns lease is held", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db } = testDb;
    const account = await ensureSellerAccount(db, "Fixture store");
    await acquireLease(db, account.id, "returns", 600);
    const client = recordingClient(() => []);

    const [result] = await syncAllAccountsReturns(deps(db, client));

    expect(result?.status).toBe("skipped_lease_held");
    expect(client.requests).toHaveLength(0);
  });

  it("uses each seller account's marketplace_id for returns reports", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const { db, pool } = testDb;
    const first = await ensureSellerAccount(db, "India store");
    const second = await ensureSellerAccount(db, "UK store");
    await pool.query("UPDATE seller_accounts SET marketplace_id = $1 WHERE id = $2", [
      "A1F83G8C2ARO7P",
      second.id,
    ]);

    const seen: { accountId: string; clientMarketplace?: string; marketplaceIds?: string[] }[] = [];
    const results = await syncAllAccountsReturns({
      db,
      createClient: (accountId, clientMarketplace) => ({
        async fetchReportRows(request) {
          seen.push({ accountId, clientMarketplace, marketplaceIds: request.marketplaceIds });
          return [];
        },
      }),
      logger: silentLogger,
      lookbackDays: 30,
      now: () => RUN_AT,
    });

    expect(results.map((r) => r.status)).toEqual(["success", "success"]);
    expect(seen).toEqual([
      {
        accountId: first.id,
        clientMarketplace: "A21TJRUUN4KGV",
        marketplaceIds: ["A21TJRUUN4KGV"],
      },
      {
        accountId: first.id,
        clientMarketplace: "A21TJRUUN4KGV",
        marketplaceIds: ["A21TJRUUN4KGV"],
      },
      {
        accountId: second.id,
        clientMarketplace: "A1F83G8C2ARO7P",
        marketplaceIds: ["A1F83G8C2ARO7P"],
      },
      {
        accountId: second.id,
        clientMarketplace: "A1F83G8C2ARO7P",
        marketplaceIds: ["A1F83G8C2ARO7P"],
      },
    ]);
  });
});
