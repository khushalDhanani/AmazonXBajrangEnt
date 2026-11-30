// Synthetic data only: ORDER_FIXTURES and invented keys.
import type { Order } from "@amazonxbaj/shared";
import { ORDER_FIXTURES } from "@amazonxbaj/shared/testing";
import { describe, expect, it } from "vitest";
import { redactPii } from "../index.ts";

/**
 * Every top-level Order field we store in raw_payloads and show in the raw JSON box, reviewed for
 * buyer data. `satisfies` makes tsc fail when a field is added to Order until it is reviewed here.
 */
const REVIEWED_ORDER_KEYS = {
  orderId: true,
  orderAliases: true,
  createdTime: true,
  lastUpdatedTime: true,
  salesChannel: true,
  orderItems: true,
  fulfillment: true,
  proceeds: true,
  packages: true,
  programs: true,
} as const satisfies Record<keyof Order, true>;

function unreviewedKeys(payload: object): string[] {
  return Object.keys(payload).filter((key) => !(key in REVIEWED_ORDER_KEYS));
}

describe("redactPii and the order fields we keep", () => {
  it("leaves only reviewed top-level keys in every redacted fixture order", () => {
    for (const order of ORDER_FIXTURES) {
      expect(unreviewedKeys(redactPii(order)), order.orderId).toEqual([]);
    }
  });

  it("strips buyer and recipient, and flags any other unknown top-level key", () => {
    const payload = {
      ...ORDER_FIXTURES[0],
      buyer: { buyerName: "Synthetic" },
      recipient: { deliveryAddress: { city: "Synthetic" } },
      giftMessage: "Synthetic",
    };
    const redacted = redactPii(payload);
    expect(redacted).not.toHaveProperty("buyer");
    expect(redacted).not.toHaveProperty("recipient");
    // The denylist keeps unknown keys (raw payloads must preserve unmapped fields), so a new
    // Amazon field such as a gift message shows up here and must be reviewed before it is shown.
    expect(unreviewedKeys(redacted)).toEqual(["giftMessage"]);
  });
});
