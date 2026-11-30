/**
 * Re-derives order_returns from returns report rows already saved raw by the returns sync.
 *
 *   pnpm --filter @amazonxbaj/worker returns:reparse            # dry run: writes nothing
 *   pnpm --filter @amazonxbaj/worker returns:reparse --apply    # upsert (safe to re-run)
 *
 * Makes no Amazon calls. Prints counts and every order whose displayed status changes.
 */
import {
  assertNoPendingMigrations,
  createDb,
  listOrders,
  listStoredReportRows,
  saveOrderReturns,
  type Database,
  type OrderReturnInput,
} from "@amazonxbaj/db";
import { RETURNS_REPORT_TYPES, type ReportRow } from "@amazonxbaj/spapi";
import { mapReturnRow } from "./sync/returns-sync.js";

const SOURCES = Object.values(RETURNS_REPORT_TYPES).map((type) => `returns_report_${type}`);

/** Displayed status per synced order, keyed by "<seller account ID> <order ID>". */
async function displayStatuses(
  db: Database,
  keys: Iterable<string>,
): Promise<Map<string, string | null>> {
  const statuses = new Map<string, string | null>();
  for (const key of keys) {
    const [sellerAccountId = "", orderId = ""] = key.split(" ");
    const { rows } = await listOrders(db, { sellerAccountId, limit: 5, search: orderId });
    const row = rows.find((r) => r.amazonOrderId === orderId);
    if (row) statuses.set(key, row.displayStatus);
  }
  return statuses;
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL environment variable is required");
  await assertNoPendingMigrations(connectionString);
  const { db, pool } = createDb(connectionString);

  try {
    const stored = await listStoredReportRows(db, SOURCES);
    const bySeller = new Map<string, OrderReturnInput[]>();
    let skipped = 0;
    for (const row of stored) {
      const reportType = row.source.replace(/^returns_report_/, "");
      const mapped = mapReturnRow(reportType, row.payload as ReportRow);
      if (!mapped) {
        skipped += 1;
        continue;
      }
      bySeller.set(row.sellerAccountId, [...(bySeller.get(row.sellerAccountId) ?? []), mapped]);
    }
    const mappedCount = [...bySeller.values()].reduce((sum, list) => sum + list.length, 0);
    const orderKeys = [
      ...new Set(
        [...bySeller].flatMap(([sellerAccountId, inputs]) =>
          inputs.map((r) => `${sellerAccountId} ${r.amazonOrderId}`),
        ),
      ),
    ].sort();
    const before = await displayStatuses(db, orderKeys);

    console.log(
      `${apply ? "APPLY" : "DRY RUN"}: ${stored.length} stored report row(s), ` +
        `${mappedCount} mappable, ${skipped} skipped; ${orderKeys.length} order(s) referenced, ` +
        `${before.size} of them synced.`,
    );

    if (!apply) {
      console.log("Dry run: nothing written. Re-run with --apply to upsert these return events.");
      return;
    }

    for (const [sellerAccountId, inputs] of bySeller) {
      await saveOrderReturns(db, sellerAccountId, inputs);
    }
    const after = await displayStatuses(db, [...before.keys()]);
    let changed = 0;
    for (const [key, previous] of before) {
      const next = after.get(key) ?? null;
      if (previous !== next) {
        changed += 1;
        console.log(`  ${key.split(" ")[1]}: ${previous ?? "-"} -> ${next ?? "-"}`);
      }
    }
    console.log(
      `Applied: ${mappedCount} return event(s) upserted; ${changed} displayed status(es) changed.`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(
    `returns:reparse failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
