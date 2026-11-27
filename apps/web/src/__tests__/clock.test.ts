import { describe, expect, it } from "vitest";
import { getServerNow } from "../server/clock";

describe("getServerNow", () => {
  it("uses DASHBOARD_NOW_ISO only in mock mode when valid", () => {
    expect(
      getServerNow({
        SPAPI_MODE: "mock",
        DASHBOARD_NOW_ISO: "2026-11-27T12:00:00.000Z",
      }).toISOString(),
    ).toBe("2026-11-27T12:00:00.000Z");

    expect(getServerNow({ DASHBOARD_NOW_ISO: "2026-11-27T12:00:00.000Z" }).toISOString()).toBe(
      "2026-11-27T12:00:00.000Z",
    );

    const liveDate = getServerNow({
      SPAPI_MODE: "live",
      DASHBOARD_NOW_ISO: "2020-01-01T00:00:00.000Z",
    });
    expect(liveDate.getUTCFullYear()).toBeGreaterThanOrEqual(2026);
  });

  it("ignores invalid or empty DASHBOARD_NOW_ISO", () => {
    const now = getServerNow({ SPAPI_MODE: "mock", DASHBOARD_NOW_ISO: "not-a-date" });
    expect(Number.isNaN(now.getTime())).toBe(false);
    expect(now.getUTCFullYear()).toBeGreaterThanOrEqual(2026);
  });
});
