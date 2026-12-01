/**
 * Manual orders backfill. Never moves or resets any sync cursor; safe to re-run (upserts).
 *
 *   pnpm --filter @amazonxbaj/worker orders:backfill --from 2026-09-01 --to 2026-09-30
 *   pnpm --filter @amazonxbaj/worker orders:backfill --order-id <amazon-order-id>
 *
 * Options: --with-finance, --with-returns (order mode also needs --from/--to for the returns
 * range), --window-days <n> (optional split of the range; the searchOrders reference states no
 * maximum range), --seller-account-id <uuid> (required when more than one account exists),
 * --allow-remote-db (required to target a non-localhost DATABASE_URL).
 * Default is a dry run: prints the planned Amazon calls and stops. --execute runs it.
 * --from/--to are Asia/Kolkata calendar days, --to inclusive.
 */
import { parseArgs } from "node:util";
import { Writable } from "node:stream";
import { assertNoPendingMigrations, createDb, sellerAccounts } from "@amazonxbaj/db";
import {
  createSpApiClient,
  createSpApiLogger,
  loadSpApiConfig,
  RedisRateLimiter,
  TokenBucketRateLimiter,
  type RateLimiter,
} from "@amazonxbaj/spapi";
import { Redis } from "ioredis";
import {
  assertBackfillDatabaseAllowed,
  istDayRange,
  planBackfill,
  runBackfill,
  snapshotState,
  type BackfillOptions,
} from "./sync/orders-backfill.js";

function parseOptions(now: Date): {
  options: BackfillOptions;
  execute: boolean;
  allowRemoteDb: boolean;
  sellerAccountId: string | undefined;
} {
  const { values } = parseArgs({
    options: {
      from: { type: "string" },
      to: { type: "string" },
      "order-id": { type: "string" },
      "window-days": { type: "string" },
      "with-finance": { type: "boolean", default: false },
      "with-returns": { type: "boolean", default: false },
      "seller-account-id": { type: "string" },
      "allow-remote-db": { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      execute: { type: "boolean", default: false },
    },
    strict: true,
  });
  if (values.execute && values["dry-run"]) throw new Error("Pass --dry-run or --execute, not both");

  const orderId = values["order-id"]?.trim();
  const hasRange = values.from !== undefined || values.to !== undefined;
  if (hasRange && (values.from === undefined || values.to === undefined)) {
    throw new Error("--from and --to must be given together");
  }
  const range = hasRange ? istDayRange(values.from ?? "", values.to ?? "", now) : null;

  let windowDays: number | null = null;
  if (values["window-days"] !== undefined) {
    if (orderId) throw new Error("--window-days applies to range mode only");
    if (!/^[1-9]\d*$/.test(values["window-days"])) {
      throw new Error("--window-days must be a positive integer");
    }
    windowDays = Number(values["window-days"]);
  }

  let target: BackfillOptions["target"];
  if (orderId) {
    target = { kind: "order", orderId };
  } else if (range) {
    target = { kind: "range", range, windowDays };
  } else {
    throw new Error("Pass --from <YYYY-MM-DD> --to <YYYY-MM-DD>, or --order-id <id>");
  }
  if (values["with-returns"] && !range) {
    throw new Error("--with-returns needs --from/--to (the range the returns reports cover)");
  }
  return {
    options: {
      target,
      withFinance: values["with-finance"],
      returnsRange: values["with-returns"] ? range : null,
    },
    execute: values.execute,
    allowRemoteDb: values["allow-remote-db"],
    sellerAccountId: values["seller-account-id"],
  };
}

/** Logs one line before every Amazon call (each rate-limit acquire precedes exactly one request). */
function loggingRateLimiter(inner: RateLimiter, log: (operation: string) => void): RateLimiter {
  return {
    async acquire(operation) {
      await inner.acquire(operation);
      log(operation);
    },
    updateRateLimit: inner.updateRateLimit?.bind(inner),
  };
}

async function main(): Promise<number> {
  const now = new Date();
  const { options, execute, allowRemoteDb, sellerAccountId } = parseOptions(now);
  const spApiConfig = loadSpApiConfig();

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL environment variable is required");
  const dbTarget = assertBackfillDatabaseAllowed(connectionString, allowRemoteDb);
  await assertNoPendingMigrations(connectionString);
  const { db, pool } = createDb(connectionString);
  let redis: Redis | null = null;

  try {
    const accounts = await db
      .select({
        id: sellerAccounts.id,
        name: sellerAccounts.name,
        marketplaceId: sellerAccounts.marketplaceId,
      })
      .from(sellerAccounts);
    const account = sellerAccountId
      ? accounts.find((a) => a.id === sellerAccountId)
      : accounts.length === 1
        ? accounts[0]
        : undefined;
    if (!account) {
      throw new Error(
        sellerAccountId
          ? "--seller-account-id does not match any seller account"
          : `${accounts.length} seller accounts found: pass --seller-account-id`,
      );
    }

    const plan = planBackfill(options);
    console.log(
      `${execute ? "EXECUTE" : "DRY RUN"} (SPAPI_MODE=${spApiConfig.mode}, ` +
        `account=${account.name}, marketplace=${account.marketplaceId}, ` +
        `db=${dbTarget.host}/${dbTarget.database}${dbTarget.isLocal ? "" : " [REMOTE]"})`,
    );
    for (const w of plan.orderWindows) {
      console.log(
        `  orders window: createdAfter=${w.start.toISOString()} createdBefore=${w.end.toISOString()}`,
      );
    }
    for (const w of plan.returnsWindows) {
      console.log(`  returns window: ${w.start.toISOString()} .. ${w.end.toISOString()}`);
    }
    for (const line of plan.calls) console.log(`  would call ${line}`);
    if (!execute) {
      console.log("Dry run: no Amazon calls made, nothing written. Re-run with --execute.");
      return 0;
    }
    if (spApiConfig.mode === "mock") {
      console.log("SPAPI_MODE=mock: no Amazon requests are sent and mock mode returns no data.");
    }

    const requestIds: string[] = [];
    const destination = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        process.stdout.write(chunk);
        for (const line of chunk.toString("utf8").split("\n")) {
          if (!line) continue;
          try {
            const entry = JSON.parse(line) as { requestId?: unknown };
            if (typeof entry.requestId === "string") requestIds.push(entry.requestId);
          } catch {
            // Not a JSON log line: already written to stdout above.
          }
        }
        callback();
      },
    });
    const logger = createSpApiLogger({ name: "orders-backfill", destination });

    if (spApiConfig.mode !== "mock") {
      if (!spApiConfig.redisUrl)
        throw new Error("REDIS_URL is required when SPAPI_MODE is not mock");
      redis = new Redis(spApiConfig.redisUrl);
    }
    const inner: RateLimiter = redis
      ? new RedisRateLimiter({ redis, sellerAccountId: account.id })
      : new TokenBucketRateLimiter();
    const client = createSpApiClient({
      config: { ...spApiConfig, marketplaceId: account.marketplaceId },
      logger,
      rateLimiter: loggingRateLimiter(inner, (operation) =>
        logger.info({ operation, mode: spApiConfig.mode }, "Amazon call starting"),
      ),
    });

    const before = await snapshotState(db, account.id);
    const result = await runBackfill(
      { db, client, logger, marketplaceId: account.marketplaceId },
      account.id,
      options,
    );
    const after = await snapshotState(db, account.id);

    const cursorsIdentical = JSON.stringify(before.cursors) === JSON.stringify(after.cursors);
    const skuIdentical =
      before.skuCostRows === after.skuCostRows &&
      before.skuCostFingerprint === after.skuCostFingerprint;
    const o = result.orders;
    console.log(`\nBackfill ${result.complete ? "COMPLETE" : "INCOMPLETE"}`);
    console.log(
      `  orders: found ${o.found}, saved ${o.saved}, updated ${o.updated}, ` +
        `unchanged ${o.unchanged}, failed ${o.failed}`,
    );
    if (options.withFinance) {
      const f = result.finance;
      console.log(
        `  finance: ${f.ordersChecked} order(s) checked, ${f.ordersWithTransactions} with ` +
          `transactions, ${f.transactionsSaved} transaction(s) saved (none posted = pending, not zero)`,
      );
    }
    if (options.returnsRange) {
      const r = result.returns;
      console.log(
        `  returns: ${r.reports} report(s), ${r.returnsSaved} return event(s) upserted, ` +
          `${r.rowsSkipped} row(s) skipped (kept raw)`,
      );
    }
    console.log(`  Amazon request IDs: ${requestIds.length ? requestIds.join(", ") : "none"}`);
    console.log(`  cursors before: ${JSON.stringify(before.cursors)}`);
    console.log(
      `  cursors after:  ${JSON.stringify(after.cursors)} -> ${cursorsIdentical ? "IDENTICAL" : "CHANGED"}`,
    );
    console.log(
      `  sku_costs before: ${before.skuCostRows} row(s) ${before.skuCostFingerprint}\n` +
        `  sku_costs after:  ${after.skuCostRows} row(s) ${after.skuCostFingerprint} -> ` +
        (skuIdentical ? "IDENTICAL" : "CHANGED"),
    );
    for (const problem of result.problems) console.log(`  problem: ${problem}`);
    return result.complete && cursorsIdentical && skuIdentical ? 0 : 1;
  } finally {
    await pool.end();
    await redis?.quit();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error(
      `orders:backfill failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  });
