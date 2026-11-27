/**
 * Prints one JSON line per order returned by syncOrders (order summary only, never buyer data).
 *
 *   pnpm --filter @amazonxbaj/spapi orders:sync --since 2026-11-01T00:00:00Z \
 *     [--until <ISO>] [--marketplace <id>]... [--included-data FULFILLMENT,PACKAGES]
 *
 * Mock mode only: live and sandbox syncs go through the worker (`sync:once`), which shares the
 * seller account's rate limit with every other caller.
 */
import { parseArgs } from "node:util";
import { createSpApiClient, type OrdersIncludedData, validateIncludedData } from "./client.js";
import { loadSpApiConfig } from "./config.js";
import { createSpApiLogger } from "./logger.js";
import { syncOrders } from "./sync-orders.js";

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      since: { type: "string" },
      until: { type: "string" },
      marketplace: { type: "string", multiple: true },
      "included-data": { type: "string" },
    },
    strict: true,
  });
  if (!values.since) {
    throw new Error("--since <ISO 8601 time> is required");
  }

  const config = loadSpApiConfig();
  if (config.mode !== "mock") {
    throw new Error(
      `Refusing to run in "${config.mode}" mode; use the worker's sync:once for live syncs.`,
    );
  }

  const includedData = values["included-data"]
    ?.split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  validateIncludedData(includedData);

  const client = createSpApiClient({ config, logger: createSpApiLogger({ level: "warn" }) });
  let count = 0;
  for await (const order of syncOrders(client, {
    since: values.since,
    until: values.until,
    marketplaceIds: values.marketplace ?? [config.marketplaceId],
    includedData: includedData as OrdersIncludedData[] | undefined,
  })) {
    count += 1;
    console.log(
      JSON.stringify({
        orderId: order.orderId,
        lastUpdatedTime: order.lastUpdatedTime,
        fulfillmentStatus: order.fulfillment?.fulfillmentStatus ?? null,
        fulfilledBy: order.fulfillment?.fulfilledBy ?? null,
        programs: order.programs ?? [],
        items: order.orderItems.length,
        packages: order.packages?.length ?? 0,
      }),
    );
  }
  console.error(`${count} order(s) (mode: ${config.mode})`);
}

main().catch((error: unknown) => {
  console.error(`orders:sync failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
