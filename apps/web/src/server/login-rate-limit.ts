const MINUTE_MS = 60 * 1000;
const GLOBAL_KEY = "\0all";

export interface LoginRateLimitOptions {
  /** Failed logins from one client within `windowMs` before it is locked out. */
  maxFailuresPerClient: number;
  /** Failed logins from all clients within `windowMs` before every login is locked out. */
  maxFailuresGlobal: number;
  windowMs: number;
  lockoutMs: number;
}

export const DEFAULT_LOGIN_RATE_LIMIT: LoginRateLimitOptions = {
  maxFailuresPerClient: 5,
  maxFailuresGlobal: 50,
  windowMs: 15 * MINUTE_MS,
  lockoutMs: 15 * MINUTE_MS,
};

interface Bucket {
  failures: number[];
  lockedUntil: number;
}

/**
 * Counts failed logins per client and in total, in this server process's memory. A client over
 * its limit is locked out for `lockoutMs`; the global limit stops attempts spread over many
 * addresses. Counts reset when the server restarts, which is acceptable for the single web
 * process this app runs.
 */
export class LoginRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly options: LoginRateLimitOptions = DEFAULT_LOGIN_RATE_LIMIT) {}

  /** Seconds until `client` may try again (its own lockout only), or 0 when it may try now. */
  retryAfterSeconds(client: string, now: number = Date.now()): number {
    return this.secondsUntil(this.lockedUntil(client, now), now);
  }

  /**
   * Seconds left on the lockout for all clients, or 0. It only rejects wrong passwords, so an
   * attacker cannot keep the operator out by spending the global limit.
   */
  globalRetryAfterSeconds(now: number = Date.now()): number {
    return this.secondsUntil(this.lockedUntil(GLOBAL_KEY, now), now);
  }

  recordFailure(client: string, now: number = Date.now()): void {
    this.addFailure(client, this.options.maxFailuresPerClient, now);
    this.addFailure(GLOBAL_KEY, this.options.maxFailuresGlobal, now);
  }

  /** A successful login clears the client's failures (not the global count). */
  recordSuccess(client: string): void {
    this.buckets.delete(client);
  }

  private secondsUntil(until: number, now: number): number {
    return until > now ? Math.ceil((until - now) / 1000) : 0;
  }

  private lockedUntil(key: string, now: number): number {
    const bucket = this.buckets.get(key);
    if (!bucket) return 0;
    bucket.failures = bucket.failures.filter((at) => now - at < this.options.windowMs);
    if (bucket.failures.length === 0 && bucket.lockedUntil <= now) {
      this.buckets.delete(key);
      return 0;
    }
    return bucket.lockedUntil;
  }

  private addFailure(key: string, limit: number, now: number): void {
    this.lockedUntil(key, now);
    const bucket = this.buckets.get(key) ?? { failures: [], lockedUntil: 0 };
    bucket.failures.push(now);
    if (bucket.failures.length >= limit) {
      bucket.lockedUntil = now + this.options.lockoutMs;
      bucket.failures = [];
    }
    this.buckets.set(key, bucket);
  }
}

/**
 * The client address as the proxy in front of the app reports it. Visitors can set these headers
 * themselves, so they are read only when TRUST_PROXY=true (a proxy you run overwrites them);
 * otherwise every client shares the key "unknown".
 */
export function loginClientKey(
  request: Request,
  env: Record<string, string | undefined> = process.env,
): string {
  if (env.TRUST_PROXY !== "true") return "unknown";
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip")?.trim() || "unknown";
}

/** The limiter shared by every login request in this server process. */
export const loginRateLimiter = new LoginRateLimiter();
