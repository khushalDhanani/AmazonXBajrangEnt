// Synthetic data only: invented order IDs, SKUs, ASINs, amounts and RMA IDs, laid out with the
// real GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE header. No buyer data.
import { gzipSync } from "node:zlib";
import { acquireLease, ensureSellerAccount, readSyncCursor } from "@amazonxbaj/db";
import { createTestDatabase, type TestDatabase } from "@amazonxbaj/db/testing";
import {
  createSpApiLogger,
  FBA_RETURNS_REPORT_TYPES,
  RETURNS_REPORT_TYPES,
  SpApiAuthError,
  type ReportDownload,
  type ReportRequest,
} from "@amazonxbaj/spapi";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dedupeMfnRows, parseMfnReturnRow } from "../sync/returns-reports/parsers.js";
import {
  reportStream,
  syncAccountReturnsReports,
  type ReturnsReportsClient,
  type ReturnsReportsDeps,
} from "../sync/returns-reports/run.js";

const MFN = RETURNS_REPORT_TYPES.MFN;
const FBA = RETURNS_REPORT_TYPES.FBA;
const NOW = new Date("2026-11-30T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

/** The real MFN header, in the real order. */
const MFN_HEADER = [
  "Order ID",
  "Order date",
  "Return request date",
  "Return request status",
  "Amazon RMA ID",
  "Merchant RMA ID",
  "Label type",
  "Label cost",
  "Currency code",
  "Return carrier",
  "Tracking ID",
  "Label to be paid by",
  "A-to-Z Claim",
  "Is prime",
  "ASIN",
  "Merchant SKU",
  "Item Name",
  "Return quantity",
  "Return Reason",
  "In policy",
  "Return type",
  "Resolution",
  "Invoice number",
  "Return delivery date",
  "Order Amount",
  "Order quantity",
  "SafeT Action reason",
  "SafeT claim id",
  "SafeT claim state",
  "SafeT claim creation time",
  "SafeT claim reimbursement amount",
  "Refunded Amount",
  "Category",
  "Order Item ID",
];

function mfnRow(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    ...Object.fromEntries(MFN_HEADER.map((column) => [column, ""])),
    "Order ID": "408-SYNTH-0000001",
    "Order date": "10-Nov-2026",
    "Return request date": "20-Nov-2026",
    "Return request status": "Approved",
    "Amazon RMA ID": "SYNTHRMA1",
    "Label cost": "45.50",
    "Currency code": "INR",
    "A-to-Z Claim": "N",
    ASIN: "B0SYNTH001",
    "Merchant SKU": "SYN-SKU-1",
    "Item Name": "Café cushion ₹499",
    "Return quantity": "1",
    "Return Reason": "SYNTH-REASON",
    "In policy": "Y",
    "Return type": "C-Returns",
    Resolution: "StandardRefund",
    "Order Amount": "499.00",
    "Order quantity": "2",
    "Refunded Amount": "499.00",
    "Order Item ID": "SYNTH-ITEM-1",
    ...overrides,
  };
}

function tsv(rows: Record<string, string>[], header = MFN_HEADER): string {
  return [header.join("\t"), ...rows.map((row) => header.map((c) => row[c] ?? "").join("\t"))]
    .join("\n")
    .concat("\n");
}

const FBA_HEADER = [
  "return-date",
  "order-id",
  "sku",
  "asin",
  "quantity",
  "reason",
  "status",
  "license-plate-number",
];
const FBA_TSV = tsv(
  [
    {
      "return-date": "2026-11-21T10:00:00+00:00",
      "order-id": "408-SYNTH-FBA0001",
      sku: "SYN-FBA-SKU",
      asin: "B0SYNTHFBA",
      quantity: "1",
      reason: "DEFECTIVE",
      status: "Reimbursed",
      "license-plate-number": "LPN-SYNTH-1",
    },
  ],
  FBA_HEADER,
);

type Script = (request: ReportRequest) => ReportDownload | Error;

function done(text: string, gzip = false): ReportDownload {
  const bytes = gzip ? gzipSync(Buffer.from(text, "utf8")) : Buffer.from(text, "utf8");
  return {
    outcome: "DONE",
    reportId: "R-SYNTH",
    documentId: "D-SYNTH",
    bytes: new Uint8Array(bytes),
    compression: gzip ? "GZIP" : null,
    charset: "utf-8",
    text,
  };
}

interface FakeClient extends ReturnsReportsClient {
  requests: ReportRequest[];
}

function fakeClient(script: Script): FakeClient {
  const requests: ReportRequest[] = [];
  return {
    requests,
    async downloadReport(request, options) {
      requests.push(request);
      await options?.onCreated?.(`R-${requests.length}`);
      const result = script(request);
      if (result instanceof Error) throw result;
      return { ...result, reportId: `R-${requests.length}` };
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
  client: ReturnsReportsClient,
  overrides: Partial<ReturnsReportsDeps> = {},
): ReturnsReportsDeps {
  if (!testDb) throw new Error("no test database");
  return {
    db: testDb.db,
    createClient: () => client,
    logger: createSpApiLogger({ level: "silent" }),
    marketplaceId: "A21TJRUUN4KGV",
    reportTypes: [MFN, FBA],
    overlapDays: 2,
    initialLookbackDays: 90,
    now: () => NOW,
    ...overrides,
  };
}

const TABLES = [
  "report_runs",
  "raw_report_files",
  "returns_mfn",
  "fba_report_rows",
  "order_returns",
  "raw_payloads",
] as const;

async function counts(): Promise<Record<(typeof TABLES)[number], number>> {
  if (!testDb) throw new Error("no test database");
  const result = {} as Record<(typeof TABLES)[number], number>;
  for (const table of TABLES) {
    const res = await testDb.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
    result[table] = res.rows[0]?.n ?? -1;
  }
  return result;
}

async function runStatuses(): Promise<string[]> {
  if (!testDb) throw new Error("no test database");
  const res = await testDb.pool.query<{ status: string }>(
    "SELECT status FROM report_runs ORDER BY window_start, report_type",
  );
  return res.rows.map((row) => row.status);
}

describe("parseMfnReturnRow (real header, synthetic values)", () => {
  it("types every known column and keeps the rest in extra", () => {
    const result = parseMfnReturnRow({ ...mfnRow(), "New Amazon Column": "something" });
    if (!result.ok) throw new Error(result.reason);
    expect(result.row).toMatchObject({
      orderId: "408-SYNTH-0000001",
      orderItemId: "SYNTH-ITEM-1",
      amazonRmaId: "SYNTHRMA1",
      returnRequestDate: new Date("2026-11-19T18:30:00.000Z"),
      labelCostMinor: 4550n,
      orderAmountMinor: 49900n,
      refundedAmountMinor: 49900n,
      currencyCode: "INR",
      returnQuantity: 1,
      orderQuantity: 2,
      itemName: "Café cushion ₹499",
      returnType: "C-Returns",
      inPolicy: "Y",
      aToZClaim: "N",
      safetClaimId: null,
      returnDeliveryDate: null,
      extra: { "New Amazon Column": "something" },
    });
  });

  it("keeps amounts without a currency, and unparseable values, as text in extra", () => {
    const result = parseMfnReturnRow(
      mfnRow({ "Currency code": "", "Return delivery date": "2026/11/25", "Order quantity": "x" }),
    );
    if (!result.ok) throw new Error(result.reason);
    expect(result.row.labelCostMinor).toBeNull();
    expect(result.row.returnDeliveryDate).toBeNull();
    expect(result.row.orderQuantity).toBeNull();
    expect(result.row.extra).toEqual({
      "Label cost": "45.50",
      "Order Amount": "499.00",
      "Refunded Amount": "499.00",
      "Return delivery date": "2026/11/25",
      "Order quantity": "x",
    });
  });

  it("rejects a row without its key, including rows that have no RMA ID only when the key is missing", () => {
    expect(parseMfnReturnRow(mfnRow({ "Amazon RMA ID": "" })).ok).toBe(true);
    expect(parseMfnReturnRow(mfnRow({ "Order Item ID": "" })).ok).toBe(false);
    expect(parseMfnReturnRow(mfnRow({ "Return request date": "soon" })).ok).toBe(false);
  });
});

describe("dedupeMfnRows (synthetic rows)", () => {
  const parsed = (overrides: Record<string, string> = {}) => {
    const result = parseMfnReturnRow(mfnRow(overrides));
    if (!result.ok) throw new Error(result.reason);
    return result.row;
  };

  it("merges repeats of one key (same RMA ID) into the last row", () => {
    const first = parsed({ "Return request status": "Pending" });
    const last = parsed({ "Return request status": "Approved" });
    expect(dedupeMfnRows([first, last])).toEqual([last]);
  });

  it("merges repeats without an RMA ID, like the NULLS NOT DISTINCT key", () => {
    const first = parsed({ "Amazon RMA ID": "", "Return request status": "Pending" });
    const last = parsed({ "Amazon RMA ID": "", "Return request status": "Approved" });
    expect(dedupeMfnRows([first, last])).toEqual([last]);
  });

  it("keeps rows whose RMA ID, order item or request date differ", () => {
    const rows = [
      parsed(),
      parsed({ "Amazon RMA ID": "SYNTHRMA2" }),
      parsed({ "Amazon RMA ID": "" }),
      parsed({ "Order Item ID": "SYNTH-ITEM-2" }),
      parsed({ "Return request date": "26-Nov-2026" }),
    ];
    expect(dedupeMfnRows(rows)).toEqual(rows);
  });
});

describe("returns report ingestion (mocked reports, synthetic rows)", () => {
  it("requests each type in ≤60-day windows and stores runs, raw files and rows", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const account = await ensureSellerAccount(testDb.db, "My store");
    const client = fakeClient((request) =>
      request.reportType === MFN ? done(tsv([mfnRow()]), true) : done(FBA_TSV),
    );

    const result = await syncAccountReturnsReports(deps(client), account.id);
    expect(result.reportTypes.map((r) => [r.reportType, r.outcome, r.windows])).toEqual([
      [MFN, "ok", 2],
      [FBA, "ok", 2],
    ]);
    // 90 days back: a 60-day and a 30-day window, contiguous, ending now.
    const mfnRequests = client.requests.filter((r) => r.reportType === MFN);
    expect(mfnRequests.map((r) => [r.dataStartTime, r.dataEndTime])).toEqual([
      [
        new Date(NOW.getTime() - 90 * DAY_MS).toISOString(),
        new Date(NOW.getTime() - 30 * DAY_MS).toISOString(),
      ],
      [new Date(NOW.getTime() - 30 * DAY_MS).toISOString(), NOW.toISOString()],
    ]);
    expect(await counts()).toMatchObject({
      report_runs: 4,
      raw_report_files: 4,
      returns_mfn: 1,
      fba_report_rows: 1,
      order_returns: 2,
    });
    expect(await runStatuses()).toEqual(["DONE", "DONE", "DONE", "DONE"]);
    expect((await readSyncCursor(testDb.db, account.id, reportStream(MFN)))?.toISOString()).toBe(
      NOW.toISOString(),
    );
    // The raw file is the gzip as downloaded.
    const raw = await testDb.pool.query<{ compression: string; byte_size: number }>(
      "SELECT compression, byte_size FROM raw_report_files WHERE report_type = $1 LIMIT 1",
      [MFN],
    );
    expect(raw.rows[0]?.compression).toBe("GZIP");
  });

  it("is idempotent: the same range twice leaves the same rows, and a newer status updates the row", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const account = await ensureSellerAccount(testDb.db, "My store");
    let status = "Approved";
    const client = fakeClient((request) =>
      request.reportType === MFN
        ? done(
            tsv([
              mfnRow({ "Return request status": status }),
              mfnRow({ "Order Item ID": "SYNTH-ITEM-2", "Amazon RMA ID": "" }),
            ]),
          )
        : done(FBA_TSV),
    );
    const range = { from: new Date("2026-10-01T00:00:00Z"), to: new Date("2026-11-01T00:00:00Z") };

    await syncAccountReturnsReports(deps(client, { range }), account.id);
    const first = await counts();
    await syncAccountReturnsReports(deps(client, { range }), account.id);
    const second = await counts();

    // Same data twice: every data table is identical; only the run log and raw files grow.
    expect({ ...second, report_runs: 0, raw_report_files: 0 }).toEqual({
      ...first,
      report_runs: 0,
      raw_report_files: 0,
    });
    expect(second.report_runs).toBe(first.report_runs * 2);
    expect(first.returns_mfn).toBe(2);

    // A later report with a new status updates the same row, and keeps one more raw version.
    status = "Closed";
    await syncAccountReturnsReports(deps(client, { range }), account.id);
    const third = await counts();
    expect(third.returns_mfn).toBe(2);
    expect(third.order_returns).toBe(first.order_returns);
    expect(third.raw_payloads).toBe(first.raw_payloads + 1);
    const updated = await testDb.pool.query<{ return_request_status: string }>(
      "SELECT return_request_status FROM returns_mfn WHERE order_item_id = 'SYNTH-ITEM-1'",
    );
    expect(updated.rows).toEqual([{ return_request_status: "Closed" }]);
  });

  it("records CANCELLED, FATAL, unknown statuses and timeouts without crashing or moving the cursor", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const account = await ensureSellerAccount(testDb.db, "My store");
    const outcomes: ReportDownload[] = [
      { outcome: "TERMINAL", reportId: "x", status: "CANCELLED" },
      { outcome: "TERMINAL", reportId: "x", status: "FATAL" },
      { outcome: "TERMINAL", reportId: "x", status: "DONE_NO_DATA" },
      { outcome: "TIMED_OUT", reportId: "x", status: "IN_PROGRESS" },
    ];
    for (const outcome of outcomes) {
      const client = fakeClient((request) =>
        request.reportType === FBA ? outcome : done(tsv([mfnRow()])),
      );
      const result = await syncAccountReturnsReports(
        deps(client, { range: { from: new Date("2026-11-01T00:00:00Z"), to: NOW } }),
        account.id,
      );
      // The FBA type is not DONE; the MFN type in the same run still succeeds.
      expect(result.reportTypes.map((r) => r.outcome)).toEqual(["ok", "not_done"]);
    }
    const res = await testDb.pool.query<{ status: string }>(
      "SELECT status FROM report_runs WHERE report_type = $1 ORDER BY requested_at",
      [FBA],
    );
    expect(res.rows.map((row) => row.status)).toEqual([
      "CANCELLED",
      "FATAL",
      "DONE_NO_DATA",
      "TIMED_OUT",
    ]);
    expect(await readSyncCursor(testDb.db, account.id, reportStream(FBA))).toBeNull();
    const state = await testDb.pool.query<{ last_error: string; lease_until: Date | null }>(
      "SELECT last_error, lease_until FROM sync_state WHERE stream = $1",
      [reportStream(FBA)],
    );
    expect(state.rows[0]?.last_error).toContain("TIMED_OUT");
    expect(state.rows[0]?.lease_until).toBeNull();
  });

  it("records a failed request as FAILED, and stops the run on an authentication error", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const account = await ensureSellerAccount(testDb.db, "My store");
    const failing = fakeClient((request) =>
      request.reportType === MFN ? new Error("network down") : done(FBA_TSV),
    );
    const result = await syncAccountReturnsReports(
      deps(failing, { range: { from: new Date("2026-11-01T00:00:00Z"), to: NOW } }),
      account.id,
    );
    expect(result.reportTypes.map((r) => r.outcome)).toEqual(["failed", "ok"]);
    expect(await runStatuses()).toContain("FAILED");

    const auth = fakeClient(() => new SpApiAuthError({ status: 401, message: "denied" }));
    await expect(syncAccountReturnsReports(deps(auth), account.id)).rejects.toBeInstanceOf(
      SpApiAuthError,
    );
  });

  it("dry run requests and parses but writes nothing", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const account = await ensureSellerAccount(testDb.db, "My store");
    const client = fakeClient((request) =>
      request.reportType === MFN
        ? done(tsv([mfnRow(), mfnRow({ "Order Item ID": "" })]))
        : done(FBA_TSV),
    );
    const result = await syncAccountReturnsReports(deps(client, { dryRun: true }), account.id);
    expect(result.dryRun).toBe(true);
    expect(result.reportTypes[0]).toMatchObject({ outcome: "ok", rowsParsed: 4, rowsSkipped: 2 });
    expect(client.requests.length).toBe(4);
    expect(await counts()).toEqual({
      report_runs: 0,
      raw_report_files: 0,
      returns_mfn: 0,
      fba_report_rows: 0,
      order_returns: 0,
      raw_payloads: 0,
    });
    expect(await readSyncCursor(testDb.db, account.id, reportStream(MFN))).toBeNull();
  });

  it("next run starts 2 days before the high-water mark, and skips a type whose lease is held", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const account = await ensureSellerAccount(testDb.db, "My store");
    const client = fakeClient(() => done(tsv([mfnRow()])));
    await syncAccountReturnsReports(deps(client, { reportTypes: [MFN] }), account.id);

    const later = new Date(NOW.getTime() + 7 * DAY_MS);
    const next = fakeClient(() => done(tsv([mfnRow()])));
    await syncAccountReturnsReports(
      deps(next, { reportTypes: [MFN], now: () => later }),
      account.id,
    );
    expect(next.requests.map((r) => [r.dataStartTime, r.dataEndTime])).toEqual([
      [new Date(NOW.getTime() - 2 * DAY_MS).toISOString(), later.toISOString()],
    ]);

    await acquireLease(testDb.db, account.id, reportStream(FBA_RETURNS_REPORT_TYPES[1]), 60);
    const held = await syncAccountReturnsReports(
      deps(
        fakeClient(() => done("")),
        { reportTypes: [FBA_RETURNS_REPORT_TYPES[1]] },
      ),
      account.id,
    );
    expect(held.reportTypes[0]?.outcome).toBe("skipped_lease_held");
  });

  it("stores two RMAs of one item on the same day as two rows, and merges repeats", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const account = await ensureSellerAccount(testDb.db, "My store");
    const report = tsv([
      mfnRow({ "Return request status": "Pending" }),
      mfnRow({ "Return request status": "Approved" }),
      mfnRow({ "Amazon RMA ID": "SYNTHRMA2" }),
    ]);
    const result = await syncAccountReturnsReports(
      deps(
        fakeClient(() => done(report)),
        { reportTypes: [MFN], range: { from: new Date("2026-11-01T00:00:00Z"), to: NOW } },
      ),
      account.id,
    );

    const mfn = result.reportTypes[0];
    expect(mfn?.outcome).toBe("ok");
    expect(mfn?.rowsParsed).toBe(3);
    expect(mfn?.rowsSkipped).toBe(0);
    expect(mfn?.problems).toEqual([]);
    const stored = await testDb.pool.query<{
      amazon_rma_id: string;
      return_request_status: string;
    }>("SELECT amazon_rma_id, return_request_status FROM returns_mfn ORDER BY amazon_rma_id");
    expect(stored.rows).toEqual([
      { amazon_rma_id: "SYNTHRMA1", return_request_status: "Approved" },
      { amazon_rma_id: "SYNTHRMA2", return_request_status: expect.any(String) },
    ]);
    expect((await counts()).order_returns).toBe(2);
    expect((await readSyncCursor(testDb.db, account.id, reportStream(MFN)))?.toISOString()).toBe(
      NOW.toISOString(),
    );
  });

  it("a later report updates a row without an RMA ID instead of adding a second one", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const account = await ensureSellerAccount(testDb.db, "My store");
    const range = { from: new Date("2026-11-01T00:00:00Z"), to: NOW };
    for (const status of ["Pending", "Approved"]) {
      const report = tsv([mfnRow({ "Amazon RMA ID": "", "Return request status": status })]);
      await syncAccountReturnsReports(
        deps(
          fakeClient(() => done(report)),
          { reportTypes: [MFN], range },
        ),
        account.id,
      );
    }
    const stored = await testDb.pool.query<{
      amazon_rma_id: string | null;
      return_request_status: string;
    }>("SELECT amazon_rma_id, return_request_status FROM returns_mfn");
    expect(stored.rows).toEqual([{ amazon_rma_id: null, return_request_status: "Approved" }]);
  });

  it("a backfill of an older range never moves the high-water mark backwards", async (ctx) => {
    if (!testDb) return ctx.skip(skipReason);
    const account = await ensureSellerAccount(testDb.db, "My store");
    await syncAccountReturnsReports(
      deps(
        fakeClient(() => done(tsv([mfnRow()]))),
        { reportTypes: [MFN] },
      ),
      account.id,
    );

    const backfill = await syncAccountReturnsReports(
      deps(
        fakeClient(() => done(tsv([mfnRow()]))),
        {
          reportTypes: [MFN],
          range: { from: new Date("2026-06-01T00:00:00Z"), to: new Date("2026-07-01T00:00:00Z") },
        },
      ),
      account.id,
    );
    expect(backfill.reportTypes[0]?.outcome).toBe("ok");
    expect((await readSyncCursor(testDb.db, account.id, reportStream(MFN)))?.toISOString()).toBe(
      NOW.toISOString(),
    );
  });
});
