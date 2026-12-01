import type { Logger } from "pino";
import { SpApiAuthError, SpApiError, SpApiTimeoutError, type SpApiErrorDetail } from "./errors.js";
import { createSpApiLogger } from "./logger.js";
import type { RateLimiter } from "./rate-limiter.js";

const DEFAULT_MAX_ATTEMPTS = 4;
const DEFAULT_BASE_DELAY_MS = 250;
const DEFAULT_TIMEOUT_MS = 30_000;

export interface AccessTokenProvider {
  getAccessToken(): Promise<string>;
}

export interface SpApiHttpClientOptions {
  baseUrl: string;
  userAgent: string;
  tokenProvider: AccessTokenProvider;
  rateLimiter?: RateLimiter;
  logger?: Logger;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  randomFn?: () => number;
  nowFn?: () => number;
  maxAttempts?: number;
  baseDelayMs?: number;
}

export interface SpApiRequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  query?: Record<string, string | undefined>;
  operation?: string;
  /** JSON request body (sent with content-type application/json). */
  body?: unknown;
}

export interface SpApiResponseWithMeta<T> {
  data: T;
  requestId: string | undefined;
}

interface SpApiErrorBody {
  errors?: SpApiErrorDetail[];
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headerValue: string | null, nowMs: number): number | null {
  if (!headerValue) return null;

  const trimmed = headerValue.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Math.max(0, Math.ceil(Number(trimmed) * 1000));
  }

  const parsedDateMs = Date.parse(trimmed);
  if (!Number.isNaN(parsedDateMs)) {
    return Math.max(0, parsedDateMs - nowMs);
  }

  return null;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

/**
 * Low-level HTTP client for SP-API with timeouts, structured pino logs, and retry/backoff handling.
 */
export class SpApiHttpClient {
  private readonly baseUrl: string;
  private readonly userAgent: string;
  private readonly tokenProvider: AccessTokenProvider;
  private readonly rateLimiter: RateLimiter | undefined;
  private readonly logger: Logger;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly randomFn: () => number;
  private readonly nowFn: () => number;
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;

  constructor(options: SpApiHttpClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.userAgent = options.userAgent;
    this.tokenProvider = options.tokenProvider;
    this.rateLimiter = options.rateLimiter;
    this.logger = options.logger ?? createSpApiLogger();
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchFn = options.fetchFn ?? fetch;
    this.sleepFn = options.sleepFn ?? defaultSleep;
    this.randomFn = options.randomFn ?? Math.random;
    this.nowFn = options.nowFn ?? Date.now;
    this.maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    this.baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  }

  /**
   * Sends an authenticated SP-API request and returns the parsed JSON body.
   */
  async request<T>(path: string, options: SpApiRequestOptions = {}): Promise<T> {
    const result = await this.requestWithMeta<T>(path, options);
    return result.data;
  }

  /**
   * Sends an authenticated SP-API request and returns data along with x-amzn-RequestId.
   */
  async requestWithMeta<T>(
    path: string,
    options: SpApiRequestOptions = {},
  ): Promise<SpApiResponseWithMeta<T>> {
    const url = this.buildUrl(path, options.query);
    const method = options.method ?? "GET";
    const operation = options.operation ?? path;

    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      // The caller takes the first attempt's token; every retry (timeout, 5xx or 429) takes its own.
      if (attempt > 1) await this.rateLimiter?.acquire(operation);
      const accessToken = await this.tokenProvider.getAccessToken();
      const startedAt = this.nowFn();

      let response: Response;
      try {
        response = await this.fetchFn(url, {
          method,
          headers: {
            "x-amz-access-token": accessToken,
            "user-agent": this.userAgent,
            accept: "application/json",
            ...(options.body === undefined ? {} : { "content-type": "application/json" }),
          },
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (error: unknown) {
        if (error instanceof SpApiAuthError) {
          throw error;
        }

        const durationMs = Math.max(0, this.nowFn() - startedAt);
        const timedOut = isTimeoutError(error);
        const logPayload = {
          operation,
          status: 0,
          durationMs,
          attempt,
          requestId: undefined,
        };

        if (attempt >= this.maxAttempts) {
          this.logger.error(
            logPayload,
            timedOut ? "SP-API request timed out" : "SP-API network error",
          );
          if (timedOut) {
            throw new SpApiTimeoutError({
              timeoutMs: this.timeoutMs,
              attempt,
              cause: error,
            });
          }
          throw new SpApiError({
            status: 0,
            errors: [],
            message: error instanceof Error ? error.message : String(error),
            cause: error,
          });
        }

        this.logger.warn(
          logPayload,
          timedOut ? "SP-API request timed out, retrying" : "SP-API network error, retrying",
        );
        await this.sleepFn(this.computeBackoffMs(attempt));
        continue;
      }

      const durationMs = Math.max(0, this.nowFn() - startedAt);
      const requestId = response.headers.get("x-amzn-RequestId") ?? undefined;
      const rateLimitHeader = response.headers.get("x-amzn-RateLimit-Limit");
      if (rateLimitHeader) {
        await this.rateLimiter?.updateRateLimit?.(operation, rateLimitHeader);
      }

      const logPayload = {
        operation,
        status: response.status,
        durationMs,
        attempt,
        requestId,
      };

      if (response.ok) {
        this.logger.info(logPayload, "SP-API request succeeded");
        return {
          data: (await response.json()) as T,
          requestId,
        };
      }

      const errors = await this.parseErrors(response);
      const retryable = isRetryableStatus(response.status);

      if (!retryable || attempt >= this.maxAttempts) {
        this.logger.error(logPayload, "SP-API request failed");
        throw new SpApiError({
          status: response.status,
          errors,
          requestId,
        });
      }

      this.logger.warn(logPayload, "SP-API request throttled or server error, retrying");
      const retryAfterMs = parseRetryAfterMs(response.headers.get("Retry-After"), this.nowFn());
      const delayMs = retryAfterMs ?? this.computeBackoffMs(attempt);
      await this.sleepFn(delayMs);
    }

    throw new SpApiError({
      status: 500,
      errors: [],
      message: "SP-API request exhausted retry attempts",
    });
  }

  private buildUrl(path: string, query?: Record<string, string | undefined>): string {
    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    const url = new URL(`${this.baseUrl}${normalizedPath}`);

    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) {
          url.searchParams.set(key, value);
        }
      }
    }

    return url.toString();
  }

  private computeBackoffMs(attempt: number): number {
    const exponential = this.baseDelayMs * 2 ** (attempt - 1);
    const jitterMultiplier = 0.5 + this.randomFn() * 0.5;
    return Math.ceil(exponential * jitterMultiplier);
  }

  private async parseErrors(response: Response): Promise<SpApiErrorDetail[]> {
    try {
      const body = (await response.json()) as SpApiErrorBody;
      return Array.isArray(body.errors) ? body.errors : [];
    } catch {
      return [];
    }
  }
}
