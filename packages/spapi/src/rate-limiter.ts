export interface RateLimitRule {
  ratePerSecond: number;
  burst: number;
}

export interface RateLimiter {
  acquire(operation: string): Promise<void>;
  updateRateLimit?(operation: string, rateLimitHeader: string): Promise<void> | void;
}

/** Default usage plans from the official OpenAPI models (Orders v2026-01-01, Reports v2021-06-30, Finances v2024-06-19). */
export const OPERATION_RATE_LIMITS: Record<string, RateLimitRule> = {
  searchOrders: { ratePerSecond: 0.0056, burst: 20 },
  getOrder: { ratePerSecond: 0.5, burst: 30 },
  // Reports API v2021-06-30 OpenAPI model.
  createReport: { ratePerSecond: 0.0167, burst: 15 },
  getReport: { ratePerSecond: 2, burst: 15 },
  getReportDocument: { ratePerSecond: 0.0167, burst: 15 },
  // Finances API v2024-06-19 listTransactions reference.
  listTransactions: { ratePerSecond: 0.5, burst: 10 },
  // Finances API v2024-06-19 listSummary reference.
  listSummary: { ratePerSecond: 0.5, burst: 10 },
  // Finances API v2024-06-19 listBalances reference.
  listBalances: { ratePerSecond: 0.5, burst: 10 },
  // Listings Items API v2021-08-01 searchListingsItems reference (usage plan).
  searchListingsItems: { ratePerSecond: 5, burst: 5 },
  // Catalog Items API v2022-04-01 getCatalogItem reference (usage plan).
  getCatalogItem: { ratePerSecond: 2, burst: 2 },
};

// Default rate limit for operations without verified SP-API limits (unverified).
export const DEFAULT_RATE_LIMIT: RateLimitRule = {
  ratePerSecond: 1,
  burst: 5,
};

interface BucketState {
  tokens: number;
  lastRefillMs: number;
  ratePerSecond: number;
  queue: Promise<void>;
}

export interface TokenBucketRateLimiterOptions {
  limits?: Record<string, RateLimitRule>;
  defaultLimit?: RateLimitRule;
  nowFn?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
}

export interface RedisLike {
  eval(script: string, numkeys: number, ...args: (string | number)[]): Promise<unknown>;
}

export interface RedisRateLimiterOptions {
  redis: RedisLike;
  sellerAccountId: string;
  keyPrefix?: string;
  limits?: Record<string, RateLimitRule>;
  defaultLimit?: RateLimitRule;
  sleepFn?: (ms: number) => Promise<void>;
}

const DEFAULT_REDIS_KEY_PREFIX = "spapi:ratelimit";

const ACQUIRE_LUA = `
local key = KEYS[1]
local configured_rate = tonumber(ARGV[1])
local burst = tonumber(ARGV[2])

local t = redis.call("TIME")
local now_ms = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)

local data = redis.call("HMGET", key, "tokens", "last_refill_ms", "rate")
local tokens = tonumber(data[1])
local last_refill_ms = tonumber(data[2])
local rate = tonumber(data[3])

if rate == nil or rate > configured_rate then
  rate = configured_rate
end

if tokens == nil or last_refill_ms == nil then
  tokens = burst
  last_refill_ms = now_ms
else
  local elapsed_sec = math.max(0, (now_ms - last_refill_ms) / 1000)
  tokens = math.min(burst, tokens + elapsed_sec * rate)
  last_refill_ms = now_ms
end

local allowed = 0
local wait_ms = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
else
  wait_ms = math.ceil(((1 - tokens) / rate) * 1000)
end

local ttl_ms = math.max(60000, math.ceil((burst / rate) * 1000) * 2)
redis.call("HSET", key, "tokens", tostring(tokens), "last_refill_ms", tostring(last_refill_ms), "rate", tostring(rate))
redis.call("PEXPIRE", key, ttl_ms)

return { allowed, wait_ms }
`;

const UPDATE_RATE_LUA = `
local key = KEYS[1]
local observed_rate = tonumber(ARGV[1])
local configured_rate = tonumber(ARGV[2])
local target_rate = math.min(configured_rate, observed_rate)
local current_rate = tonumber(redis.call("HGET", key, "rate"))
if current_rate == nil or target_rate < current_rate then
  redis.call("HSET", key, "rate", tostring(target_rate))
end
return tostring(math.min(current_rate or configured_rate, target_rate))
`;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Parses an x-amzn-RateLimit-Limit header into a positive requests-per-second number.
 */
export function parseRateLimitHeader(headerValue: string): number | null {
  const parsed = Number.parseFloat(headerValue.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }
  return parsed;
}

/**
 * In-memory per-operation token bucket rate limiter with serialized async queueing.
 */
export class TokenBucketRateLimiter implements RateLimiter {
  private readonly limits: Record<string, RateLimitRule>;
  private readonly defaultLimit: RateLimitRule;
  private readonly nowFn: () => number;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly buckets = new Map<string, BucketState>();
  private readonly rateOverrides = new Map<string, number>();

  constructor(options: TokenBucketRateLimiterOptions = {}) {
    this.limits = options.limits ?? OPERATION_RATE_LIMITS;
    this.defaultLimit = options.defaultLimit ?? DEFAULT_RATE_LIMIT;
    this.nowFn = options.nowFn ?? Date.now;
    this.sleepFn = options.sleepFn ?? defaultSleep;
  }

  getRule(operation: string): RateLimitRule {
    const baseRule = this.limits[operation] ?? this.defaultLimit;
    return {
      ratePerSecond: this.rateOverrides.get(operation) ?? baseRule.ratePerSecond,
      burst: baseRule.burst,
    };
  }

  /**
   * Lowers the effective rate for an operation if x-amzn-RateLimit-Limit is stricter than configured.
   */
  updateRateLimit(operation: string, rateLimitHeader: string): void {
    const observedRate = parseRateLimitHeader(rateLimitHeader);
    if (observedRate === null) return;

    const baseRule = this.limits[operation] ?? this.defaultLimit;
    const currentRate = this.rateOverrides.get(operation) ?? baseRule.ratePerSecond;
    const nextRate = Math.min(baseRule.ratePerSecond, currentRate, observedRate);

    this.rateOverrides.set(operation, nextRate);

    const bucket = this.buckets.get(operation);
    if (bucket) {
      bucket.ratePerSecond = nextRate;
    }
  }

  /**
   * Acquires one token for the given operation, waiting if the bucket is empty.
   */
  acquire(operation: string): Promise<void> {
    const rule = this.getRule(operation);
    let bucket = this.buckets.get(operation);

    if (!bucket) {
      bucket = {
        tokens: rule.burst,
        lastRefillMs: this.nowFn(),
        ratePerSecond: rule.ratePerSecond,
        queue: Promise.resolve(),
      };
      this.buckets.set(operation, bucket);
    }

    const next = bucket.queue.then(() => this.takeToken(bucket, rule.burst));
    bucket.queue = next.catch(() => undefined);
    return next;
  }

  private async takeToken(bucket: BucketState, burst: number): Promise<void> {
    this.refill(bucket, burst);

    if (bucket.tokens < 1) {
      const missingTokens = 1 - bucket.tokens;
      const waitMs = Math.ceil((missingTokens / bucket.ratePerSecond) * 1000);
      await this.sleepFn(waitMs);
      this.refill(bucket, burst);
      if (bucket.tokens < 1) {
        bucket.tokens = 1;
      }
    }

    bucket.tokens -= 1;
  }

  private refill(bucket: BucketState, burst: number): void {
    const now = this.nowFn();
    const elapsedSeconds = Math.max(0, (now - bucket.lastRefillMs) / 1000);
    bucket.tokens = Math.min(burst, bucket.tokens + elapsedSeconds * bucket.ratePerSecond);
    bucket.lastRefillMs = now;
  }
}

/**
 * Distributed Redis-backed token bucket rate limiter shared across web and worker processes.
 */
export class RedisRateLimiter implements RateLimiter {
  private readonly redis: RedisLike;
  private readonly sellerAccountId: string;
  private readonly keyPrefix: string;
  private readonly limits: Record<string, RateLimitRule>;
  private readonly defaultLimit: RateLimitRule;
  private readonly sleepFn: (ms: number) => Promise<void>;

  constructor(options: RedisRateLimiterOptions) {
    this.redis = options.redis;
    this.sellerAccountId = options.sellerAccountId;
    this.keyPrefix = options.keyPrefix ?? DEFAULT_REDIS_KEY_PREFIX;
    this.limits = options.limits ?? OPERATION_RATE_LIMITS;
    this.defaultLimit = options.defaultLimit ?? DEFAULT_RATE_LIMIT;
    this.sleepFn = options.sleepFn ?? defaultSleep;
  }

  getKey(operation: string): string {
    return `${this.keyPrefix}:${this.sellerAccountId}:${operation}`;
  }

  getRule(operation: string): RateLimitRule {
    return this.limits[operation] ?? this.defaultLimit;
  }

  async acquire(operation: string): Promise<void> {
    const rule = this.getRule(operation);
    const key = this.getKey(operation);

    while (true) {
      const rawResult = (await this.redis.eval(
        ACQUIRE_LUA,
        1,
        key,
        rule.ratePerSecond,
        rule.burst,
      )) as [number, number];

      const allowed = Number(rawResult[0] ?? 0);
      const waitMs = Number(rawResult[1] ?? 0);

      if (allowed === 1) {
        return;
      }

      await this.sleepFn(Math.max(1, waitMs));
    }
  }

  async updateRateLimit(operation: string, rateLimitHeader: string): Promise<void> {
    const observedRate = parseRateLimitHeader(rateLimitHeader);
    if (observedRate === null) return;

    const rule = this.getRule(operation);
    const key = this.getKey(operation);
    await this.redis.eval(UPDATE_RATE_LUA, 1, key, observedRate, rule.ratePerSecond);
  }
}
