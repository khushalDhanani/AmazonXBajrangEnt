import type { Logger } from "pino";
import { SpApiAuthError, SpApiTimeoutError } from "./errors.js";
import { createSpApiLogger } from "./logger.js";

const DEFAULT_LWA_TOKEN_ENDPOINT = "https://api.amazon.com/auth/o2/token";
const TOKEN_REFRESH_BUFFER_SECONDS = 60;
const DEFAULT_TIMEOUT_MS = 30_000;

interface LwaTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

export interface LwaTokenClientOptions {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  tokenEndpoint?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  nowFn?: () => number;
  logger?: Logger;
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

/**
 * Manages LWA OAuth access tokens with in-memory caching and concurrent refresh deduplication.
 */
export class LwaTokenClient {
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly refreshToken: string;
  private readonly tokenEndpoint: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly nowFn: () => number;
  private readonly logger: Logger;

  private cachedToken: CachedToken | null = null;
  private inFlightRefresh: Promise<string> | null = null;

  constructor(options: LwaTokenClientOptions) {
    this.clientId = options.clientId;
    this.clientSecret = options.clientSecret;
    this.refreshToken = options.refreshToken;
    this.tokenEndpoint = options.tokenEndpoint ?? DEFAULT_LWA_TOKEN_ENDPOINT;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchFn = options.fetchFn ?? fetch;
    this.nowFn = options.nowFn ?? Date.now;
    this.logger = options.logger ?? createSpApiLogger();
  }

  /**
   * Returns a valid cached access token or refreshes it once for concurrent callers.
   */
  async getAccessToken(): Promise<string> {
    if (this.cachedToken && this.nowFn() < this.cachedToken.expiresAtMs) {
      return this.cachedToken.accessToken;
    }

    if (this.inFlightRefresh) {
      return this.inFlightRefresh;
    }

    this.inFlightRefresh = this.fetchFreshToken().finally(() => {
      this.inFlightRefresh = null;
    });

    return this.inFlightRefresh;
  }

  private async fetchFreshToken(): Promise<string> {
    const startedAt = this.nowFn();
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: this.refreshToken,
      client_id: this.clientId,
      client_secret: this.clientSecret,
    });

    let response: Response;
    try {
      response = await this.fetchFn(this.tokenEndpoint, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body: body.toString(),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error: unknown) {
      const durationMs = Math.max(0, this.nowFn() - startedAt);
      this.logger.error(
        {
          operation: "lwaTokenRefresh",
          status: 0,
          durationMs,
          attempt: 1,
          requestId: undefined,
        },
        "LWA token request failed",
      );

      if (isTimeoutError(error)) {
        throw new SpApiTimeoutError({
          timeoutMs: this.timeoutMs,
          attempt: 1,
          cause: error,
        });
      }

      throw new SpApiAuthError({
        status: 0,
        code: "network_error",
        description: error instanceof Error ? error.message : String(error),
      });
    }

    const durationMs = Math.max(0, this.nowFn() - startedAt);
    const requestId = response.headers.get("x-amzn-RequestId") ?? undefined;
    let payload: LwaTokenResponse | null = null;
    try {
      payload = (await response.json()) as LwaTokenResponse;
    } catch {
      payload = null;
    }

    if (!response.ok || !payload?.access_token) {
      this.logger.error(
        {
          operation: "lwaTokenRefresh",
          status: response.status,
          durationMs,
          attempt: 1,
          requestId,
        },
        "LWA token refresh rejected",
      );

      throw new SpApiAuthError({
        status: response.status,
        code: payload?.error,
        description: payload?.error_description,
        requestId,
      });
    }

    this.logger.info(
      {
        operation: "lwaTokenRefresh",
        status: response.status,
        durationMs,
        attempt: 1,
        requestId,
      },
      "LWA token refreshed",
    );

    const expiresInSeconds = typeof payload.expires_in === "number" ? payload.expires_in : 3600;
    const ttlSeconds = Math.max(0, expiresInSeconds - TOKEN_REFRESH_BUFFER_SECONDS);

    this.cachedToken = {
      accessToken: payload.access_token,
      expiresAtMs: this.nowFn() + ttlSeconds * 1000,
    };

    return this.cachedToken.accessToken;
  }
}
