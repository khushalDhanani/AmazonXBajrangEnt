/**
 * E2E server harness, started by Playwright's `webServer` (see playwright.config.ts).
 *
 * 1. Creates a disposable, migrated PostgreSQL database (createTestDatabase).
 * 2. Creates the seller account with the existing `pnpm db:seed` script and, in `seeded` mode,
 *    saves the synthetic ORDER_FIXTURES (test-only data, never real orders) with
 *    `saveRawPayload` and `saveOrder`, as the worker's sync does.
 * 3. Runs the production build with `next start` on the given port. SPAPI_MODE=mock: never Amazon.
 * 4. On SIGTERM/SIGINT stops only its own `next start` child (by PID) and drops the database.
 *
 * Modes: `seeded` (seller account + fixture orders), `empty` (seller account, no orders),
 * `no-account` (migrated database, no seller account: `db:seed` is skipped),
 * `db-error` (DATABASE_URL points at a database that no longer exists).
 * Connection strings are never printed.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  ensureSellerAccount,
  recordOrderSyncFailure,
  saveFinancialBalances,
  saveFinancialSummaries,
  type BalanceInput,
  type FinancialSummaryInput,
  saveFinTransactions,
  saveOrder,
  saveOrderReturns,
  saveRawPayload,
  type FinanceTransactionInput,
} from "@amazonxbaj/db";
import { createTestDatabase, type TestDatabase } from "@amazonxbaj/db/testing";
import {
  FINANCE_BALANCES_FIXTURE,
  FINANCE_SUMMARY_FIXTURE,
  FINANCE_TRANSACTION_FIXTURES,
  ORDER_FIXTURES,
} from "@amazonxbaj/shared/testing";
import { E2E_ENV } from "./e2e-env.ts";
import { RETURN_FIXTURES } from "./return-fixtures.ts";

type Mode = "seeded" | "empty" | "no-account" | "db-error";

const WEB_DIR = path.resolve(import.meta.dirname, "../..");
const REPO_ROOT = path.resolve(WEB_DIR, "../..");
const MODES: readonly Mode[] = ["seeded", "empty", "no-account", "db-error"];

function argument(name: string): string {
  const prefix = `--${name}=`;
  const value = process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
  if (!value) {
    throw new Error(`Missing ${prefix}<value>`);
  }
  return value;
}

function parseMode(value: string): Mode {
  const mode = MODES.find((candidate) => candidate === value);
  if (!mode) {
    throw new Error(`Unknown mode "${value}"; expected one of ${MODES.join(", ")}`);
  }
  return mode;
}

function runScript(args: string[], databaseUrl: string): Promise<void> {
  return new Promise((resolve, reject) => {
    // shell: true so the pnpm launcher works however it is installed; args are fixed constants.
    // One command string: the args are fixed constants (Node deprecates args + shell: true).
    const child = spawn(`pnpm ${args.join(" ")}`, {
      cwd: REPO_ROOT,
      env: { ...process.env, ...E2E_ENV, DATABASE_URL: databaseUrl },
      stdio: ["ignore", "ignore", "inherit"],
      shell: true,
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`pnpm ${args.join(" ")} exited with code ${String(code)}`));
    });
  });
}

async function main(): Promise<void> {
  const mode = parseMode(argument("mode"));
  const port = argument("port");

  if (!existsSync(path.join(WEB_DIR, ".next", "BUILD_ID"))) {
    throw new Error("No production build found. Run `pnpm --filter @amazonxbaj/web build` first.");
  }

  let database: TestDatabase | null = await createTestDatabase();
  const databaseUrl = database.connectionString;

  let server: ChildProcess | null = null;
  let stopping = false;

  async function stop(exitCode: number): Promise<void> {
    if (stopping) return;
    stopping = true;
    if (server && server.exitCode === null && server.pid !== undefined) {
      const exited = new Promise((resolve) => server?.once("exit", resolve));
      server.kill("SIGTERM");
      await exited;
    }
    if (database) {
      await database.drop();
      database = null;
    }
    process.exit(exitCode);
  }

  process.once("SIGTERM", () => void stop(0));
  process.once("SIGINT", () => void stop(0));

  try {
    if (mode === "db-error") {
      // Keep the (now dropped) database's URL: the server is up but every query fails.
      await database.drop();
      database = null;
    } else if (mode !== "no-account") {
      await runScript(["db:seed"], databaseUrl);
      if (mode === "seeded") {
        const account = await ensureSellerAccount(database.db, E2E_ENV.SELLER_NAME);
        for (const order of ORDER_FIXTURES) {
          // Same writes as the worker's sync: the raw payload, then the normalised order.
          await saveRawPayload(database.db, {
            sellerAccountId: account.id,
            source: "orders_v2026_01_01",
            externalId: order.orderId,
            payload: order,
          });
          await saveOrder(database.db, account.id, order);
        }
        await saveOrderReturns(database.db, account.id, RETURN_FIXTURES);
        // Synthetic dead-letter rows: one quarantined order, one waiting for a retry.
        for (const [amazonOrderId, quarantineAfter] of [
          ["408-SYNTH-QUARANTINED", 1],
          ["408-SYNTH-RETRYING", 3],
        ] as const) {
          await recordOrderSyncFailure(database.db, {
            sellerAccountId: account.id,
            amazonOrderId,
            orderLastUpdatedTime: null,
            errorMessage: "Order failed schema validation: orderItems: Expected array",
            payload: { orderId: amazonOrderId },
            quarantineAfter,
          });
        }
        for (const [orderId, rawTxs] of Object.entries(FINANCE_TRANSACTION_FIXTURES)) {
          const txs = rawTxs as unknown as FinanceTransactionInput[];
          for (const tx of txs) {
            await saveRawPayload(database.db, {
              sellerAccountId: account.id,
              source: "finances_v2024_06_19",
              externalId: tx.transactionId ?? orderId,
              payload: tx,
            });
          }
          await saveFinTransactions(database.db, account.id, txs, { amazonOrderId: orderId });
        }
        await saveFinancialSummaries(database.db, account.id, {
          marketplaceId: "A21TJRUUN4KGV",
          periodStart: "2026-11-01",
          periodEnd: "2026-11-30",
          summaries: structuredClone(
            FINANCE_SUMMARY_FIXTURE.payload.summaries,
          ) as unknown as FinancialSummaryInput[],
          fetchedAt: new Date("2026-12-01T00:00:00.000Z"),
        });
        await saveFinancialBalances(database.db, account.id, {
          marketplaceId: "A21TJRUUN4KGV",
          snapshotDate: "2026-12-01",
          balances: structuredClone(FINANCE_BALANCES_FIXTURE.balances) as unknown as BalanceInput[],
          fetchedAt: new Date("2026-12-01T04:00:00.000Z"),
        });
      }
    }

    server = spawn(path.join(WEB_DIR, "node_modules", ".bin", "next"), ["start", "--port", port], {
      cwd: WEB_DIR,
      env: { ...process.env, ...E2E_ENV, DATABASE_URL: databaseUrl },
      stdio: ["ignore", "inherit", "inherit"],
    });
    server.once("exit", (code) => {
      if (!stopping) {
        console.error(`next start (${mode}) exited unexpectedly with code ${String(code)}`);
        void stop(1);
      }
    });
    console.log(`E2E server (${mode}) starting on port ${port}`);
  } catch (error: unknown) {
    console.error(
      `E2E server (${mode}) failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    await stop(1);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
