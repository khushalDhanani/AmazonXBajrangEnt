import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ShipmentSection } from "../components/order-detail/shipment-section";
import {
  buildShipmentTimeline,
  getShipmentException,
  type ShipmentPackage,
} from "../components/order-detail/shipment-timeline";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

function makePkg(overrides: Partial<ShipmentPackage> = {}): ShipmentPackage {
  return {
    id: "pkg-1",
    sellerAccountId: "seller-1",
    orderId: "order-1",
    packageReferenceId: "PKG-REF-1",
    carrier: "ATS",
    trackingNumber: "13371906190355",
    shippingService: "Std IN EZ National COD",
    status: "IN_TRANSIT",
    detailedStatus: "PICKED_UP",
    packageCreatedTime: new Date("2026-12-09T06:00:00Z"),
    shipTime: new Date("2026-12-09T08:45:00Z"),
    createdAt: new Date("2026-12-09T06:00:00Z"),
    updatedAt: new Date("2026-12-09T09:00:00Z"),
    ...overrides,
  };
}

describe("shipment-timeline", () => {
  const orderCreated = new Date("2026-12-09T01:33:00Z");

  it("builds timeline steps from actual statuses without fabricating missing timestamps", () => {
    const steps = buildShipmentTimeline(makePkg(), orderCreated);
    expect(steps.map((s) => s.label)).toEqual([
      "Order placed",
      "Shipment created",
      "Picked up",
      "In transit",
      "Delivered",
    ]);
    expect(steps.find((s) => s.key === "order_placed")?.timestamp).toEqual(orderCreated);
    expect(steps.find((s) => s.key === "in_transit")?.state).toBe("current");
    expect(steps.find((s) => s.key === "in_transit")?.timestamp).toBeNull();
    expect(steps.find((s) => s.key === "delivered")?.state).toBe("upcoming");
  });

  it("marks all steps completed and includes Out for delivery when DELIVERED", () => {
    const steps = buildShipmentTimeline(
      makePkg({ status: "DELIVERED", detailedStatus: "DELIVERED" }),
      orderCreated,
    );
    expect(steps.some((s) => s.key === "out_for_delivery")).toBe(true);
    expect(steps.every((s) => s.state === "completed")).toBe(true);
  });

  it("detects shipment exceptions accurately", () => {
    expect(getShipmentException(makePkg({ status: "CANCELLED" }))?.title).toBe(
      "Shipment cancelled",
    );
    expect(getShipmentException(makePkg({ status: "UNDELIVERABLE" }))?.title).toBe(
      "Delivery failed",
    );
    expect(getShipmentException(makePkg({ detailedStatus: "DELAYED" }))?.title).toBe(
      "Shipment delayed",
    );
    expect(getShipmentException(makePkg({ detailedStatus: "PICKUP_FAILED" }))?.title).toBe(
      "Pickup failed",
    );
    expect(getShipmentException(makePkg({ detailedStatus: "RETURNED_TO_SELLER" }))?.title).toBe(
      "Returned to seller",
    );
    expect(getShipmentException(makePkg({ trackingNumber: null }))?.title).toBe(
      "Tracking information unavailable",
    );
    expect(getShipmentException(makePkg())).toBeNull();
  });

  it("renders multiple packages and empty state cleanly", () => {
    const multiHtml = renderToStaticMarkup(
      createElement(ShipmentSection, {
        packages: [
          makePkg({ id: "p1", trackingNumber: "TRK-1", status: "DELIVERED" }),
          makePkg({
            id: "p2",
            trackingNumber: "TRK-2",
            status: "IN_TRANSIT",
            detailedStatus: "DELAYED",
          }),
        ],
        orderCreatedTime: orderCreated,
        deliverByLatest: new Date("2026-12-18T18:29:00Z"),
      }),
    );
    expect(multiHtml).toContain("TRK-1");
    expect(multiHtml).toContain("TRK-2");
    expect(multiHtml).toContain("Delivered");
    expect(multiHtml).toContain("In transit");
    expect(multiHtml).toContain("Shipment delayed");

    const emptyHtml = renderToStaticMarkup(
      createElement(ShipmentSection, {
        packages: [],
        orderCreatedTime: orderCreated,
        deliverByLatest: null,
      }),
    );
    expect(emptyHtml).toContain("Tracking information unavailable");
  });
});
