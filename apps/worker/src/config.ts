export interface WorkerConfig {
  syncIntervalMinutes: number;
  syncBackfillDays: number;
  syncOverlapMinutes: number;
  returnsLookbackDays: number;
  financesSyncIntervalMinutes: number;
  financesLookbackDays: number;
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
    financesSyncIntervalMinutes: readInteger(env, "FINANCES_SYNC_INTERVAL_MINUTES", 60, 1),
    financesLookbackDays: readInteger(env, "FINANCES_LOOKBACK_DAYS", 30, 1),
  };
}
