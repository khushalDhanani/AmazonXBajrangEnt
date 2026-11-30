import { RETURNS_REPORT_TYPES, type ReportRow } from "@amazonxbaj/spapi";
import { describe, expect, it } from "vitest";
import {
  mapFbaReturnRow,
  mapMfnReturnRow,
  parseMfnReportDate,
  reportWindows,
} from "../sync/returns-sync.js";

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
