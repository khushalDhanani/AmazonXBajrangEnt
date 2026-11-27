import { createSpApiClient, loadSpApiConfig } from "./index.js";

async function main(): Promise<void> {
  const config = loadSpApiConfig();

  if (config.mode !== "mock") {
    throw new Error(
      `Refusing to run smoke script in "${config.mode}" mode; SPAPI_MODE must be mock.`,
    );
  }

  const client = createSpApiClient({ config });
  const response = await client.searchOrders({
    marketplaceIds: [config.marketplaceId],
    createdAfter: "2026-01-01T00:00:00.000Z",
  });

  const firstOrderId = response.orders[0]?.orderId ?? "none";
  console.log(`Orders: ${response.orders.length}, First order ID: ${firstOrderId}`);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Smoke script failed: ${message}`);
  process.exit(1);
});
