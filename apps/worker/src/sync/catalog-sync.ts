import {
  listAsinsMissingCatalog,
  saveCatalogItem,
  saveRawPayload,
  sellerAccounts,
  type Database,
} from "@amazonxbaj/db";
import { SpApiAuthError, SpApiError, type SpApiClient } from "@amazonxbaj/spapi";
import type { WorkerLogger } from "./orders-sync.js";

const CATALOG_RAW_SOURCE = "catalog_items_v2022_04_01";

export type CatalogClient = Pick<SpApiClient, "getCatalogItem">;

export interface CatalogTitlesResult {
  accountId: string;
  asinsToFetch: number;
  fetched: number;
  notFound: number;
  failures: number;
  aborted: boolean;
}

/** HTTP status or error type only: never Amazon's response text. */
function errorSummary(error: unknown): string {
  if (error instanceof SpApiError)
    return error.status > 0 ? `HTTP ${error.status}` : "network error";
  return error instanceof Error ? error.name : "unknown error";
}

/**
 * Fetches getCatalogItem (summaries) for every known ASIN of the account (listings, Orders API,
 * Finances ProductContext) whose title is not stored yet, at the client's rate limit (2/s).
 * Logs one line before each call. A 404 or failure is stored with its reason, never a title.
 * An SpApiAuthError stops the run (all calls share the same credentials).
 */
export async function syncCatalogTitles(input: {
  db: Database;
  client: CatalogClient;
  logger: WorkerLogger;
  marketplaceId: string;
  accountId: string;
  trigger: "manual" | "schedule";
  signal?: AbortSignal;
}): Promise<CatalogTitlesResult> {
  const { db, client, logger, marketplaceId, accountId } = input;
  const asins = await listAsinsMissingCatalog(db, accountId, marketplaceId);
  const result: CatalogTitlesResult = {
    accountId,
    asinsToFetch: asins.length,
    fetched: 0,
    notFound: 0,
    failures: 0,
    aborted: false,
  };
  logger.info({ accountId, asinsToFetch: asins.length }, "Catalog titles to fetch");
  for (const asin of asins) {
    if (input.signal?.aborted) {
      result.aborted = true;
      break;
    }
    logger.info(
      { accountId, trigger: input.trigger, operation: "getCatalogItem", asin, marketplaceId },
      "Calling Amazon SP-API: getCatalogItem",
    );
    try {
      const item = await client.getCatalogItem(asin);
      if (item) {
        await saveRawPayload(db, {
          sellerAccountId: accountId,
          source: CATALOG_RAW_SOURCE,
          externalId: asin,
          payload: item,
        });
        result.fetched += 1;
      } else {
        result.notFound += 1;
      }
      await saveCatalogItem(db, {
        marketplaceId,
        asin,
        itemName: item?.summaries?.find((s) => s.marketplaceId === marketplaceId)?.itemName ?? null,
        fetchStatus: item ? "ok" : "not_found",
        fetchedAt: new Date(),
      });
    } catch (error: unknown) {
      if (error instanceof SpApiAuthError) throw error;
      result.failures += 1;
      await saveCatalogItem(db, {
        marketplaceId,
        asin,
        itemName: null,
        fetchStatus: "error",
        fetchError: errorSummary(error),
        fetchedAt: new Date(),
      });
      logger.error({ accountId, asin, error: errorSummary(error) }, "Catalog item fetch failed");
    }
  }
  return result;
}

/** Runs syncCatalogTitles for every seller account; stops after an SpApiAuthError. */
export async function syncAllAccountsCatalogTitles(deps: {
  db: Database;
  createClient: (sellerAccountId: string) => CatalogClient;
  logger: WorkerLogger;
  marketplaceId: string;
  signal?: AbortSignal;
}): Promise<CatalogTitlesResult[]> {
  const accounts = await deps.db
    .select({ id: sellerAccounts.id })
    .from(sellerAccounts)
    .orderBy(sellerAccounts.createdAt);
  const results: CatalogTitlesResult[] = [];
  for (const account of accounts) {
    if (deps.signal?.aborted) break;
    results.push(
      await syncCatalogTitles({
        db: deps.db,
        client: deps.createClient(account.id),
        logger: deps.logger,
        marketplaceId: deps.marketplaceId,
        accountId: account.id,
        trigger: "manual",
        signal: deps.signal,
      }),
    );
  }
  return results;
}
