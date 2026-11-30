import {
  saveOrderReturns,
  saveRawPayload,
  toMinorUnits,
  type Database,
  type OrderReturnInput,
} from "@amazonxbaj/db";
import { RETURNS_REPORT_TYPES, type ReportRow } from "@amazonxbaj/spapi";
import { parseIstDay } from "@amazonxbaj/shared";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Splits [start, end) into consecutive windows of at most `maxDays`. */
export function reportWindows(
  start: Date,
  end: Date,
  maxDays: number,
): { start: Date; end: Date }[] {
  const windows: { start: Date; end: Date }[] = [];
  for (let from = start.getTime(); from < end.getTime(); from += maxDays * DAY_MS) {
    windows.push({
      start: new Date(from),
      end: new Date(Math.min(from + maxDays * DAY_MS, end.getTime())),
    });
  }
  return windows;
}

/** A trimmed cell value, or null when blank or absent. */
export function text(row: ReportRow, key: string): string | null {
  const value = row[key]?.trim();
  return value ? value : null;
}

const MONTHS: Record<string, string> = {
  Jan: "01",
  Feb: "02",
  Mar: "03",
  Apr: "04",
  May: "05",
  Jun: "06",
  Jul: "07",
  Aug: "08",
  Sep: "09",
  Oct: "10",
  Nov: "11",
  Dec: "12",
};

/**
 * MFN report dates look like "26-Nov-2026" with no time or zone (seen in real reports; the
 * format is not documented). Stored as that calendar day at 00:00 Asia/Kolkata; anything else
 * becomes null and the raw row keeps the original text.
 */
export function parseMfnReportDate(value: string | null): Date | null {
  const match = value ? /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(value) : null;
  const month = match?.[2] ? MONTHS[match[2]] : undefined;
  if (!match || !month) return null;
  const iso = `${match[3]}-${month}-${match[1]}`;
  // Reject impossible days such as 31-Feb (Date would roll them over).
  try {
    return parseIstDay(iso);
  } catch {
    return null;
  }
}

/** Integer minor units, or null when the amount or currency is missing or invalid. */
export function amountMinor(amount: string | null, currency: string | null): bigint | null {
  if (!amount || !currency) return null;
  try {
    return toMinorUnits(amount, currency);
  } catch {
    return null;
  }
}

/**
 * Maps one MFN returns row of GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE. Header names are the
 * documented display names, confirmed against real report files. Returns null when a row lacks
 * the order ID, SKU or a return-event identifier (RMA ID, or order item + request date).
 */
export function mapMfnReturnRow(row: ReportRow): OrderReturnInput | null {
  const amazonOrderId = text(row, "Order ID");
  const sku = text(row, "Merchant SKU");
  const rmaId = text(row, "Amazon RMA ID");
  const requestDate = text(row, "Return request date");
  const eventBasis = text(row, "Order Item ID") ?? sku;
  const returnEventId =
    rmaId ?? (requestDate && eventBasis ? `${eventBasis}@${requestDate}` : null);
  if (!amazonOrderId || !sku || !returnEventId) return null;

  const quantityText = text(row, "Return quantity");
  const currency = text(row, "Currency code");
  const refundAmountMinor = amountMinor(text(row, "Refunded Amount"), currency);
  return {
    fulfillmentType: "MFN",
    amazonOrderId,
    sku,
    asin: text(row, "ASIN"),
    returnEventId,
    returnDate: parseMfnReportDate(requestDate),
    quantity: quantityText && /^\d+$/.test(quantityText) ? Number(quantityText) : null,
    reason: text(row, "Return Reason"),
    status: text(row, "Return request status"),
    resolution: text(row, "Resolution"),
    rmaId,
    refundAmountMinor,
    currency: refundAmountMinor === null ? null : currency,
    reportType: RETURNS_REPORT_TYPES.MFN,
  };
}

/**
 * Maps one FBA customer returns row using the documented column keys of
 * GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA. The report has no RMA ID, refund amount or
 * resolution, so those stay null. Returns null when a row lacks the order ID, SKU or any
 * return-event identifier.
 */
export function mapFbaReturnRow(row: ReportRow): OrderReturnInput | null {
  const amazonOrderId = text(row, "order-id");
  const sku = text(row, "sku");
  const returnDateText = text(row, "return-date");
  const returnEventId = text(row, "license-plate-number") ?? returnDateText;
  if (!amazonOrderId || !sku || !returnEventId) return null;

  const parsedDate = returnDateText ? Date.parse(returnDateText) : Number.NaN;
  const quantityText = text(row, "quantity");
  return {
    fulfillmentType: "FBA",
    amazonOrderId,
    sku,
    asin: text(row, "asin"),
    returnEventId,
    returnDate: Number.isNaN(parsedDate) ? null : new Date(parsedDate),
    quantity: quantityText && /^\d+$/.test(quantityText) ? Number(quantityText) : null,
    reason: text(row, "reason"),
    status: text(row, "status"),
    resolution: null,
    rmaId: null,
    refundAmountMinor: null,
    currency: null,
    reportType: RETURNS_REPORT_TYPES.FBA,
  };
}

/** Maps a returns report row by report type. */
export function mapReturnRow(reportType: string, row: ReportRow): OrderReturnInput | null {
  return reportType === RETURNS_REPORT_TYPES.MFN ? mapMfnReturnRow(row) : mapFbaReturnRow(row);
}

/**
 * Saves every returns report row raw, then upserts the mappable return events. Rows without an
 * order ID, SKU or return-event identifier are counted as skipped (they stay stored raw).
 */
export async function saveReturnsReportRows(
  db: Database,
  accountId: string,
  reportType: string,
  rows: ReportRow[],
): Promise<{ returnsSaved: number; rowsSkipped: number }> {
  for (const row of rows) {
    await saveRawPayload(db, {
      sellerAccountId: accountId,
      source: `returns_report_${reportType}`,
      externalId: reportType,
      payload: row,
    });
  }
  const mapped = rows.map((row) => mapReturnRow(reportType, row));
  const valid = mapped.filter((input): input is OrderReturnInput => input !== null);
  return {
    returnsSaved: await saveOrderReturns(db, accountId, valid),
    rowsSkipped: mapped.length - valid.length,
  };
}
