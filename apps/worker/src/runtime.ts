import { createDb } from "@amazonxbaj/db";
import {
  createSpApiClient,
  createSpApiLogger,
  loadSpApiConfig,
  RedisRateLimiter,
} from "@amazonxbaj/spapi";
import { Redis } from "ioredis";
import { loadWorkerConfig, type WorkerConfig } from "./config.js";
import {
  syncAllAccountsOrders,
  type AccountSyncResult,
  type OrdersClient,
  type WorkerLogger,
} from "./sync/orders-sync.js";

export interface WorkerRuntime {
  config: WorkerConfig;
  logger: WorkerLogger;
  runOrdersSync(signal?: AbortSignal): Promise<AccountSyncResult[]>;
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
  const { db, pool } = createDb();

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

  const clients = new Map<string, OrdersClient>();
  const createClient = (sellerAccountId: string): OrdersClient => {
    const existing = clients.get(sellerAccountId);
    if (existing) return existing;
    const client = createSpApiClient({
      config: spApiConfig,
      rateLimiter: redis ? new RedisRateLimiter({ redis, sellerAccountId }) : undefined,
    });
    clients.set(sellerAccountId, client);
    return client;
  };

  logger.info({ spApiMode: spApiConfig.mode, ...config }, "Worker runtime ready");

  return {
    config,
    logger,
    runOrdersSync: (signal) =>
      syncAllAccountsOrders({
        db,
        createClient,
        logger,
        marketplaceId: spApiConfig.marketplaceId,
        backfillDays: config.syncBackfillDays,
        overlapMinutes: config.syncOverlapMinutes,
        signal,
      }),
    async close() {
      await pool.end();
      await redis?.quit();
    },
  };
}
