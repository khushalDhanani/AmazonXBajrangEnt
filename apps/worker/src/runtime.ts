import {
  assertNoPendingMigrations,
  createDb,
  pruneResolvedOrderSyncFailures,
  pruneSupersededRawPayloads,
} from "@amazonxbaj/db";
import {
  createSpApiClient,
  createSpApiLogger,
  FBA_RETURNS_REPORT_TYPES,
  loadSpApiConfig,
  RETURNS_REPORT_TYPES,
  sellerIdProblem,
  RedisRateLimiter,
  type SpApiClient,
} from "@amazonxbaj/spapi";
import { Redis } from "ioredis";
import { loadWorkerConfig, type WorkerConfig } from "./config.js";
import {
  syncAllAccountsOrders,
  type AccountSyncResult,
  type WorkerLogger,
} from "./sync/orders-sync.js";
import {
  syncAllAccountsReturnsReports,
  type ReturnsReportsResult,
} from "./sync/returns-reports/run.js";
import { syncAllAccountsCatalogTitles, type CatalogTitlesResult } from "./sync/catalog-sync.js";
import {
  syncAllAccountsFinanceBalances,
  type FinanceBalancesSyncResult,
} from "./sync/finance-balances-sync.js";
import {
  syncAllAccountsFinanceSummaries,
  type FinanceSummarySyncResult,
} from "./sync/finance-summary-sync.js";
import { syncAllAccountsFinances, type FinancesSyncResult } from "./sync/finances-sync.js";
import {
  syncAllAccountsListings,
  type ListingsSyncResult,
  type ListingsSyncTrigger,
} from "./sync/listings-sync.js";

export interface ReturnsRunOptions {
  /** Report types to request instead of the configured ones (backfill --types). */
  reportTypes?: readonly string[];
  /** Explicit range instead of each report type's high-water mark to now. */
  range?: { from: Date; to: Date };
  /** Request and parse, write nothing. */
  dryRun?: boolean;
}

/** The returns report types a scheduled run requests, from the worker config. */
export function configuredReturnsReportTypes(config: WorkerConfig): string[] {
  return [
    RETURNS_REPORT_TYPES.MFN,
    ...config.returnsOptionalMfnReports,
    ...(config.returnsFbaEnabled ? FBA_RETURNS_REPORT_TYPES : []),
  ];
}

export interface WorkerRuntime {
  config: WorkerConfig;
  logger: WorkerLogger;
  /** Why the listings sync cannot run (SPAPI_SELLER_ID missing or a placeholder), or null. */
  listingsConfigProblem: string | null;
  runOrdersSync(signal?: AbortSignal): Promise<AccountSyncResult[]>;
  runReturnsSync(
    signal?: AbortSignal,
    options?: ReturnsRunOptions,
  ): Promise<ReturnsReportsResult[]>;
  runFinancesSync(signal?: AbortSignal): Promise<FinancesSyncResult[]>;
  runFinanceSummarySync(): Promise<FinanceSummarySyncResult[]>;
  runFinanceBalancesSync(): Promise<FinanceBalancesSyncResult[]>;
  runListingsSync(
    trigger: ListingsSyncTrigger,
    signal?: AbortSignal,
  ): Promise<ListingsSyncResult[]>;
  runCatalogSync(signal?: AbortSignal): Promise<CatalogTitlesResult[]>;
  /** Throws PendingMigrationsError when the database is behind the code. Call before any sync. */
  assertSchemaUpToDate(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Wires the database, SP-API clients (Redis rate limiter keyed by seller account outside mock
 * mode) and logger for the worker entry points.
 */
export function createWorkerRuntime(): WorkerRuntime {
  const logger = createSpApiLogger({ name: "worker" });
  const config = loadWorkerConfig();
  const spApiConfig = loadSpApiConfig();
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL environment variable is required");
  }
  const { db, pool } = createDb(databaseUrl);

  let redis: Redis | null = null;
  if (spApiConfig.mode !== "mock") {
    if (!spApiConfig.redisUrl) {
      throw new Error("REDIS_URL is required when SPAPI_MODE is not mock");
    }
    redis = new Redis(spApiConfig.redisUrl);
    redis.on("error", (error: Error) => {
      logger.error({ error: error.message }, "Redis connection error");
    });
  }

  const rateLimiters = new Map<string, RedisRateLimiter>();
  const getRateLimiter = (sellerAccountId: string): RedisRateLimiter | undefined => {
    if (!redis) return undefined;
    const existing = rateLimiters.get(sellerAccountId);
    if (existing) return existing;
    const limiter = new RedisRateLimiter({ redis, sellerAccountId });
    rateLimiters.set(sellerAccountId, limiter);
    return limiter;
  };

  const clients = new Map<string, SpApiClient>();
  const createClient = (sellerAccountId: string, marketplaceId?: string): SpApiClient => {
    const resolvedMarketplaceId = marketplaceId?.trim() || spApiConfig.marketplaceId;
    const cacheKey = `${sellerAccountId}:${resolvedMarketplaceId}`;
    const existing = clients.get(cacheKey);
    if (existing) return existing;
    const client = createSpApiClient({
      config: { ...spApiConfig, marketplaceId: resolvedMarketplaceId },
      rateLimiter: getRateLimiter(sellerAccountId),
    });
    clients.set(cacheKey, client);
    return client;
  };

  logger.info({ spApiMode: spApiConfig.mode, ...config }, "Worker runtime ready");

  return {
    config,
    logger,
    listingsConfigProblem: sellerIdProblem(spApiConfig),
    runOrdersSync: async (signal) => {
      const results = await syncAllAccountsOrders({
        db,
        createClient,
        logger,
        backfillDays: config.syncBackfillDays,
        overlapMinutes: config.syncOverlapMinutes,
        signal,
      });
      if (!signal?.aborted) {
        try {
          const deleted = await pruneSupersededRawPayloads(db, {
            retentionDays: config.rawPayloadRetentionDays,
          });
          if (deleted > 0) {
            logger.info(
              { deleted, retentionDays: config.rawPayloadRetentionDays },
              "Pruned superseded raw_payloads rows",
            );
          }
        } catch (error: unknown) {
          logger.error(
            { error: error instanceof Error ? error.message : String(error) },
            "Failed to prune superseded raw_payloads rows",
          );
        }
        try {
          const deleted = await pruneResolvedOrderSyncFailures(db, {
            retentionDays: config.orderSyncFailureRetentionDays,
          });
          if (deleted > 0) {
            logger.info(
              { deleted, retentionDays: config.orderSyncFailureRetentionDays },
              "Pruned resolved order_sync_failures rows",
            );
          }
        } catch (error: unknown) {
          logger.error(
            { error: error instanceof Error ? error.message : String(error) },
            "Failed to prune resolved order_sync_failures rows",
          );
        }
      }
      return results;
    },
    runReturnsSync: async (signal, options = {}) => {
      if (spApiConfig.mode === "mock") {
        // Mock mode has no data and makes no Amazon calls, so there is nothing to request.
        logger.info("Returns reports skipped: SPAPI_MODE is mock");
        return [];
      }
      return syncAllAccountsReturnsReports({
        db,
        createClient,
        logger,
        reportTypes: options.reportTypes ?? configuredReturnsReportTypes(config),
        overlapDays: config.returnsOverlapDays,
        initialLookbackDays: config.returnsLookbackDays,
        range: options.range,
        dryRun: options.dryRun,
        forcedCharset: config.reportsCharset,
        signal,
      });
    },
    runFinancesSync: (signal) =>
      syncAllAccountsFinances({
        db,
        createClient,
        logger,
        lookbackDays: config.financesLookbackDays,
        signal,
      }),
    runFinanceSummarySync: async () => {
      // Mock mode returns no summaries; saving them would clear the stored months.
      if (spApiConfig.mode === "mock") {
        logger.info("Finance summary sync skipped: SPAPI_MODE is mock");
        return [];
      }
      return syncAllAccountsFinanceSummaries({ db, createClient, logger });
    },
    runFinanceBalancesSync: async () => {
      // Mock mode returns no balances; saving them would clear today's stored snapshot.
      if (spApiConfig.mode === "mock") {
        logger.info("Finance balances sync skipped: SPAPI_MODE is mock");
        return [];
      }
      return syncAllAccountsFinanceBalances({ db, createClient, logger });
    },
    runListingsSync: (trigger, signal) =>
      syncAllAccountsListings({
        db,
        createClient,
        logger,
        trigger,
        signal,
      }),
    runCatalogSync: (signal) =>
      syncAllAccountsCatalogTitles({
        db,
        createClient,
        logger,
        signal,
      }),
    assertSchemaUpToDate: () => assertNoPendingMigrations(databaseUrl),
    async close() {
      await pool.end();
      await redis?.quit();
    },
  };
}
