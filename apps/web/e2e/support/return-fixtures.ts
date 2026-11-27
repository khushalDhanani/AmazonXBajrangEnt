import type { OrderReturnInput } from "@amazonxbaj/db";

/**
 * SYNTHETIC TEST FIXTURES: NOT REAL AMAZON RETURNS. Return events for orders in
 * ORDER_FIXTURES, used only by the E2E harness.
 * - 408-1000002-2222222 (MERCHANT, 2 units): 1 unit returned, so "Partially returned".
 * - 408-1000003-3333333 (AMAZON, 1 unit): 1 unit returned, so "Returned".
 */
export const RETURN_FIXTURES: readonly OrderReturnInput[] = [
  {
    fulfillmentType: "MFN",
    amazonOrderId: "408-1000002-2222222",
    sku: "KURTI-RD-L",
    asin: null,
    returnEventId: "RMA-TEST-0001",
    returnDate: new Date("2026-11-24T06:30:00.000Z"),
    quantity: 1,
    reason: "SIZE_TOO_SMALL",
    status: "Approved",
    resolution: "StandardRefund",
    rmaId: "RMA-TEST-0001",
    refundAmountMinor: 84900n,
    currency: "INR",
    reportType: "GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE",
  },
  {
    fulfillmentType: "FBA",
    amazonOrderId: "408-1000003-3333333",
    sku: "SAREE-SLK-MR",
    asin: null,
    returnEventId: "LPN-TEST-0001",
    returnDate: new Date("2026-11-25T09:00:00.000Z"),
    quantity: 1,
    reason: "DEFECTIVE",
    status: "Unit returned to inventory",
    resolution: null,
    rmaId: null,
    refundAmountMinor: null,
    currency: null,
    reportType: "GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA",
  },
];
