import { OPTIONAL_MFN_RETURNS_REPORT_TYPES } from "@amazonxbaj/spapi";

export interface WorkerConfig {
  syncIntervalMinutes: number;
  syncBackfillDays: number;
  syncOverlapMinutes: number;
  /** Days a returns report type with no high-water mark starts back from. */
  returnsLookbackDays: number;
  /** Days before the high-water mark each returns run re-requests (late status changes). */
  returnsOverlapDays: number;
  /** Optional seller-fulfilled returns reports to request (stored as raw files). */
  returnsOptionalMfnReports: string[];
  /** Also request the FBA returns, replacements and reimbursements reports. */
  returnsFbaEnabled: boolean;
  /** Charset for report documents that overrides Content-Type and detection, if set. */
  reportsCharset: string | undefined;
  financesSyncIntervalMinutes: number;
  financesLookbackDays: number;
  /** Days to retain superseded raw_payloads rows (latest version per entity & returns reports kept). */
  rawPayloadRetentionDays: number;
  /** Days a resolved order_sync_failures row (and its payload) is kept before it is deleted. */
  orderSyncFailureRetentionDays: number;
  /** Enables the 24h listings sync schedule. Off by default: no automatic Amazon calls. */
  syncScheduleEnabled: boolean;
  /** With the schedule enabled, run the first listings sync at start instead of after 24h. */
  listingsSyncOnStart: boolean;
}

function readInteger(
  env: Record<string, string | undefined>,
  name: string,
  defaultValue: number,
  min: number,
): number {
  const raw = env[name]?.trim();
  if (raw === undefined || raw === "") {
    return defaultValue;
  }
  if (!/^\d+$/.test(raw) || Number(raw) < min) {
    throw new Error(`${name} must be an integer >= ${min}`);
  }
  return Number(raw);
}

function readBoolean(
  env: Record<string, string | undefined>,
  name: string,
  defaultValue: boolean,
): boolean {
  const raw = env[name]?.trim().toLowerCase();
  if (raw === undefined || raw === "") {
    return defaultValue;
  }
  if (raw !== "true" && raw !== "false") {
    throw new Error(`${name} must be true or false`);
  }
  return raw === "true";
}

function readReportTypeList(
  env: Record<string, string | undefined>,
  name: string,
  allowed: readonly string[],
): string[] {
  const raw = env[name]?.trim();
  if (!raw) return [];
  const values = [
    ...new Set(
      raw
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ];
  const unknown = values.filter((value) => !allowed.includes(value));
  if (unknown.length > 0) {
    throw new Error(`${name} has unknown report types: ${unknown.join(", ")}`);
  }
  return values;
}

/**
 * Loads worker sync settings from environment variables.
 */
export function loadWorkerConfig(
  env: Record<string, string | undefined> = process.env,
): WorkerConfig {
  return {
    syncIntervalMinutes: readInteger(env, "SYNC_INTERVAL_MINUTES", 15, 1),
    syncBackfillDays: readInteger(env, "SYNC_BACKFILL_DAYS", 30, 1),
    syncOverlapMinutes: readInteger(env, "SYNC_OVERLAP_MINUTES", 5, 0),
    returnsLookbackDays: readInteger(env, "RETURNS_LOOKBACK_DAYS", 60, 1),
    returnsOverlapDays: readInteger(env, "RETURNS_OVERLAP_DAYS", 2, 0),
    returnsOptionalMfnReports: readReportTypeList(
      env,
      "RETURNS_OPTIONAL_MFN_REPORTS",
      OPTIONAL_MFN_RETURNS_REPORT_TYPES,
    ),
    returnsFbaEnabled: readBoolean(env, "RETURNS_FBA_ENABLED", false),
    reportsCharset: env.REPORTS_CHARSET?.trim() || undefined,
    financesSyncIntervalMinutes: readInteger(env, "FINANCES_SYNC_INTERVAL_MINUTES", 60, 1),
    financesLookbackDays: readInteger(env, "FINANCES_LOOKBACK_DAYS", 30, 1),
    rawPayloadRetentionDays: readInteger(env, "RAW_PAYLOAD_RETENTION_DAYS", 90, 1),
    orderSyncFailureRetentionDays: readInteger(env, "ORDER_SYNC_FAILURE_RETENTION_DAYS", 30, 1),
    syncScheduleEnabled: readBoolean(env, "SYNC_SCHEDULE_ENABLED", false),
    listingsSyncOnStart: readBoolean(env, "LISTINGS_SYNC_ON_START", false),
  };
}
