import {
  acquireLease,
  markSyncFailure,
  markSyncSuccess,
  releaseLease,
  saveListingItems,
  saveRawPayload,
  sellerAccounts,
  type Database,
} from "@amazonxbaj/db";
import { SpApiAuthError, type SpApiClient } from "@amazonxbaj/spapi";
import { resolveAccountMarketplaceId } from "./account-marketplace.js";
import { syncCatalogTitles } from "./catalog-sync.js";
import type { WorkerLogger } from "./orders-sync.js";

export const LISTINGS_STREAM = "listings";
export const LISTINGS_LEASE_TTL_SECONDS = 60 * 60;
const LISTINGS_RAW_SOURCE = "listings_items_v2021_08_01";

/** What started the run: the `listings:sync` command or the 24h schedule. */
export type ListingsSyncTrigger = "manual" | "schedule";

export type ListingsClient = Pick<SpApiClient, "searchAllListingsItems" | "getCatalogItem">;

export interface ListingsSyncDeps {
  db: Database;
  createClient: (sellerAccountId: string, marketplaceId?: string) => ListingsClient;
  logger: WorkerLogger;
  /** Optional fallback when seller_accounts.marketplace_id is absent (unused when set in DB). */
  marketplaceId?: string;
  trigger: ListingsSyncTrigger;
  now?: () => Date;
  signal?: AbortSignal;
}

export type ListingsSyncStatus =
  "success" | "failed" | "auth_failed" | "aborted" | "skipped_lease_held" | "skipped_auth_error";

export interface ListingsSyncResult {
  accountId: string;
  status: ListingsSyncStatus;
  listingsSaved: number;
  catalogItemsFetched: number;
  catalogFailures: number;
  durationMs: number;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Pulls every listing (searchListingsItems, all pages) and saves it with the run start as
 * `lastSeenAt`, then fetches the Catalog Items title for ASINs that have none yet. Raw payloads
 * are saved first. The sync cursor (run start) moves only when the whole run succeeds, so SKUs
 * are judged "not in listing results" only against a complete listing set.
 */
export async function syncAccountListings(
  deps: ListingsSyncDeps,
  accountId: string,
  accountMarketplaceId?: string,
): Promise<ListingsSyncResult> {
  const { db, logger } = deps;
  const startedMs = performance.now();
  const syncStartedAt = (deps.now ?? (() => new Date()))();
  const result: ListingsSyncResult = {
    accountId,
    status: "failed",
    listingsSaved: 0,
    catalogItemsFetched: 0,
    catalogFailures: 0,
    durationMs: 0,
  };
  const finish = (status: ListingsSyncStatus): ListingsSyncResult => {
    result.status = status;
    result.durationMs = Math.round(performance.now() - startedMs);
    logger.info(result, "Listings sync finished for account");
    return result;
  };

  if (!(await acquireLease(db, accountId, LISTINGS_STREAM, LISTINGS_LEASE_TTL_SECONDS))) {
    return finish("skipped_lease_held");
  }

  let status: ListingsSyncStatus;
  try {
    const marketplaceId = await resolveAccountMarketplaceId(
      db,
      accountId,
      accountMarketplaceId,
      deps.marketplaceId,
    );
    const client = deps.createClient(accountId, marketplaceId);
    logger.info(
      { accountId, trigger: deps.trigger, operation: "searchListingsItems", marketplaceId },
      "Calling Amazon SP-API: searchListingsItems (all pages)",
    );
    const items = await client.searchAllListingsItems({ marketplaceId });
    for (const item of items) {
      await saveRawPayload(db, {
        sellerAccountId: accountId,
        source: LISTINGS_RAW_SOURCE,
        externalId: item.sku,
        payload: item,
      });
    }
    result.listingsSaved = await saveListingItems(
      db,
      accountId,
      marketplaceId,
      items,
      syncStartedAt,
    );

    const catalog = await syncCatalogTitles({
      db,
      client,
      logger,
      marketplaceId,
      accountId,
      trigger: deps.trigger,
      signal: deps.signal,
    });
    result.catalogItemsFetched = catalog.fetched + catalog.notFound;
    result.catalogFailures = catalog.failures;
    const aborted = catalog.aborted;

    if (aborted) {
      status = "aborted";
    } else if (result.catalogFailures > 0) {
      await markSyncFailure(
        db,
        accountId,
        LISTINGS_STREAM,
        `${result.catalogFailures} catalog item(s) failed to load`,
      );
      status = "failed";
    } else {
      await markSyncSuccess(db, accountId, LISTINGS_STREAM, syncStartedAt);
      status = "success";
    }
  } catch (error: unknown) {
    status = error instanceof SpApiAuthError ? "auth_failed" : "failed";
    logger.error({ accountId, error: errorMessage(error) }, "Listings sync failed");
    try {
      await markSyncFailure(db, accountId, LISTINGS_STREAM, errorMessage(error));
    } catch (markError: unknown) {
      logger.error(
        { accountId, error: errorMessage(markError) },
        "Failed to record listings sync failure",
      );
    }
  } finally {
    try {
      await releaseLease(db, accountId, LISTINGS_STREAM);
    } catch (releaseError: unknown) {
      logger.error(
        { accountId, error: errorMessage(releaseError) },
        "Failed to release listings lease",
      );
    }
  }

  return finish(status);
}

/**
 * Syncs listings for every seller account in turn. After an SpApiAuthError the remaining
 * accounts are skipped for this run because all accounts share the same LWA credentials.
 */
export async function syncAllAccountsListings(
  deps: ListingsSyncDeps,
): Promise<ListingsSyncResult[]> {
  const accounts = await deps.db
    .select({ id: sellerAccounts.id, marketplaceId: sellerAccounts.marketplaceId })
    .from(sellerAccounts)
    .orderBy(sellerAccounts.createdAt);

  const results: ListingsSyncResult[] = [];
  let authFailed = false;
  for (const account of accounts) {
    if (deps.signal?.aborted) break;
    if (authFailed) {
      results.push({
        accountId: account.id,
        status: "skipped_auth_error",
        listingsSaved: 0,
        catalogItemsFetched: 0,
        catalogFailures: 0,
        durationMs: 0,
      });
      continue;
    }
    const accountResult = await syncAccountListings(deps, account.id, account.marketplaceId);
    results.push(accountResult);
    if (accountResult.status === "auth_failed") authFailed = true;
  }
  return results;
}
