import { describe, expect, it } from "vitest";
import { loadWorkerConfig } from "../config.js";

describe("loadWorkerConfig", () => {
  it("uses defaults when variables are unset or empty", () => {
    expect(loadWorkerConfig({})).toEqual({
      syncIntervalMinutes: 15,
      syncBackfillDays: 30,
      syncOverlapMinutes: 5,
      returnsLookbackDays: 60,
      returnsOverlapDays: 2,
      returnsOptionalMfnReports: [],
      returnsFbaEnabled: false,
      reportsCharset: undefined,
      financesSyncIntervalMinutes: 60,
      financesLookbackDays: 30,
      rawPayloadRetentionDays: 90,
      orderSyncFailureRetentionDays: 30,
      syncScheduleEnabled: false,
      listingsSyncOnStart: false,
    });
    expect(loadWorkerConfig({ SYNC_INTERVAL_MINUTES: " " }).syncIntervalMinutes).toBe(15);
  });

  it("parses integer overrides and allows a zero overlap", () => {
    expect(
      loadWorkerConfig({
        SYNC_INTERVAL_MINUTES: "10",
        SYNC_BACKFILL_DAYS: "7",
        SYNC_OVERLAP_MINUTES: "0",
        RETURNS_LOOKBACK_DAYS: "90",
        FINANCES_SYNC_INTERVAL_MINUTES: "120",
        FINANCES_LOOKBACK_DAYS: "45",
        RAW_PAYLOAD_RETENTION_DAYS: "30",
        ORDER_SYNC_FAILURE_RETENTION_DAYS: "14",
      }),
    ).toEqual({
      syncIntervalMinutes: 10,
      syncBackfillDays: 7,
      syncOverlapMinutes: 0,
      returnsLookbackDays: 90,
      returnsOverlapDays: 2,
      returnsOptionalMfnReports: [],
      returnsFbaEnabled: false,
      reportsCharset: undefined,
      financesSyncIntervalMinutes: 120,
      financesLookbackDays: 45,
      rawPayloadRetentionDays: 30,
      orderSyncFailureRetentionDays: 14,
      syncScheduleEnabled: false,
      listingsSyncOnStart: false,
    });
  });

  it("reads the listings schedule flags as strict true/false, defaulting to false", () => {
    expect(
      loadWorkerConfig({ SYNC_SCHEDULE_ENABLED: "true", LISTINGS_SYNC_ON_START: " TRUE " }),
    ).toMatchObject({ syncScheduleEnabled: true, listingsSyncOnStart: true });
    expect(
      loadWorkerConfig({ SYNC_SCHEDULE_ENABLED: "false", LISTINGS_SYNC_ON_START: "" }),
    ).toMatchObject({ syncScheduleEnabled: false, listingsSyncOnStart: false });
    for (const value of ["1", "yes", "on"]) {
      expect(() => loadWorkerConfig({ SYNC_SCHEDULE_ENABLED: value })).toThrow(
        "SYNC_SCHEDULE_ENABLED must be true or false",
      );
      expect(() => loadWorkerConfig({ LISTINGS_SYNC_ON_START: value })).toThrow(
        "LISTINGS_SYNC_ON_START must be true or false",
      );
    }
  });

  it("rejects non-integer, negative or zero values where not allowed", () => {
    expect(() => loadWorkerConfig({ SYNC_INTERVAL_MINUTES: "0" })).toThrow(/SYNC_INTERVAL_MINUTES/);
    expect(() => loadWorkerConfig({ SYNC_BACKFILL_DAYS: "1.5" })).toThrow(/SYNC_BACKFILL_DAYS/);
    expect(() => loadWorkerConfig({ SYNC_OVERLAP_MINUTES: "-1" })).toThrow(/SYNC_OVERLAP_MINUTES/);
    expect(() => loadWorkerConfig({ RETURNS_LOOKBACK_DAYS: "0" })).toThrow(/RETURNS_LOOKBACK_DAYS/);
    expect(() => loadWorkerConfig({ FINANCES_SYNC_INTERVAL_MINUTES: "0" })).toThrow(
      /FINANCES_SYNC_INTERVAL_MINUTES/,
    );
    expect(() => loadWorkerConfig({ FINANCES_LOOKBACK_DAYS: "0" })).toThrow(
      /FINANCES_LOOKBACK_DAYS/,
    );
    expect(() => loadWorkerConfig({ RAW_PAYLOAD_RETENTION_DAYS: "0" })).toThrow(
      /RAW_PAYLOAD_RETENTION_DAYS/,
    );
    expect(() => loadWorkerConfig({ SYNC_INTERVAL_MINUTES: "abc" })).toThrow();
  });

  it("reads the returns report settings and rejects unknown report types", () => {
    expect(
      loadWorkerConfig({
        RETURNS_OVERLAP_DAYS: "0",
        RETURNS_OPTIONAL_MFN_REPORTS:
          " GET_XML_RETURNS_DATA_BY_RETURN_DATE , GET_CSV_MFN_PRIME_RETURNS_REPORT,GET_XML_RETURNS_DATA_BY_RETURN_DATE",
        RETURNS_FBA_ENABLED: "true",
        REPORTS_CHARSET: " windows-1252 ",
      }),
    ).toMatchObject({
      returnsOverlapDays: 0,
      returnsOptionalMfnReports: [
        "GET_XML_RETURNS_DATA_BY_RETURN_DATE",
        "GET_CSV_MFN_PRIME_RETURNS_REPORT",
      ],
      returnsFbaEnabled: true,
      reportsCharset: "windows-1252",
    });
    expect(() =>
      loadWorkerConfig({
        RETURNS_OPTIONAL_MFN_REPORTS: "GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE",
      }),
    ).toThrow("RETURNS_OPTIONAL_MFN_REPORTS has unknown report types");
  });
});
