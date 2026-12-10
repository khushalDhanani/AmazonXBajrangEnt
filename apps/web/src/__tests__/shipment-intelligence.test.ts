import type { OrderListPackagePreview } from "@amazonxbaj/db";
import { describe, expect, it } from "vitest";
import {
  deriveAttentionInfo,
  deriveShipmentIndicator,
} from "../components/orders/shipment-intelligence";

function makePkg(overrides: Partial<OrderListPackagePreview> = {}): OrderListPackagePreview {
  return {
    trackingNumber: "TRK-100",
    carrier: "ATS",
    status: null,
    detailedStatus: null,
    packageCreatedTime: null,
    shipTime: null,
    ...overrides,
  };
}

describe("deriveShipmentIndicator", () => {
  it("distinguishes all shipment states without confusing order status with package status", () => {
    expect(deriveShipmentIndicator([], "UNSHIPPED", "UNSHIPPED").label).toBe("Awaiting shipment");
    expect(
      deriveShipmentIndicator(
        [makePkg({ packageCreatedTime: "2026-12-09T10:00:00Z", status: "PENDING" })],
        "UNSHIPPED",
        "UNSHIPPED",
      ).label,
    ).toBe("Shipment created");
    expect(
      deriveShipmentIndicator([makePkg({ shipTime: "2026-12-09T12:00:00Z" })], "SHIPPED", "SHIPPED")
        .label,
    ).toBe("Picked up");
    expect(
      deriveShipmentIndicator([makePkg({ status: "IN_TRANSIT" })], "SHIPPED", "SHIPPED").label,
    ).toBe("In transit");
    expect(
      deriveShipmentIndicator(
        [makePkg({ status: "IN_TRANSIT", detailedStatus: "OUT_FOR_DELIVERY" })],
        "SHIPPED",
        "SHIPPED",
      ).label,
    ).toBe("Out for delivery");
    expect(
      deriveShipmentIndicator([makePkg({ status: "DELIVERED" })], "SHIPPED", "DELIVERED").label,
    ).toBe("Delivered");
    expect(
      deriveShipmentIndicator([makePkg({ status: "UNDELIVERABLE" })], "SHIPPED", "SHIPPED").label,
    ).toBe("Delivery failed");
    expect(
      deriveShipmentIndicator([makePkg({ status: "DELIVERED" })], "SHIPPED", "RETURNED").label,
    ).toBe("Returned");
    expect(deriveShipmentIndicator([], "SHIPPED", "SHIPPED").label).toBe("Tracking unavailable");
  });
});

describe("deriveAttentionInfo", () => {
  const nowIso = "2026-12-10T10:00:00.000Z";

  it("does not flag ordinary unshipped orders whose ship-by deadline is > 24h away", () => {
    const info = deriveAttentionInfo({
      fulfillmentStatus: "UNSHIPPED",
      displayStatus: "UNSHIPPED",
      fulfilledBy: "MERCHANT",
      shipByLatestIso: "2026-12-13T10:00:00.000Z",
      packages: [],
      nowIso,
    });
    expect(info).toBeNull();
  });

  it("flags approaching and missed ship-by deadlines", () => {
    const approaching = deriveAttentionInfo({
      fulfillmentStatus: "UNSHIPPED",
      displayStatus: "UNSHIPPED",
      fulfilledBy: "MERCHANT",
      shipByLatestIso: "2026-12-10T18:00:00.000Z",
      packages: [],
      nowIso,
    });
    expect(approaching?.reason).toBe("Approaching ship-by deadline");
    expect(approaching?.tone).toBe("warning");
    expect(approaching?.deadlineLabel).toContain("Due in 8h");

    const missed = deriveAttentionInfo({
      fulfillmentStatus: "UNSHIPPED",
      displayStatus: "UNSHIPPED",
      fulfilledBy: "MERCHANT",
      shipByLatestIso: "2026-12-10T06:00:00.000Z",
      packages: [],
      nowIso,
    });
    expect(missed?.reason).toBe("Missed ship-by deadline");
    expect(missed?.tone).toBe("danger");
    expect(missed?.deadlineLabel).toContain("Overdue by 4h");
  });

  it("flags pickup failure, delivery failure, shipment delayed, and missing merchant tracking", () => {
    expect(
      deriveAttentionInfo({
        fulfillmentStatus: "UNSHIPPED",
        displayStatus: "UNSHIPPED",
        fulfilledBy: "MERCHANT",
        shipByLatestIso: null,
        packages: [makePkg({ detailedStatus: "PICKUP_FAILED" })],
        nowIso,
      })?.reason,
    ).toBe("Pickup failed");

    expect(
      deriveAttentionInfo({
        fulfillmentStatus: "SHIPPED",
        displayStatus: "SHIPPED",
        fulfilledBy: "MERCHANT",
        shipByLatestIso: null,
        packages: [makePkg({ status: "UNDELIVERABLE" })],
        nowIso,
      })?.reason,
    ).toBe("Delivery failed");

    expect(
      deriveAttentionInfo({
        fulfillmentStatus: "SHIPPED",
        displayStatus: "SHIPPED",
        fulfilledBy: "MERCHANT",
        shipByLatestIso: null,
        packages: [makePkg({ detailedStatus: "CARRIER_DELAYED" })],
        nowIso,
      })?.reason,
    ).toBe("Shipment delayed");

    expect(
      deriveAttentionInfo({
        fulfillmentStatus: "SHIPPED",
        displayStatus: "SHIPPED",
        fulfilledBy: "MERCHANT",
        shipByLatestIso: null,
        packages: [],
        nowIso,
      })?.reason,
    ).toBe("Missing tracking number");
  });
});
