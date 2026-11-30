import type { ReturnsMfnInput } from "@amazonxbaj/db";
import type { ReportRow } from "@amazonxbaj/spapi";
import { amountMinor, parseMfnReportDate, text } from "../returns-sync.js";

type Kind = "text" | "date" | "integer" | "money";

/**
 * Columns of GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE as seen in a real India report (the docs
 * list display names only). Any other column is kept in `extra`.
 */
const MFN_COLUMNS: Record<string, { field: keyof ReturnsMfnInput; kind: Kind }> = {
  "Order ID": { field: "orderId", kind: "text" },
  "Order Item ID": { field: "orderItemId", kind: "text" },
  "Return request date": { field: "returnRequestDate", kind: "date" },
  "Order date": { field: "orderDate", kind: "date" },
  "Return request status": { field: "returnRequestStatus", kind: "text" },
  "Amazon RMA ID": { field: "amazonRmaId", kind: "text" },
  "Merchant RMA ID": { field: "merchantRmaId", kind: "text" },
  "Label type": { field: "labelType", kind: "text" },
  "Label cost": { field: "labelCostMinor", kind: "money" },
  "Currency code": { field: "currencyCode", kind: "text" },
  "Return carrier": { field: "returnCarrier", kind: "text" },
  "Tracking ID": { field: "trackingId", kind: "text" },
  "Label to be paid by": { field: "labelToBePaidBy", kind: "text" },
  "A-to-Z Claim": { field: "aToZClaim", kind: "text" },
  "Is prime": { field: "isPrime", kind: "text" },
  ASIN: { field: "asin", kind: "text" },
  "Merchant SKU": { field: "merchantSku", kind: "text" },
  "Item Name": { field: "itemName", kind: "text" },
  "Return quantity": { field: "returnQuantity", kind: "integer" },
  "Return Reason": { field: "returnReason", kind: "text" },
  "In policy": { field: "inPolicy", kind: "text" },
  "Return type": { field: "returnType", kind: "text" },
  Resolution: { field: "resolution", kind: "text" },
  "Invoice number": { field: "invoiceNumber", kind: "text" },
  "Return delivery date": { field: "returnDeliveryDate", kind: "date" },
  "Order Amount": { field: "orderAmountMinor", kind: "money" },
  "Order quantity": { field: "orderQuantity", kind: "integer" },
  "SafeT Action reason": { field: "safetActionReason", kind: "text" },
  "SafeT claim id": { field: "safetClaimId", kind: "text" },
  "SafeT claim state": { field: "safetClaimState", kind: "text" },
  "SafeT claim creation time": { field: "safetClaimCreationTime", kind: "date" },
  "SafeT claim reimbursement amount": {
    field: "safetClaimReimbursementAmountMinor",
    kind: "money",
  },
  "Refunded Amount": { field: "refundedAmountMinor", kind: "money" },
  Category: { field: "category", kind: "text" },
};

export type MfnParseResult = { ok: true; row: ReturnsMfnInput } | { ok: false; reason: string };

/**
 * Maps one MFN returns row. Values that cannot be typed (an unparseable date or number, or an
 * amount without a currency code) stay as text in `extra` under their column name, so nothing
 * is dropped. Rows without the key (order ID, order item ID, return request date) are rejected.
 */
export function parseMfnReturnRow(raw: ReportRow): MfnParseResult {
  const currency = text(raw, "Currency code");
  const extra: Record<string, string> = {};
  const values: Partial<Record<keyof ReturnsMfnInput, unknown>> = {};

  for (const [column, cell] of Object.entries(raw)) {
    const spec = MFN_COLUMNS[column];
    const value = cell.trim();
    if (!spec) {
      if (value !== "") extra[column] = cell;
      continue;
    }
    if (value === "") {
      values[spec.field] = null;
      continue;
    }
    let typed: unknown = value;
    if (spec.kind === "date") typed = parseMfnReportDate(value);
    if (spec.kind === "integer") typed = /^\d+$/.test(value) ? Number(value) : null;
    if (spec.kind === "money") typed = amountMinor(value, currency);
    if (typed === null) extra[column] = cell;
    values[spec.field] = typed;
  }

  if (!values.orderId || !values.orderItemId || !(values.returnRequestDate instanceof Date)) {
    return { ok: false, reason: "missing Order ID, Order Item ID or a valid Return request date" };
  }
  return { ok: true, row: { ...(values as ReturnsMfnInput), extra } };
}

/**
 * Keeps the last row for each returns_mfn key (order ID, order item ID, return request date), so
 * one upsert batch never hits the same key twice. Dropped rows with the same Amazon RMA ID are
 * plain repeats; dropped rows with a different RMA ID are returned as `conflicts`, because the
 * key cannot hold both (they remain in the raw report file, raw_payloads and order_returns).
 */
export function dedupeMfnRows(rows: readonly ReturnsMfnInput[]): {
  rows: ReturnsMfnInput[];
  conflicts: ReturnsMfnInput[];
} {
  const lastByKey = new Map<string, ReturnsMfnInput>();
  const conflicts: ReturnsMfnInput[] = [];
  for (const row of rows) {
    const key = `${row.orderId} ${row.orderItemId} ${row.returnRequestDate.toISOString()}`;
    const previous = lastByKey.get(key);
    if (previous && (previous.amazonRmaId ?? null) !== (row.amazonRmaId ?? null)) {
      conflicts.push(previous);
    }
    lastByKey.set(key, row);
  }
  return { rows: [...lastByKey.values()], conflicts };
}
