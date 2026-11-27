import { Redis } from "ioredis";
import { describe, expect, it } from "vitest";
import { RedisRateLimiter } from "../index.js";

describe("RedisRateLimiter integration", () => {
  it("shares one token bucket across two RedisRateLimiter instances", async (ctx) => {
    const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";
    const redis = new Redis(redisUrl, {
      lazyConnect: true,
      connectTimeout: 1000,
      maxRetriesPerRequest: 0,
      enableOfflineQueue: false,
      retryStrategy: () => null,
    });

    // Silence unhandled error event when Redis is unreachable
    redis.on("error", () => undefined);

    try {
      await redis.connect();
      await redis.ping();
    } catch {
      redis.disconnect();
      console.warn(`Skipping RedisRateLimiter integration test: Redis unreachable at ${redisUrl}`);
      ctx.skip();
      return;
    }

    const sellerAccountId = `test-seller-${Date.now()}`;
    const operation = "searchOrders";
    const limits = { [operation]: { ratePerSecond: 1, burst: 3 } };
    const sleeps: number[] = [];

    const webLimiter = new RedisRateLimiter({
      redis,
      sellerAccountId,
      limits,
      sleepFn: async (ms) => {
        sleeps.push(ms);
        await new Promise((resolve) => setTimeout(resolve, ms));
      },
    });

    const workerLimiter = new RedisRateLimiter({
      redis,
      sellerAccountId,
      limits,
      sleepFn: async (ms) => {
        sleeps.push(ms);
        await new Promise((resolve) => setTimeout(resolve, ms));
      },
    });

    try {
      // 3 burst tokens shared across webLimiter and workerLimiter
      await webLimiter.acquire(operation);
      await workerLimiter.acquire(operation);
      await webLimiter.acquire(operation);
      expect(sleeps).toHaveLength(0);

      // 4th acquire from workerLimiter sees empty shared bucket and waits
      await workerLimiter.acquire(operation);
      expect(sleeps.length).toBeGreaterThanOrEqual(1);
      expect(sleeps[0]).toBeGreaterThan(0);

      // updateRateLimit lowers rate in Redis if stricter than configured, never raises
      await webLimiter.updateRateLimit(operation, "0.5");
      const storedRate = await redis.hget(webLimiter.getKey(operation), "rate");
      expect(Number(storedRate)).toBe(0.5);

      await workerLimiter.updateRateLimit(operation, "5");
      const afterHigherHeader = await redis.hget(webLimiter.getKey(operation), "rate");
      expect(Number(afterHigherHeader)).toBe(0.5);
    } finally {
      await redis.del(webLimiter.getKey(operation));
      await redis.quit();
    }
  });
});
