import type { Order } from "@amazonxbaj/shared";
import type { OrdersIncludedData, SpApiClient } from "./client.js";
import { SpApiValidationError } from "./errors.js";

export interface SyncOrdersOptions {
  /** Orders last updated at or after this ISO 8601 time (`lastUpdatedAfter`). */
  since: string;
  /** Optional upper bound (`lastUpdatedBefore`); must be at least 2 minutes in the past. */
  until?: string;
  marketplaceIds: string[];
  /** Omit for basic order information only. BUYER and RECIPIENT are rejected. */
  includedData?: OrdersIncludedData[];
  maxResultsPerPage?: number;
  maxPages?: number;
}

/**
 * Yields every order updated in [since, until] across all searchOrders pages, validated against
 * the Orders API v2026-01-01 schema. Pagination tokens stay in memory for this run only (they
 * expire after 24 hours). For the stored-cursor database sync, use the worker's `sync:once`.
 */
export async function* syncOrders(
  client: Pick<SpApiClient, "searchAllOrders">,
  options: SyncOrdersOptions,
): AsyncGenerator<Order> {
  if (options.marketplaceIds.length === 0) {
    throw new SpApiValidationError("marketplaceIds must contain at least one marketplace ID");
  }

  yield* client.searchAllOrders(
    {
      marketplaceIds: options.marketplaceIds,
      lastUpdatedAfter: options.since,
      lastUpdatedBefore: options.until,
      includedData: options.includedData,
      maxResultsPerPage: options.maxResultsPerPage,
    },
    { maxPages: options.maxPages },
  );
}
