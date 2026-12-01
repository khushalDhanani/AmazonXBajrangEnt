import { Writable } from "node:stream";
import { gzipSync } from "node:zlib";
import {
  FINANCE_BALANCES_FIXTURE,
  FINANCE_SUMMARY_FIXTURE,
  FINANCE_TRANSACTION_FIXTURES,
  ORDER_FIXTURES,
} from "@amazonxbaj/shared/testing";
import { describe, expect, it, vi } from "vitest";
import {
  createSpApiClient,
  decodeReportBytes,
  createSpApiLogger,
  loadSpApiConfig,
  LwaTokenClient,
  OPERATION_RATE_LIMITS,
  ORDERS_INCLUDED_DATA_VALUES,
  parseTabDelimitedReport,
  RETURNS_REPORT_TYPES,
  searchOrdersResponseSchema,
  sellerIdProblem,
  SpApiAuthError,
  SpApiError,
  SpApiHttpClient,
  SpApiSchemaError,
  SpApiTimeoutError,
  SpApiReportError,
  SpApiValidationError,
  syncOrders,
  TokenBucketRateLimiter,
  type OrdersIncludedData,
  type SpApiConfig,
} from "../index.js";

function createLiveConfig(overrides: Partial<SpApiConfig> = {}): SpApiConfig {
  return {
    mode: "live",
    endpoint: "https://sellingpartnerapi-eu.amazon.com",
    marketplaceId: "A21TJRUUN4KGV",
    userAgent: "SellerDashboard/0.1 (Language=TypeScript; Platform=Node)",
    timeoutMs: 5000,
    strictSchema: true,
    sellerAccountId: "seller-in-1",
    lwaClientId: "test-client-id",
    lwaClientSecret: "super-secret-lwa-client-secret",
    refreshToken: "super-secret-lwa-refresh-token",
    ...overrides,
  };
}

function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      "content-type": "application/json",
      ...init.headers,
    },
  });
}

function createMemoryLogStream(): { stream: Writable; getLines: () => string[] } {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk));
      callback();
    },
  });

  return {
    stream,
    getLines: () =>
      chunks
        .join("")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
  };
}

/**
 * A fake Orders API v2026-01-01 over mocked fetch, serving the synthetic ORDER_FIXTURES in pages
 * of `pageSize`. No request leaves the process.
 */
function createFixtureOrdersApi(pageSize: number) {
  const searchUrls: URL[] = [];
  const fetchFn = vi.fn<typeof fetch>().mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (url.href === "https://api.amazon.com/auth/o2/token") {
      return jsonResponse({ access_token: "Atza|fixture-token", expires_in: 3600 });
    }
    const single = /^\/orders\/2026-01-01\/orders\/(.+)$/.exec(url.pathname);
    if (single) {
      const order = ORDER_FIXTURES.find((o) => o.orderId === decodeURIComponent(single[1] ?? ""));
      return order
        ? jsonResponse({ order })
        : jsonResponse({ errors: [{ code: "NotFound", message: "Not found" }] }, { status: 404 });
    }
    searchUrls.push(url);
    const offset = Number(url.searchParams.get("paginationToken") ?? "0");
    const orders = ORDER_FIXTURES.slice(offset, offset + pageSize);
    const nextOffset = offset + orders.length;
    return jsonResponse(
      nextOffset < ORDER_FIXTURES.length
        ? { orders, pagination: { nextToken: String(nextOffset) } }
        : { orders },
    );
  });
  const client = createSpApiClient({
    config: createLiveConfig(),
    fetchFn,
    logger: createSpApiLogger({ level: "silent" }),
    rateLimiter: { acquire: async () => undefined },
  });
  return { client, fetchFn, searchUrls };
}

describe("loadSpApiConfig", () => {
  it("defaults SPAPI_MODE to mock, strictSchema to true (even in production), and requires credentials in non-mock modes", () => {
    const mockDevConfig = loadSpApiConfig({ NODE_ENV: "development" });
    expect(mockDevConfig.mode).toBe("mock");
    expect(mockDevConfig.marketplaceId).toBe("A21TJRUUN4KGV");
    expect(mockDevConfig.timeoutMs).toBe(30_000);
    expect(mockDevConfig.strictSchema).toBe(true);

    const prodConfig = loadSpApiConfig({ NODE_ENV: "production" });
    expect(prodConfig.strictSchema).toBe(true);

    const overrideProdConfig = loadSpApiConfig({
      NODE_ENV: "production",
      SPAPI_STRICT_SCHEMA: "false",
      SPAPI_TIMEOUT_MS: "15000",
      SPAPI_SELLER_ACCOUNT_ID: "seller-custom",
      LWA_CLIENT_ID: "",
    });
    expect(overrideProdConfig.strictSchema).toBe(false);
    expect(overrideProdConfig.timeoutMs).toBe(15_000);
    expect(overrideProdConfig.sellerAccountId).toBe("seller-custom");

    const explicitTrueConfig = loadSpApiConfig({
      NODE_ENV: "production",
      SPAPI_STRICT_SCHEMA: "true",
    });
    expect(explicitTrueConfig.strictSchema).toBe(true);

    expect(() => loadSpApiConfig({ SPAPI_MODE: "sandbox" })).toThrow();
    expect(() =>
      loadSpApiConfig({
        SPAPI_MODE: "sandbox",
        LWA_CLIENT_ID: "id",
      }),
    ).toThrow();
    expect(() =>
      loadSpApiConfig({
        SPAPI_MODE: "sandbox",
        LWA_CLIENT_ID: "id",
        LWA_CLIENT_SECRET: "secret",
      }),
    ).toThrow();
    expect(() =>
      loadSpApiConfig({
        SPAPI_MODE: "live",
        LWA_CLIENT_ID: "id",
        LWA_CLIENT_SECRET: "secret",
        SP_API_REFRESH_TOKEN: "refresh",
      }),
    ).not.toThrow();
  });
});

describe("LwaTokenClient", () => {
  it("caches the token and sends only one refresh request for concurrent calls", async () => {
    let now = 1_000_000;
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        access_token: "Atza|token-1",
        expires_in: 3600,
      }),
    );

    const tokenClient = new LwaTokenClient({
      clientId: "cid",
      clientSecret: "csecret",
      refreshToken: "rtoken",
      fetchFn: fetchMock,
      nowFn: () => now,
      logger: createSpApiLogger({ level: "silent" }),
    });

    const [t1, t2, t3] = await Promise.all([
      tokenClient.getAccessToken(),
      tokenClient.getAccessToken(),
      tokenClient.getAccessToken(),
    ]);

    expect(t1).toBe("Atza|token-1");
    expect(t2).toBe("Atza|token-1");
    expect(t3).toBe("Atza|token-1");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://api.amazon.com/auth/o2/token");
    expect(init?.method).toBe("POST");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(init?.body).toBe(
      "grant_type=refresh_token&refresh_token=rtoken&client_id=cid&client_secret=csecret",
    );

    // Still cached before expires_in - 60s
    now += 3539 * 1000;
    expect(await tokenClient.getAccessToken()).toBe("Atza|token-1");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Expired at expires_in - 60s
    now += 1000;
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        access_token: "Atza|token-2",
        expires_in: 3600,
      }),
    );
    expect(await tokenClient.getAccessToken()).toBe("Atza|token-2");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("throws SpApiAuthError with LWA error code and is never retried", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        jsonResponse(
          { error: "invalid_grant", error_description: "The refresh token is invalid" },
          { status: 400, headers: { "x-amzn-RequestId": "lwa-req-1" } },
        ),
      );

    const client = createSpApiClient({
      config: createLiveConfig(),
      fetchFn: fetchMock,
      logger: createSpApiLogger({ level: "silent" }),
      sleepFn: async () => undefined,
    });

    await expect(
      client.searchOrders({
        marketplaceIds: ["A21TJRUUN4KGV"],
        createdAfter: "2026-11-01T00:00:00.000Z",
      }),
    ).rejects.toMatchObject({
      name: "SpApiAuthError",
      status: 400,
      code: "invalid_grant",
      requestId: "lwa-req-1",
    } satisfies Partial<SpApiAuthError>);

    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Timeout and network failure in LWA token exchange
    const timeoutTokenClient = new LwaTokenClient({
      clientId: "cid",
      clientSecret: "csecret",
      refreshToken: "rtoken",
      fetchFn: vi
        .fn<typeof fetch>()
        .mockRejectedValue(new DOMException("Timed out", "TimeoutError")),
      logger: createSpApiLogger({ level: "silent" }),
    });
    await expect(timeoutTokenClient.getAccessToken()).rejects.toBeInstanceOf(SpApiTimeoutError);

    const netErrTokenClient = new LwaTokenClient({
      clientId: "cid",
      clientSecret: "csecret",
      refreshToken: "rtoken",
      fetchFn: vi.fn<typeof fetch>().mockRejectedValue(new TypeError("ECONNRESET")),
      logger: createSpApiLogger({ level: "silent" }),
    });
    await expect(netErrTokenClient.getAccessToken()).rejects.toMatchObject({
      name: "SpApiAuthError",
      status: 0,
      code: "network_error",
    });
  });
});

describe("SpApiHttpClient", () => {
  it("sends user-agent, x-amz-access-token, accept, and AbortSignal.timeout on every request", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url === "https://api.amazon.com/auth/o2/token") {
        return jsonResponse({ access_token: "Atza|abc", expires_in: 3600 });
      }
      if (url.includes("/orders/2026-01-01/orders/408-1000001-1111111")) {
        return jsonResponse({ order: ORDER_FIXTURES[0] });
      }
      return jsonResponse({ orders: [] });
    });

    const client = createSpApiClient({
      config: createLiveConfig(),
      fetchFn: fetchMock,
      logger: createSpApiLogger({ level: "silent" }),
    });

    await client.searchOrders({
      marketplaceIds: ["A21TJRUUN4KGV"],
      createdAfter: "2026-11-01T00:00:00.000Z",
      includedData: ["FULFILLMENT", "PACKAGES"],
      fulfillmentStatuses: ["UNSHIPPED", "SHIPPED"],
      fulfilledBy: ["MERCHANT"],
    });

    await client.getOrder("408-1000001-1111111", {
      includedData: ["FULFILLMENT"],
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);

    const searchCall = fetchMock.mock.calls[1];
    const searchUrl = new URL(String(searchCall?.[0]));
    expect(searchUrl.pathname).toBe("/orders/2026-01-01/orders");
    expect(searchUrl.searchParams.get("marketplaceIds")).toBe("A21TJRUUN4KGV");
    expect(searchUrl.searchParams.get("includedData")).toBe("FULFILLMENT,PACKAGES");
    expect(searchUrl.searchParams.get("fulfillmentStatuses")).toBe("UNSHIPPED,SHIPPED");
    expect(searchUrl.searchParams.get("fulfilledBy")).toBe("MERCHANT");

    for (const call of [fetchMock.mock.calls[1], fetchMock.mock.calls[2]]) {
      const headers = call?.[1]?.headers as Record<string, string>;
      expect(headers["user-agent"]).toBe(
        "SellerDashboard/0.1 (Language=TypeScript; Platform=Node)",
      );
      expect(headers["x-amz-access-token"]).toBe("Atza|abc");
      expect(headers.accept).toBe("application/json");
      expect(call?.[1]?.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it("retries timeouts and 429, throws SpApiTimeoutError when exhausted, and never retries 400", async () => {
    const sleepCalls: number[] = [];
    const timeoutErr = new DOMException("Timed out", "TimeoutError");

    const timeoutThenOkFetch = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(timeoutErr)
      .mockRejectedValueOnce(new TypeError("network reset"))
      .mockResolvedValueOnce(jsonResponse({ orders: [] }, { status: 200 }));

    const retryClient = new SpApiHttpClient({
      baseUrl: "https://sellingpartnerapi-eu.amazon.com",
      userAgent: "SellerDashboard/0.1 (Language=TypeScript; Platform=Node)",
      tokenProvider: { getAccessToken: async () => "Atza|token" },
      fetchFn: timeoutThenOkFetch,
      sleepFn: async (ms) => {
        sleepCalls.push(ms);
      },
      randomFn: () => 0.5,
      logger: createSpApiLogger({ level: "silent" }),
    });

    expect(await retryClient.request("/orders/2026-01-01/orders")).toEqual({ orders: [] });
    expect(timeoutThenOkFetch).toHaveBeenCalledTimes(3);
    expect(sleepCalls).toHaveLength(2);

    // Exhausting all 4 attempts on timeout throws SpApiTimeoutError
    const alwaysTimeoutFetch = vi.fn<typeof fetch>().mockRejectedValue(timeoutErr);
    const exhaustedClient = new SpApiHttpClient({
      baseUrl: "https://sellingpartnerapi-eu.amazon.com",
      userAgent: "SellerDashboard/0.1 (Language=TypeScript; Platform=Node)",
      tokenProvider: { getAccessToken: async () => "Atza|token" },
      fetchFn: alwaysTimeoutFetch,
      sleepFn: async () => undefined,
      logger: createSpApiLogger({ level: "silent" }),
      timeoutMs: 1234,
    });

    await expect(exhaustedClient.request("/orders/2026-01-01/orders")).rejects.toBeInstanceOf(
      SpApiTimeoutError,
    );
    expect(alwaysTimeoutFetch).toHaveBeenCalledTimes(4);

    // 429 respects Retry-After
    const throttleSleeps: number[] = [];
    const throttledFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(
          { errors: [{ code: "QuotaExceeded", message: "Too many requests" }] },
          { status: 429, headers: { "Retry-After": "2", "x-amzn-RequestId": "req-429" } },
        ),
      )
      .mockResolvedValueOnce(jsonResponse({ orders: [] }, { status: 200 }));

    const throttledClient = new SpApiHttpClient({
      baseUrl: "https://sellingpartnerapi-eu.amazon.com",
      userAgent: "SellerDashboard/0.1 (Language=TypeScript; Platform=Node)",
      tokenProvider: { getAccessToken: async () => "Atza|token" },
      fetchFn: throttledFetch,
      sleepFn: async (ms) => {
        throttleSleeps.push(ms);
      },
      logger: createSpApiLogger({ level: "silent" }),
    });

    await throttledClient.request("/orders/2026-01-01/orders");
    expect(throttleSleeps).toEqual([2000]);

    // 400 must never be retried and throws SpApiError with status, errors, requestId
    const badRequestFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        jsonResponse(
          { errors: [{ code: "InvalidInput", message: "Bad parameter" }] },
          { status: 400, headers: { "x-amzn-RequestId": "req-400" } },
        ),
      );

    const failingClient = new SpApiHttpClient({
      baseUrl: "https://sellingpartnerapi-eu.amazon.com",
      userAgent: "SellerDashboard/0.1 (Language=TypeScript; Platform=Node)",
      tokenProvider: { getAccessToken: async () => "Atza|token" },
      fetchFn: badRequestFetch,
      sleepFn: async () => undefined,
      logger: createSpApiLogger({ level: "silent" }),
    });

    await expect(failingClient.request("/orders/2026-01-01/orders")).rejects.toMatchObject({
      name: "SpApiError",
      status: 400,
      requestId: "req-400",
      errors: [{ code: "InvalidInput", message: "Bad parameter" }],
    } satisfies Partial<SpApiError>);
    expect(badRequestFetch).toHaveBeenCalledTimes(1);
  });

  it("lowers rate limit from x-amzn-RateLimit-Limit header but never raises it above configured", async () => {
    const rateLimiter = new TokenBucketRateLimiter();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({ orders: [] }, { headers: { "x-amzn-RateLimit-Limit": "0.002" } }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ orders: [] }, { headers: { "x-amzn-RateLimit-Limit": "10.0" } }),
      );

    const httpClient = new SpApiHttpClient({
      baseUrl: "https://sellingpartnerapi-eu.amazon.com",
      userAgent: "SellerDashboard/0.1 (Language=TypeScript; Platform=Node)",
      tokenProvider: { getAccessToken: async () => "Atza|token" },
      rateLimiter,
      fetchFn: fetchMock,
      logger: createSpApiLogger({ level: "silent" }),
    });

    await httpClient.request("/orders/2026-01-01/orders", { operation: "searchOrders" });
    expect(rateLimiter.getRule("searchOrders").ratePerSecond).toBe(0.002);

    // Higher header value must NOT raise above lowered/configured rate
    await httpClient.request("/orders/2026-01-01/orders", { operation: "searchOrders" });
    expect(rateLimiter.getRule("searchOrders").ratePerSecond).toBe(0.002);

    // Invalid rate limit header is ignored
    rateLimiter.updateRateLimit("searchOrders", "invalid");
    expect(rateLimiter.getRule("searchOrders").ratePerSecond).toBe(0.002);

    // 5xx retry with HTTP-date Retry-After and network failure exhaustion
    const now = Date.parse("2026-11-27T10:00:00.000Z");
    const serverErrorSleeps: number[] = [];
    const serverErrFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response("unavailable", {
          status: 503,
          headers: { "Retry-After": "Fri, 27 Nov 2026 10:00:03 GMT" },
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ orders: [] }));

    const dateRetryClient = new SpApiHttpClient({
      baseUrl: "https://sellingpartnerapi-eu.amazon.com/",
      userAgent: "SellerDashboard/0.1 (Language=TypeScript; Platform=Node)",
      tokenProvider: { getAccessToken: async () => "Atza|token" },
      fetchFn: serverErrFetch,
      nowFn: () => now,
      sleepFn: async (ms) => {
        serverErrorSleeps.push(ms);
      },
      logger: createSpApiLogger({ level: "silent" }),
    });

    await dateRetryClient.request("orders/2026-01-01/orders");
    expect(serverErrorSleeps).toEqual([3000]);

    const alwaysNetErrClient = new SpApiHttpClient({
      baseUrl: "https://sellingpartnerapi-eu.amazon.com",
      userAgent: "SellerDashboard/0.1 (Language=TypeScript; Platform=Node)",
      tokenProvider: { getAccessToken: async () => "Atza|token" },
      fetchFn: vi.fn<typeof fetch>().mockRejectedValue(new TypeError("socket hang up")),
      sleepFn: async () => undefined,
      logger: createSpApiLogger({ level: "silent" }),
    });
    await expect(alwaysNetErrClient.request("/orders/2026-01-01/orders")).rejects.toMatchObject({
      name: "SpApiError",
      status: 0,
    });
  });
});

describe("Structured logging and secret redaction", () => {
  it("logs operation, status, durationMs, attempt, requestId and never outputs any secret value", async () => {
    const { stream, getLines } = createMemoryLogStream();
    const logger = createSpApiLogger({ level: "info", destination: stream });

    const secretAccessToken = "SECRET_ACCESS_TOKEN_12345";
    const secretRefreshToken = "SECRET_REFRESH_TOKEN_67890";
    const secretClientSecret = "SECRET_CLIENT_SECRET_ABCDE";
    const secretAuthHeader = "Bearer SECRET_AUTH_XYZ";

    // Explicit log call with sensitive keys to verify redaction paths directly
    logger.info(
      {
        access_token: secretAccessToken,
        refresh_token: secretRefreshToken,
        client_secret: secretClientSecret,
        authorization: secretAuthHeader,
        "x-amz-access-token": secretAccessToken,
        headers: {
          authorization: secretAuthHeader,
          "x-amz-access-token": secretAccessToken,
        },
      },
      "redaction test",
    );

    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      if (String(input) === "https://api.amazon.com/auth/o2/token") {
        return jsonResponse(
          { access_token: secretAccessToken, expires_in: 3600 },
          { headers: { "x-amzn-RequestId": "lwa-req-99" } },
        );
      }
      return jsonResponse({ orders: [] }, { headers: { "x-amzn-RequestId": "spapi-req-42" } });
    });

    const client = createSpApiClient({
      config: createLiveConfig({
        lwaClientSecret: secretClientSecret,
        refreshToken: secretRefreshToken,
      }),
      fetchFn: fetchMock,
      logger,
    });

    await client.searchOrders({
      marketplaceIds: ["A21TJRUUN4KGV"],
      createdAfter: "2026-11-01T00:00:00.000Z",
    });

    const rawLogs = getLines().join("\n");
    expect(rawLogs).not.toContain(secretAccessToken);
    expect(rawLogs).not.toContain(secretRefreshToken);
    expect(rawLogs).not.toContain(secretClientSecret);
    expect(rawLogs).not.toContain(secretAuthHeader);

    const parsedLines = getLines().map((line) => JSON.parse(line) as Record<string, unknown>);
    const apiLog = parsedLines.find((entry) => entry.operation === "searchOrders");
    expect(apiLog).toBeDefined();
    expect(apiLog?.status).toBe(200);
    expect(typeof apiLog?.durationMs).toBe("number");
    expect(apiLog?.attempt).toBe(1);
    expect(apiLog?.requestId).toBe("spapi-req-42");
  });
});

describe("Schema validation", () => {
  it("passes fixture data (keeping passthrough fields) and throws SpApiSchemaError on broken order in strict mode", async () => {
    const parsedFixtures = searchOrdersResponseSchema.safeParse({
      orders: ORDER_FIXTURES,
      extraTopLevelField: "preserved",
    });
    expect(parsedFixtures.success).toBe(true);
    if (parsedFixtures.success) {
      expect((parsedFixtures.data as { extraTopLevelField?: string }).extraTopLevelField).toBe(
        "preserved",
      );
    }

    const brokenPayload = {
      orders: [
        {
          orderId: "",
          createdTime: "2026-11-20T08:15:00.000Z",
          lastUpdatedTime: "2026-11-20T09:00:00.000Z",
          salesChannel: {},
          orderItems: "not-an-array",
        },
      ],
    };

    const validOrder = ORDER_FIXTURES[0];
    const mixedPayload = {
      orders: [validOrder, { ...validOrder, orderId: "408-BAD-1", orderItems: 7 }],
    };
    let servePayload: unknown = brokenPayload;
    const strictFetch = vi.fn<typeof fetch>().mockImplementation(async () =>
      jsonResponse(servePayload, {
        headers: { "x-amzn-RequestId": "req-schema-fail" },
      }),
    );

    const strictClient = createSpApiClient({
      config: createLiveConfig({ strictSchema: true }),
      tokenClient: new LwaTokenClient({
        clientId: "cid",
        clientSecret: "csec",
        refreshToken: "rtok",
        fetchFn: async () => jsonResponse({ access_token: "Atza|tok", expires_in: 3600 }),
        logger: createSpApiLogger({ level: "silent" }),
      }),
      fetchFn: strictFetch,
      logger: createSpApiLogger({ level: "silent" }),
    });

    const search = (client: typeof strictClient) =>
      client.searchOrders({
        marketplaceIds: ["A21TJRUUN4KGV"],
        createdAfter: "2026-11-01T00:00:00.000Z",
      });

    // Strict mode: a broken order no longer fails the page; it comes back for dead-lettering.
    const brokenPage = await search(strictClient);
    expect(brokenPage.orders).toEqual([]);
    expect(brokenPage.invalidOrders).toMatchObject([
      { index: 0, orderId: null, lastUpdatedTime: "2026-11-20T09:00:00.000Z" },
    ]);
    expect(brokenPage.invalidOrders[0]?.issues.length).toBeGreaterThan(0);

    // A valid order on the same page still comes through.
    servePayload = mixedPayload;
    const mixedPage = await search(strictClient);
    expect(mixedPage.orders.map((order) => order.orderId)).toEqual([validOrder?.orderId]);
    expect(mixedPage.invalidOrders).toMatchObject([{ index: 1, orderId: "408-BAD-1" }]);
    expect(mixedPage.requestId).toBe("req-schema-fail");

    // searchAllOrders cannot dead-letter, so it still fails closed on an invalid order.
    await expect(async () => {
      for await (const order of strictClient.searchAllOrders({
        marketplaceIds: ["A21TJRUUN4KGV"],
        createdAfter: "2026-11-01T00:00:00.000Z",
      })) {
        expect(order).toBeDefined();
      }
    }).rejects.toMatchObject({ name: "SpApiSchemaError" });

    // A malformed page envelope still throws.
    servePayload = { orders: "not-an-array" };
    await expect(search(strictClient)).rejects.toMatchObject({
      name: "SpApiSchemaError",
      requestId: "req-schema-fail",
    } satisfies Partial<SpApiSchemaError>);
    servePayload = brokenPayload;

    // Non-strict mode logs warning and returns raw body
    const { stream, getLines } = createMemoryLogStream();
    const nonStrictLogger = createSpApiLogger({ level: "warn", destination: stream });
    const nonStrictClient = createSpApiClient({
      config: createLiveConfig({ strictSchema: false }),
      tokenClient: new LwaTokenClient({
        clientId: "cid",
        clientSecret: "csec",
        refreshToken: "rtok",
        fetchFn: async () => jsonResponse({ access_token: "Atza|tok", expires_in: 3600 }),
        logger: nonStrictLogger,
      }),
      fetchFn: strictFetch,
      logger: nonStrictLogger,
    });

    const rawResult = await nonStrictClient.searchOrders({
      marketplaceIds: ["A21TJRUUN4KGV"],
      createdAfter: "2026-11-01T00:00:00.000Z",
    });

    expect(rawResult).toEqual({
      ...brokenPayload,
      invalidOrders: [],
      requestId: "req-schema-fail",
    });
    expect(getLines().some((line) => line.includes("schema validation"))).toBe(true);

    // SPAPI_STRICT_SCHEMA=false parsed through loadSpApiConfig also allows raw getOrder responses.
    const brokenOrderPayload = {
      payload: {
        orderId: "408-RAW-GETORDER-1",
        orderItems: "unexpected-shape",
      },
    };
    const envNonStrictConfig = loadSpApiConfig({
      SPAPI_MODE: "live",
      LWA_CLIENT_ID: "cid",
      LWA_CLIENT_SECRET: "csec",
      SP_API_REFRESH_TOKEN: "rtok",
      SPAPI_STRICT_SCHEMA: "false",
    });
    const orderStrictFetch = vi.fn<typeof fetch>().mockImplementation(async () =>
      jsonResponse(brokenOrderPayload, {
        headers: { "x-amzn-RequestId": "req-get-order-drift" },
      }),
    );
    const strictOrderClient = createSpApiClient({
      config: createLiveConfig({ strictSchema: true }),
      tokenClient: new LwaTokenClient({
        clientId: "cid",
        clientSecret: "csec",
        refreshToken: "rtok",
        fetchFn: async () => jsonResponse({ access_token: "Atza|tok", expires_in: 3600 }),
        logger: createSpApiLogger({ level: "silent" }),
      }),
      fetchFn: orderStrictFetch,
      logger: createSpApiLogger({ level: "silent" }),
    });
    await expect(strictOrderClient.getOrder("408-RAW-GETORDER-1")).rejects.toMatchObject({
      name: "SpApiSchemaError",
      requestId: "req-get-order-drift",
    });

    const envLogs = createMemoryLogStream();
    const envLogger = createSpApiLogger({ level: "warn", destination: envLogs.stream });
    const envNonStrictClient = createSpApiClient({
      config: envNonStrictConfig,
      tokenClient: new LwaTokenClient({
        clientId: "cid",
        clientSecret: "csec",
        refreshToken: "rtok",
        fetchFn: async () => jsonResponse({ access_token: "Atza|tok", expires_in: 3600 }),
        logger: envLogger,
      }),
      fetchFn: orderStrictFetch,
      logger: envLogger,
    });
    const rawOrderResult = await envNonStrictClient.getOrder("408-RAW-GETORDER-1");
    expect(rawOrderResult).toEqual(brokenOrderPayload);
    expect(envLogs.getLines().some((line) => line.includes("schema validation"))).toBe(true);
  });
});

describe("searchOrders validation and pagination", () => {
  it("rejects both or neither of createdAfter and lastUpdatedAfter", async () => {
    const client = createSpApiClient({ config: loadSpApiConfig({ SPAPI_MODE: "mock" }) });

    await expect(client.searchOrders({})).rejects.toBeInstanceOf(SpApiValidationError);

    await expect(
      client.searchOrders({
        createdAfter: "2026-11-01T00:00:00.000Z",
        lastUpdatedAfter: "2026-11-01T00:00:00.000Z",
      }),
    ).rejects.toBeInstanceOf(SpApiValidationError);
  });

  it("rejects createdBefore/lastUpdatedBefore less than 2 minutes before now and invalid maxResultsPerPage", async () => {
    const now = Date.parse("2026-11-27T10:00:00.000Z");
    const client = createSpApiClient({
      config: loadSpApiConfig({ SPAPI_MODE: "mock" }),
      nowFn: () => now,
    });

    await expect(
      client.searchOrders({
        createdAfter: "2026-11-01T00:00:00.000Z",
        createdBefore: "2026-11-27T09:59:00.000Z",
      }),
    ).rejects.toBeInstanceOf(SpApiValidationError);

    await expect(
      client.searchOrders({
        createdAfter: "2026-11-01T00:00:00.000Z",
        maxResultsPerPage: 101,
      }),
    ).rejects.toBeInstanceOf(SpApiValidationError);
  });

  it("searchAllOrders follows every page over HTTP and repeats includedData and maxResultsPerPage on each page", async () => {
    const { client, searchUrls } = createFixtureOrdersApi(5);

    const orders = [];
    for await (const order of client.searchAllOrders(
      {
        marketplaceIds: ["A21TJRUUN4KGV"],
        createdAfter: "2026-11-01T00:00:00.000Z",
        includedData: ["FULFILLMENT", "PACKAGES"],
        maxResultsPerPage: 5,
      },
      { maxPages: 10 },
    )) {
      orders.push(order);
    }

    expect(orders.map((o) => o.orderId)).toEqual(ORDER_FIXTURES.map((o) => o.orderId));
    expect(searchUrls).toHaveLength(3);
    const [page1, page2, page3] = searchUrls;
    expect(page1?.searchParams.get("maxResultsPerPage")).toBe("5");
    expect(page1?.searchParams.get("includedData")).toBe("FULFILLMENT,PACKAGES");
    for (const next of [page2, page3]) {
      expect(next?.searchParams.get("paginationToken")).toBeTruthy();
      expect(next?.searchParams.get("createdAfter")).toBe("2026-11-01T00:00:00.000Z");
      expect(next?.searchParams.get("maxResultsPerPage")).toBe("5");
      // Without includedData, later pages come back without those datasets.
      expect(next?.searchParams.get("includedData")).toBe("FULFILLMENT,PACKAGES");
    }

    // getOrder over HTTP: found, 404 when missing, and a blank id never reaches the network.
    expect((await client.getOrder("408-1000001-1111111")).orderId).toBe("408-1000001-1111111");
    await expect(client.getOrder("408-0000000-0000000")).rejects.toMatchObject({
      name: "SpApiError",
      status: 404,
    });
    await expect(client.getOrder("   ")).rejects.toBeInstanceOf(SpApiValidationError);

    const requestIdClient = createSpApiClient({
      config: createLiveConfig(),
      fetchFn: vi
        .fn<typeof fetch>()
        .mockImplementationOnce(async () =>
          jsonResponse({ access_token: "Atza|t", expires_in: 3600 }),
        )
        .mockImplementationOnce(
          async () =>
            new Response(JSON.stringify({ orders: ORDER_FIXTURES.slice(0, 1) }), {
              status: 200,
              headers: {
                "content-type": "application/json",
                "x-amzn-RequestId": "req-orders-page-1",
              },
            }),
        ),
      logger: createSpApiLogger({ level: "silent" }),
      rateLimiter: { acquire: async () => undefined },
    });
    const pageWithReqId = await requestIdClient.searchOrders({
      createdAfter: "2026-11-01T00:00:00.000Z",
    });
    expect(pageWithReqId.requestId).toBe("req-orders-page-1");
  });

  it("mock mode never calls Amazon and returns no orders (no built-in sample data)", async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const client = createSpApiClient({
      config: loadSpApiConfig({ SPAPI_MODE: "mock" }),
      fetchFn,
      logger: createSpApiLogger({ level: "silent" }),
    });

    expect(await client.searchOrders({ createdAfter: "2000-01-01T00:00:00.000Z" })).toEqual({
      orders: [],
      invalidOrders: [],
    });
    const all = [];
    for await (const order of client.searchAllOrders({
      lastUpdatedAfter: "2000-01-01T00:00:00.000Z",
    })) {
      all.push(order);
    }
    expect(all).toEqual([]);
    await expect(client.getOrder("408-1000001-1111111")).rejects.toMatchObject({
      name: "SpApiError",
      status: 404,
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("TokenBucketRateLimiter", () => {
  it("delays calls beyond the burst", async () => {
    let now = 0;
    const sleeps: number[] = [];

    const limiter = new TokenBucketRateLimiter({
      nowFn: () => now,
      sleepFn: async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
    });

    for (let i = 0; i < 20; i += 1) {
      await limiter.acquire("searchOrders");
    }
    expect(sleeps).toEqual([]);

    await limiter.acquire("searchOrders");
    expect(sleeps).toHaveLength(1);
    expect(sleeps[0]).toBe(Math.ceil((1 / 0.0056) * 1000));

    const defaultSleeps: number[] = [];
    let defaultNow = 0;
    const defaultLimiter = new TokenBucketRateLimiter({
      nowFn: () => defaultNow,
      sleepFn: async (ms) => {
        defaultSleeps.push(ms);
        defaultNow += ms;
      },
    });

    // Operations without a verified limit use the default rule (1 rps, burst 5).
    for (let i = 0; i < 5; i += 1) {
      await defaultLimiter.acquire("operationWithoutVerifiedLimit");
    }
    expect(defaultSleeps).toEqual([]);

    await defaultLimiter.acquire("operationWithoutVerifiedLimit");
    expect(defaultSleeps).toEqual([1000]);

    // getOrder uses its documented limit: burst 30, then one request per 2 seconds.
    const getOrderSleeps: number[] = [];
    let getOrderNow = 0;
    const getOrderLimiter = new TokenBucketRateLimiter({
      nowFn: () => getOrderNow,
      sleepFn: async (ms) => {
        getOrderSleeps.push(ms);
        getOrderNow += ms;
      },
    });
    for (let i = 0; i < 30; i += 1) {
      await getOrderLimiter.acquire("getOrder");
    }
    expect(getOrderSleeps).toEqual([]);
    await getOrderLimiter.acquire("getOrder");
    expect(getOrderSleeps).toEqual([2000]);
  });
});

describe("searchAllOrderPages", () => {
  it("yields one response per page and stops at maxPages while a nextToken remains", async () => {
    const { client } = createFixtureOrdersApi(5);

    const pageSizes: number[] = [];
    for await (const page of client.searchAllOrderPages(
      { createdAfter: "2026-11-01T00:00:00.000Z", maxResultsPerPage: 5 },
      { maxPages: 2 },
    )) {
      pageSizes.push(page.orders.length);
      expect(page.pagination?.nextToken).toBeTruthy();
    }
    expect(pageSizes).toEqual([5, 5]);

    const allPages = [];
    for await (const page of client.searchAllOrderPages({
      createdAfter: "2026-11-01T00:00:00.000Z",
      maxResultsPerPage: 5,
    })) {
      allPages.push(page);
    }
    expect(allPages.map((page) => page.orders.length)).toEqual([5, 5, 2]);
    expect(allPages.at(-1)?.pagination).toBeUndefined();

    await expect(
      client
        .searchAllOrderPages({ createdAfter: "2026-11-01T00:00:00.000Z" }, { maxPages: 0 })
        .next(),
    ).rejects.toBeInstanceOf(SpApiValidationError);
  });
});

describe("ORDER_FIXTURES (synthetic test data)", () => {
  const BREAKDOWN_TYPES = ["ITEM", "SHIPPING", "TAX", "DISCOUNT", "COD_FEE"];
  const AMOUNT_STRING = /^-?\d+\.\d{2}$/;

  it("is valid against the order schema and never contains buyer/recipient or top-level sellerOrderId", () => {
    const parsed = searchOrdersResponseSchema.safeParse({ orders: ORDER_FIXTURES });
    expect(parsed.success).toBe(true);

    const serialized = JSON.stringify(ORDER_FIXTURES);
    expect(serialized).not.toMatch(/"(buyer|recipient)"/i);
    for (const order of ORDER_FIXTURES) {
      expect(order).not.toHaveProperty("sellerOrderId");
    }
  });

  it("has at least 6 orders with order- and item-level ITEM/SHIPPING/TAX/DISCOUNT/COD_FEE string amounts", () => {
    const withBreakdowns = ORDER_FIXTURES.filter((order) => {
      const orderTypes = (order.proceeds?.breakdowns ?? []).map((b) => b.type);
      const itemTypesOk = order.orderItems.every((item) => {
        const itemTypes = (item.proceeds?.breakdowns ?? []).map((b) => b.type);
        return BREAKDOWN_TYPES.every((type) => itemTypes.includes(type));
      });
      return BREAKDOWN_TYPES.every((type) => orderTypes.includes(type)) && itemTypesOk;
    });
    expect(withBreakdowns.length).toBeGreaterThanOrEqual(6);

    const allBreakdowns = ORDER_FIXTURES.flatMap((order) => [
      ...(order.proceeds?.breakdowns ?? []),
      ...order.orderItems.flatMap((item) => item.proceeds?.breakdowns ?? []),
    ]);
    for (const breakdown of allBreakdowns) {
      expect(typeof breakdown.monetaryAmount?.amount).toBe("string");
      expect(breakdown.monetaryAmount?.amount).toMatch(AMOUNT_STRING);
      expect(breakdown.monetaryAmount?.currencyCode).toBe("INR");
    }
  });

  it("gives every SHIPPED order at least one package", () => {
    const shipped = ORDER_FIXTURES.filter(
      (order) => order.fulfillment?.fulfillmentStatus === "SHIPPED",
    );
    expect(shipped.length).toBeGreaterThan(0);
    for (const order of shipped) {
      expect(order.packages?.length ?? 0).toBeGreaterThan(0);
    }
  });
});

describe("createSpApiLogger name option", () => {
  it("uses the given logger name and keeps redaction", () => {
    const { stream, getLines } = createMemoryLogStream();
    const logger = createSpApiLogger({ name: "worker", level: "info", destination: stream });
    logger.info({ access_token: "SECRET_TOKEN_VALUE" }, "hello");

    const lines = getLines();
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({
      name: "worker",
      access_token: "[Redacted]",
    });
    expect(lines.join("\n")).not.toContain("SECRET_TOKEN_VALUE");
  });
});

describe("Retries: 429 backoff with jitter and limited 5xx retries", () => {
  it("backs off exponentially with jitter on 429 when there is no Retry-After header", async () => {
    const sleeps: number[] = [];
    const jitter = [0, 1, 0.5];
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({}, { status: 429 }))
      .mockResolvedValueOnce(jsonResponse({}, { status: 429 }))
      .mockResolvedValueOnce(jsonResponse({}, { status: 429 }))
      .mockResolvedValueOnce(jsonResponse({ orders: [] }));

    const client = new SpApiHttpClient({
      baseUrl: "https://sellingpartnerapi-eu.amazon.com",
      userAgent: "SellerDashboard/0.1 (Language=TypeScript; Platform=Node)",
      tokenProvider: { getAccessToken: async () => "Atza|token" },
      fetchFn: fetchMock,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
      randomFn: () => jitter.shift() ?? 0,
      logger: createSpApiLogger({ level: "silent" }),
    });

    expect(await client.request("/orders/2026-01-01/orders")).toEqual({ orders: [] });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    // base 250ms doubling per attempt, multiplied by a jitter factor in [0.5, 1].
    expect(sleeps).toEqual([125, 500, 750]);
  });

  it("retries 5xx a limited number of times, then fails with the x-amzn-RequestId logged", async () => {
    const { stream, getLines } = createMemoryLogStream();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(async () =>
        jsonResponse(
          { errors: [{ code: "InternalFailure", message: "We encountered an internal error." }] },
          { status: 503, headers: { "x-amzn-RequestId": "req-503" } },
        ),
      );

    const client = new SpApiHttpClient({
      baseUrl: "https://sellingpartnerapi-eu.amazon.com",
      userAgent: "SellerDashboard/0.1 (Language=TypeScript; Platform=Node)",
      tokenProvider: { getAccessToken: async () => "Atza|token" },
      fetchFn: fetchMock,
      sleepFn: async () => undefined,
      randomFn: () => 0.5,
      maxAttempts: 3,
      logger: createSpApiLogger({ level: "info", destination: stream }),
    });

    await expect(client.request("/orders/2026-01-01/orders")).rejects.toMatchObject({
      name: "SpApiError",
      status: 503,
      requestId: "req-503",
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const entries = getLines().map((line) => JSON.parse(line) as Record<string, unknown>);
    const failures = entries.filter((entry) => entry.status === 503);
    expect(failures).toHaveLength(3);
    expect(failures.every((entry) => entry.requestId === "req-503")).toBe(true);
    expect(entries.at(-1)?.msg).toBe("SP-API request failed");
  });
});

describe("includedData and fulfilledBy follow the v2026-01-01 model", () => {
  it("lists exactly the 11 includedData values from the OpenAPI model", () => {
    expect([...ORDERS_INCLUDED_DATA_VALUES].sort()).toEqual(
      [
        "BUYER",
        "CANCELLATION",
        "EXPENSE",
        "FULFILLMENT",
        "FULFILLMENT_ORDERS",
        "PACKAGES",
        "PAYMENT",
        "PROCEEDS",
        "PROMOTION",
        "RECIPIENT",
        "TAX",
      ].sort(),
    );
  });

  it("rejects BUYER, RECIPIENT and unknown values before any HTTP request", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const client = createSpApiClient({
      config: createLiveConfig(),
      fetchFn: fetchMock,
      logger: createSpApiLogger({ level: "silent" }),
    });
    const search = (includedData: string[]) =>
      client.searchOrders({
        marketplaceIds: ["A21TJRUUN4KGV"],
        lastUpdatedAfter: "2026-11-01T00:00:00.000Z",
        includedData: includedData as OrdersIncludedData[],
      });

    await expect(search(["BUYER"])).rejects.toThrow(/buyer personal data/);
    await expect(search(["PACKAGES", "RECIPIENT"])).rejects.toThrow(/buyer personal data/);
    await expect(search(["BUYER_INFO"])).rejects.toThrow(/Unknown includedData value/);
    await expect(
      client.getOrder("408-1000001-1111111", { includedData: ["RECIPIENT"] }),
    ).rejects.toBeInstanceOf(SpApiValidationError);
    await expect(
      client.searchOrders({
        lastUpdatedAfter: "2026-11-01T00:00:00.000Z",
        fulfilledBy: ["MFN"] as unknown as ["MERCHANT"],
      }),
    ).rejects.toThrow(/Unknown fulfilledBy value: MFN/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("registers the documented getOrder rate limit (0.5 rps, burst 30)", () => {
    expect(OPERATION_RATE_LIMITS.searchOrders).toEqual({ ratePerSecond: 0.0056, burst: 20 });
    expect(OPERATION_RATE_LIMITS.getOrder).toEqual({ ratePerSecond: 0.5, burst: 30 });
  });

  it("fixtures use only v2026-01-01 fulfilledBy and programs values", () => {
    const orderPrograms = new Set([
      "AMAZON_BAZAAR",
      "AMAZON_BUSINESS",
      "AMAZON_EASY_SHIP",
      "AMAZON_HAUL",
      "DELIVERY_BY_AMAZON",
      "FBM_SHIP_PLUS",
      "INVOICE_BY_AMAZON",
      "IN_STORE_PICK_UP",
      "PREMIUM",
      "PREORDER",
      "PRIME",
    ]);
    const itemPrograms = new Set(["TRANSPARENCY", "SUBSCRIBE_AND_SAVE"]);
    for (const order of ORDER_FIXTURES) {
      expect(["MERCHANT", "AMAZON"]).toContain(order.fulfillment?.fulfilledBy);
      for (const program of order.programs ?? []) expect(orderPrograms).toContain(program);
      for (const item of order.orderItems) {
        for (const program of item.programs ?? []) expect(itemPrograms).toContain(program);
      }
    }
  });
});

describe("syncOrders over HTTP (mocked fetch, no real Amazon calls)", () => {
  it("refreshes the LWA token once, follows paginationToken to the end and yields every order", async () => {
    const searchUrls: URL[] = [];
    let tokenCalls = 0;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.href === "https://api.amazon.com/auth/o2/token") {
        tokenCalls += 1;
        return jsonResponse({ access_token: "Atza|sync-token", expires_in: 3600 });
      }
      expect(new Headers(init?.headers).get("x-amz-access-token")).toBe("Atza|sync-token");
      searchUrls.push(url);
      const page = url.searchParams.get("paginationToken");
      if (page === null) {
        return jsonResponse({
          orders: ORDER_FIXTURES.slice(0, 2),
          pagination: { nextToken: "page-2" },
        });
      }
      if (page === "page-2") {
        return jsonResponse({
          orders: ORDER_FIXTURES.slice(2, 3),
          pagination: { nextToken: "page-3" },
        });
      }
      return jsonResponse({ orders: ORDER_FIXTURES.slice(3, 4) });
    });

    const client = createSpApiClient({
      config: createLiveConfig(),
      fetchFn: fetchMock,
      logger: createSpApiLogger({ level: "silent" }),
      rateLimiter: { acquire: async () => undefined },
    });

    const orderIds: string[] = [];
    for await (const order of syncOrders(client, {
      since: "2026-11-01T00:00:00.000Z",
      until: "2026-11-20T00:00:00.000Z",
      marketplaceIds: ["A21TJRUUN4KGV"],
      includedData: ["FULFILLMENT", "PACKAGES"],
      maxResultsPerPage: 2,
    })) {
      orderIds.push(order.orderId);
    }

    expect(orderIds).toEqual(ORDER_FIXTURES.slice(0, 4).map((order) => order.orderId));
    expect(tokenCalls).toBe(1);
    expect(searchUrls).toHaveLength(3);

    const [first, second, third] = searchUrls;
    expect(first?.pathname).toBe("/orders/2026-01-01/orders");
    expect(first?.searchParams.get("lastUpdatedAfter")).toBe("2026-11-01T00:00:00.000Z");
    expect(first?.searchParams.get("lastUpdatedBefore")).toBe("2026-11-20T00:00:00.000Z");
    expect(first?.searchParams.has("createdAfter")).toBe(false);
    expect(first?.searchParams.get("includedData")).toBe("FULFILLMENT,PACKAGES");
    expect(first?.searchParams.get("maxResultsPerPage")).toBe("2");
    for (const next of [second, third]) {
      expect(next?.searchParams.get("lastUpdatedAfter")).toBe("2026-11-01T00:00:00.000Z");
      expect(next?.searchParams.get("marketplaceIds")).toBe("A21TJRUUN4KGV");
      expect(next?.searchParams.get("maxResultsPerPage")).toBe("2");
      expect(next?.searchParams.get("includedData")).toBe("FULFILLMENT,PACKAGES");
    }
    expect(third?.searchParams.get("paginationToken")).toBe("page-3");
  });

  it("requests basic info only when includedData is omitted, and needs a marketplace", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(async (input) =>
        String(input).startsWith("https://api.amazon.com/")
          ? jsonResponse({ access_token: "Atza|t", expires_in: 3600 })
          : jsonResponse({ orders: [] }),
      );
    const client = createSpApiClient({
      config: createLiveConfig(),
      fetchFn: fetchMock,
      logger: createSpApiLogger({ level: "silent" }),
      rateLimiter: { acquire: async () => undefined },
    });

    for await (const order of syncOrders(client, {
      since: "2026-11-01T00:00:00.000Z",
      marketplaceIds: ["A21TJRUUN4KGV"],
    })) {
      expect.fail(`unexpected order ${order.orderId}`);
    }
    const searchUrl = new URL(String(fetchMock.mock.calls.at(-1)?.[0]));
    expect(searchUrl.searchParams.has("includedData")).toBe(false);

    await expect(
      syncOrders(client, { since: "2026-11-01T00:00:00.000Z", marketplaceIds: [] }).next(),
    ).rejects.toThrow(/marketplaceIds/);
  });
});

describe("Reports API v2021-06-30 (mocked fetch, synthetic report rows)", () => {
  const DOCUMENT_URL = "https://reports-bucket.example/document-1?signature=abc";
  // Synthetic FBA returns rows using the documented column keys; not real orders.
  const FBA_TSV = [
    "return-date\torder-id\tsku\tasin\tquantity\treason\tstatus\tlicense-plate-number",
    "2026-11-20T10:00:00+00:00\t408-0000001-0000001\tSKU-A\tB0TEST0001\t1\tDEFECTIVE\tReimbursed\tLPN-1",
    "",
  ].join("\r\n");

  function reportsApi(
    statuses: string[],
    documentBody: Uint8Array,
    headers: Record<string, string> = {},
    throttleFirstCreate = false,
  ) {
    let throttled = !throttleFirstCreate;
    const calls: { url: URL; init: RequestInit | undefined }[] = [];
    const queue = [...statuses];
    const fetchFn = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      calls.push({ url, init });
      if (url.href === "https://api.amazon.com/auth/o2/token") {
        return jsonResponse({ access_token: "Atza|reports", expires_in: 3600 });
      }
      if (url.pathname === "/reports/2021-06-30/reports" && init?.method === "POST") {
        if (!throttled) {
          throttled = true;
          return jsonResponse({}, { status: 429, headers: { "Retry-After": "3" } });
        }
        return jsonResponse({ reportId: "R1" }, { status: 202 });
      }
      if (url.pathname === "/reports/2021-06-30/reports/R1") {
        const processingStatus = queue.shift() ?? "DONE";
        return jsonResponse({
          reportId: "R1",
          reportType: RETURNS_REPORT_TYPES.FBA,
          processingStatus,
          ...(processingStatus === "DONE" ? { reportDocumentId: "D1" } : {}),
        });
      }
      if (url.pathname === "/reports/2021-06-30/documents/D1") {
        return jsonResponse({
          reportDocumentId: "D1",
          url: DOCUMENT_URL,
          compressionAlgorithm: "GZIP",
        });
      }
      if (url.href === DOCUMENT_URL) {
        return new Response(documentBody, { status: 200, headers });
      }
      throw new Error(`unexpected request ${url.href}`);
    });
    const sleeps: number[] = [];
    const client = createSpApiClient({
      config: createLiveConfig(),
      fetchFn,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
      logger: createSpApiLogger({ level: "silent" }),
      rateLimiter: { acquire: async () => undefined },
    });
    return { client, calls, sleeps };
  }

  const request = {
    reportType: RETURNS_REPORT_TYPES.FBA,
    marketplaceIds: ["A21TJRUUN4KGV"],
    dataStartTime: "2026-10-01T00:00:00.000Z",
    dataEndTime: "2026-11-25T00:00:00.000Z",
  };

  it("creates, polls until DONE, downloads the gzipped document without a token and parses rows", async () => {
    const { client, calls, sleeps } = reportsApi(
      ["IN_QUEUE", "IN_PROGRESS", "DONE"],
      gzipSync(Buffer.from(FBA_TSV, "utf8")),
      { "content-type": "text/plain; charset=UTF-8" },
    );

    const rows = await client.fetchReportRows(request, { pollIntervalMs: 15_000 });

    expect(rows).toEqual([
      {
        "return-date": "2026-11-20T10:00:00+00:00",
        "order-id": "408-0000001-0000001",
        sku: "SKU-A",
        asin: "B0TEST0001",
        quantity: "1",
        reason: "DEFECTIVE",
        status: "Reimbursed",
        "license-plate-number": "LPN-1",
      },
    ]);
    expect(sleeps).toEqual([15_000, 15_000]);

    const create = calls.find((c) => c.url.pathname === "/reports/2021-06-30/reports");
    expect(JSON.parse(String(create?.init?.body))).toEqual(request);
    expect(new Headers(create?.init?.headers).get("content-type")).toBe("application/json");
    expect(new Headers(create?.init?.headers).get("x-amz-access-token")).toBe("Atza|reports");

    const download = calls.find((c) => c.url.href === DOCUMENT_URL);
    expect(new Headers(download?.init?.headers).get("x-amz-access-token")).toBeNull();
  });

  it("decodes the document with the charset from Content-Type", async () => {
    const latin1 = Buffer.from("order-id\treason\n408-1\tCaf\u00e9\n", "latin1");
    const { client } = reportsApi(["DONE"], gzipSync(latin1), {
      "content-type": "text/plain; charset=ISO-8859-1",
    });
    expect(await client.fetchReportRows(request)).toEqual([
      { "order-id": "408-1", reason: "Caf\u00e9" },
    ]);
  });

  it("fails on FATAL or CANCELLED, and when polling runs out, without downloading", async () => {
    for (const status of ["FATAL", "CANCELLED"]) {
      const { client, calls } = reportsApi([status], new Uint8Array());
      await expect(client.fetchReportRows(request)).rejects.toMatchObject({
        name: "SpApiReportError",
        reportId: "R1",
        processingStatus: status,
      });
      expect(calls.some((c) => c.url.href === DOCUMENT_URL)).toBe(false);
    }

    const { client } = reportsApi(["IN_QUEUE", "IN_QUEUE", "IN_QUEUE"], new Uint8Array());
    await expect(client.fetchReportRows(request, { maxPolls: 2 })).rejects.toBeInstanceOf(
      SpApiReportError,
    );
  });

  it("retries createReport on HTTP 429 using Retry-After", async () => {
    const { client, calls, sleeps } = reportsApi(
      ["DONE"],
      gzipSync(Buffer.from(FBA_TSV)),
      {},
      true,
    );
    expect(await client.fetchReportRows(request)).toHaveLength(1);
    expect(sleeps).toContain(3000);
    expect(calls.filter((c) => c.url.pathname === "/reports/2021-06-30/reports")).toHaveLength(2);
  });

  it("downloadReport returns DONE with the bytes as downloaded, after reporting the reportId", async () => {
    const gz = gzipSync(Buffer.from(FBA_TSV, "utf8"));
    const { client, sleeps } = reportsApi(["IN_QUEUE", "IN_PROGRESS", "DONE"], gz, {
      "content-type": "text/plain; charset=UTF-8",
    });
    const created: string[] = [];
    const result = await client.downloadReport(request, {
      onCreated: (reportId) => {
        created.push(reportId);
      },
    });
    expect(created).toEqual(["R1"]);
    expect(result).toMatchObject({
      outcome: "DONE",
      reportId: "R1",
      documentId: "D1",
      compression: "GZIP",
      charset: "utf-8",
    });
    if (result.outcome !== "DONE") throw new Error("expected DONE");
    expect(Buffer.from(result.bytes).equals(gz)).toBe(true);
    expect(result.text).toBe(FBA_TSV);
    // Default backoff: about 5 s, then about 10 s (jitter keeps each between half and full).
    expect(sleeps).toHaveLength(2);
    expect(sleeps[0]).toBeGreaterThanOrEqual(2500);
    expect(sleeps[0]).toBeLessThanOrEqual(5000);
    expect(sleeps[1]).toBeGreaterThanOrEqual(5000);
    expect(sleeps[1]).toBeLessThanOrEqual(10000);
  });

  it("downloadReport returns CANCELLED, FATAL, unknown statuses and timeouts without throwing", async () => {
    for (const status of ["CANCELLED", "FATAL", "SOMETHING_NEW"]) {
      const { client, calls } = reportsApi([status], new Uint8Array());
      expect(await client.downloadReport(request)).toEqual({
        outcome: "TERMINAL",
        reportId: "R1",
        status,
      });
      expect(calls.some((c) => c.url.href === DOCUMENT_URL)).toBe(false);
    }
    const { client } = reportsApi(["IN_QUEUE", "IN_PROGRESS", "IN_QUEUE"], new Uint8Array());
    expect(await client.downloadReport(request, { maxPolls: 2, pollDelayMs: () => 1 })).toEqual({
      outcome: "TIMED_OUT",
      reportId: "R1",
      status: "IN_PROGRESS",
    });
  });

  it("decodeReportBytes tries strict UTF-8, then windows-1252, unless a charset is given", () => {
    const utf8 = Buffer.from("order-id\tamount\n408-1\t\u20b9 499 caf\u00e9\n", "utf8");
    expect(decodeReportBytes(utf8, undefined, null)).toEqual({
      text: "order-id\tamount\n408-1\t\u20b9 499 caf\u00e9\n",
      charset: "utf-8",
    });
    // 0xE9 alone is invalid UTF-8; windows-1252 reads it as "é" (and 0x80 as "€").
    const cp1252 = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x80]);
    expect(decodeReportBytes(cp1252, undefined, null)).toEqual({
      text: "caf\u00e9 \u20ac",
      charset: "windows-1252",
    });
    expect(decodeReportBytes(gzipSync(cp1252), "GZIP", null).text).toBe("caf\u00e9 \u20ac");
    // A configured charset wins over both the Content-Type and detection.
    const latin1 = Buffer.from("caf\u00e9", "latin1");
    expect(decodeReportBytes(latin1, undefined, "text/plain; charset=UTF-8", "ISO-8859-1")).toEqual(
      { text: "caf\u00e9", charset: "iso-8859-1" },
    );
  });

  it("mock mode returns no rows and makes no request", async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const client = createSpApiClient({
      config: loadSpApiConfig({ SPAPI_MODE: "mock" }),
      fetchFn,
      logger: createSpApiLogger({ level: "silent" }),
    });
    expect(await client.fetchReportRows(request)).toEqual([]);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("registers the documented Reports API rate limits", () => {
    expect(OPERATION_RATE_LIMITS.createReport).toEqual({ ratePerSecond: 0.0167, burst: 15 });
    expect(OPERATION_RATE_LIMITS.getReport).toEqual({ ratePerSecond: 2, burst: 15 });
    expect(OPERATION_RATE_LIMITS.getReportDocument).toEqual({ ratePerSecond: 0.0167, burst: 15 });
  });

  it("parseTabDelimitedReport handles a BOM, CRLF, blank lines and short rows", () => {
    expect(parseTabDelimitedReport("\uFEFFa\tb\r\n1\t2\r\n\r\n3\r\n")).toEqual([
      { a: "1", b: "2" },
      { a: "3", b: "" },
    ]);
    expect(parseTabDelimitedReport("")).toEqual([]);
  });
});

describe("Finances API v2024-06-19 listTransactions (mocked fetch, synthetic transactions)", () => {
  const ORDER_ID = "408-1000002-2222222";
  const [sale, refund] = FINANCE_TRANSACTION_FIXTURES[ORDER_ID] ?? [];

  it("filters by ORDER_ID, sends the India marketplace and follows nextToken with the same arguments", async () => {
    const calls: URL[] = [];
    const fetchFn = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.href === "https://api.amazon.com/auth/o2/token") {
        return jsonResponse({ access_token: "Atza|finances", expires_in: 3600 });
      }
      calls.push(url);
      return url.searchParams.get("nextToken")
        ? jsonResponse({ payload: { transactions: [refund] } })
        : jsonResponse({ payload: { transactions: [sale], nextToken: "page-2" } });
    });
    const client = createSpApiClient({ config: createLiveConfig(), fetchFn });

    const transactions = await client.listOrderTransactions(ORDER_ID);

    expect(transactions.map((t) => t.transactionId)).toEqual([
      "TX-TEST-0002-SALE",
      "TX-TEST-0002-RFND",
    ]);
    expect(calls).toHaveLength(2);
    for (const url of calls) {
      expect(url.host).toBe("sellingpartnerapi-eu.amazon.com");
      expect(url.pathname).toBe("/finances/2024-06-19/transactions");
      expect(url.searchParams.get("relatedIdentifierName")).toBe("ORDER_ID");
      expect(url.searchParams.get("relatedIdentifierValue")).toBe(ORDER_ID);
      expect(url.searchParams.get("marketplaceId")).toBe("A21TJRUUN4KGV");
      expect(url.searchParams.has("postedAfter")).toBe(false);
    }
    expect(calls[1]?.searchParams.get("nextToken")).toBe("page-2");
    // Undocumented fields are kept (passthrough), and the nested tree is intact.
    expect(JSON.stringify(transactions[0])).toContain("OurPricePrincipal");
    expect(OPERATION_RATE_LIMITS.listTransactions).toEqual({ ratePerSecond: 0.5, burst: 10 });
  });

  it("accepts explicit null values that real Amazon responses send for description and nested breakdowns", async () => {
    const withNulls = structuredClone(sale) as Record<string, unknown>;
    const items = withNulls.items as Record<string, unknown>[];
    if (items[0]) {
      items[0].description = null;
    }
    const breakdowns = withNulls.breakdowns as Record<string, unknown>[];
    if (breakdowns[0]) {
      breakdowns[0].breakdowns = null;
    }
    const fetchFn = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.href === "https://api.amazon.com/auth/o2/token") {
        return jsonResponse({ access_token: "Atza|finances", expires_in: 3600 });
      }
      return jsonResponse({ payload: { transactions: [withNulls], nextToken: null } });
    });
    const client = createSpApiClient({ config: createLiveConfig(), fetchFn });

    const transactions = await client.listOrderTransactions(ORDER_ID);
    expect(transactions).toHaveLength(1);
    expect(transactions[0]?.items?.[0]?.description).toBeNull();
  });

  // Documented listTransactions query parameters (Amazon model finances_2024-06-19.json).
  const DOCUMENTED_PARAMS = new Set([
    "postedAfter",
    "postedBefore",
    "marketplaceId",
    "transactionStatus",
    "relatedIdentifierName",
    "relatedIdentifierValue",
    "nextToken",
  ]);
  function financesFetch(handler: (url: URL) => Response) {
    const calls: URL[] = [];
    const fetchFn = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.href === "https://api.amazon.com/auth/o2/token") {
        return jsonResponse({ access_token: "Atza|finances", expires_in: 3600 });
      }
      calls.push(url);
      return handler(url);
    });
    return { calls, fetchFn };
  }

  it("sends only documented query parameters and never a transactionStatus filter (CT-02, CT-05)", async () => {
    const { calls, fetchFn } = financesFetch((url) =>
      url.searchParams.get("nextToken")
        ? jsonResponse({ payload: { transactions: [refund] } })
        : jsonResponse({ payload: { transactions: [sale], nextToken: "page-2" } }),
    );
    const client = createSpApiClient({ config: createLiveConfig(), fetchFn });
    await client.listOrderTransactions(ORDER_ID);
    expect(calls).toHaveLength(2);
    for (const url of calls) {
      for (const name of url.searchParams.keys()) expect(DOCUMENTED_PARAMS.has(name)).toBe(true);
      // The client filters by order only; it sends no transactionStatus value at all.
      expect(url.searchParams.has("transactionStatus")).toBe(false);
    }
  });

  it("rejects a payload whose documented amount has the wrong type (CT-06)", async () => {
    const wrongType = structuredClone(sale) as Record<string, unknown>;
    wrongType.totalAmount = { currencyCode: "INR", currencyAmount: "737.98" };
    const { fetchFn } = financesFetch(() =>
      jsonResponse({ payload: { transactions: [wrongType] } }),
    );
    const client = createSpApiClient({ config: createLiveConfig(), fetchFn });
    await expect(client.listOrderTransactions(ORDER_ID)).rejects.toThrow(/currencyAmount|number/);
  });

  it("does not retry 403 or 404 (CT-07)", async () => {
    for (const status of [403, 404]) {
      const { calls, fetchFn } = financesFetch(() =>
        jsonResponse(
          { errors: [{ code: "Synthetic", message: "synthetic" }] },
          { status, headers: { "x-amzn-RequestId": `req-${status}` } },
        ),
      );
      const client = createSpApiClient({ config: createLiveConfig(), fetchFn });
      await expect(client.listOrderTransactions(ORDER_ID)).rejects.toBeInstanceOf(SpApiError);
      expect(calls).toHaveLength(1);
    }
  });

  it("blocks any real network call from tests through the global fetch (CT-15)", () => {
    // ".invalid" never resolves (RFC 2606), so this reaches no host even if the guard is broken.
    expect(() =>
      fetch("https://sellingpartnerapi.invalid/finances/2024-06-19/transactions"),
    ).toThrow(/Blocked network call to sellingpartnerapi.invalid/);
  });

  it("returns no transactions in mock mode without any request, and rejects an empty order ID", async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const client = createSpApiClient({ config: createLiveConfig({ mode: "mock" }), fetchFn });
    expect(await client.listOrderTransactions(ORDER_ID)).toEqual([]);
    expect(fetchFn).not.toHaveBeenCalled();
    await expect(client.listOrderTransactions(" ")).rejects.toBeInstanceOf(SpApiValidationError);
  });
});

describe("Finances API v2024-06-19 listSummary (mocked fetch, synthetic summary)", () => {
  function summaryFetch(handler: (url: URL) => Response) {
    const calls: URL[] = [];
    const fetchFn = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.href === "https://api.amazon.com/auth/o2/token") {
        return jsonResponse({ access_token: "Atza|summary", expires_in: 3600 });
      }
      calls.push(url);
      return handler(url);
    });
    return { calls, fetchFn };
  }

  it("sends the date range for the India marketplace and follows nextToken with the same arguments", async () => {
    const [cod, prepaid] = FINANCE_SUMMARY_FIXTURE.payload.summaries;
    const { calls, fetchFn } = summaryFetch((url) =>
      url.searchParams.get("nextToken")
        ? jsonResponse({ payload: { summaries: [prepaid], nextToken: null } })
        : jsonResponse({ payload: { summaries: [cod], nextToken: "page-2" } }),
    );
    const client = createSpApiClient({ config: createLiveConfig(), fetchFn });

    const summaries = await client.listFinancialSummaries({
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
    });

    expect(summaries.map((s) => s.partnerMetadata.accountType)).toEqual([
      "COD_FEES",
      "ELECTRONIC_TRANSACTIONS",
    ]);
    expect(calls).toHaveLength(2);
    for (const url of calls) {
      expect(url.pathname).toBe("/finances/2024-06-19/summary");
      expect(url.searchParams.get("marketplaceIds")).toBe("A21TJRUUN4KGV");
      expect(url.searchParams.get("periodStart")).toBe("2026-11-01");
      expect(url.searchParams.get("periodEnd")).toBe("2026-11-30");
    }
    expect(calls[1]?.searchParams.get("nextToken")).toBe("page-2");
    expect(OPERATION_RATE_LIMITS.listSummary).toEqual({ ratePerSecond: 0.5, burst: 10 });
  });

  it("rejects a response without payload and does not retry a 403", async () => {
    const missing = summaryFetch(() => jsonResponse({ summaries: [] }));
    const client = createSpApiClient({ config: createLiveConfig(), fetchFn: missing.fetchFn });
    await expect(
      client.listFinancialSummaries({ periodStart: "2026-11-01", periodEnd: "2026-11-30" }),
    ).rejects.toThrow();

    const denied = summaryFetch(() =>
      jsonResponse({ errors: [{ code: "Unauthorized", message: "synthetic" }] }, { status: 403 }),
    );
    const deniedClient = createSpApiClient({ config: createLiveConfig(), fetchFn: denied.fetchFn });
    const error = await deniedClient
      .listFinancialSummaries({ periodStart: "2026-11-01", periodEnd: "2026-11-30" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SpApiError);
    expect(String((error as Error).message)).not.toContain("Atza|summary");
    expect(denied.calls).toHaveLength(1);
  });

  it("returns nothing in mock mode without a request, and rejects malformed dates", async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const client = createSpApiClient({ config: createLiveConfig({ mode: "mock" }), fetchFn });
    expect(
      await client.listFinancialSummaries({ periodStart: "2026-11-01", periodEnd: "2026-11-30" }),
    ).toEqual([]);
    expect(fetchFn).not.toHaveBeenCalled();
    await expect(
      client.listFinancialSummaries({ periodStart: "2026-11", periodEnd: "2026-11-30" }),
    ).rejects.toBeInstanceOf(SpApiValidationError);
  });
});

describe("Finances API v2024-06-19 listBalances (mocked fetch, synthetic balances)", () => {
  function balancesFetch(handler: (url: URL) => Response) {
    const calls: URL[] = [];
    const fetchFn = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.href === "https://api.amazon.com/auth/o2/token") {
        return jsonResponse({ access_token: "Atza|balances", expires_in: 3600 });
      }
      calls.push(url);
      return handler(url);
    });
    return { calls, fetchFn };
  }
  const [total] = FINANCE_BALANCES_FIXTURE.balances;

  it("asks for the India marketplace's point-in-time balances and follows nextToken with the same arguments", async () => {
    const { calls, fetchFn } = balancesFetch((url) =>
      url.searchParams.get("nextToken")
        ? jsonResponse({ balances: [total.balances?.[0]], nextToken: null })
        : jsonResponse({ balances: [total], nextToken: "page-2" }),
    );
    const client = createSpApiClient({ config: createLiveConfig(), fetchFn });

    const balances = await client.listBalances();

    expect(balances.map((b) => b.balanceType)).toEqual(["TOTAL", "AVAILABLE"]);
    expect(balances[0]?.balances?.[1]?.balances?.map((b) => b.balanceType)).toEqual([
      "DEFERRED",
      "ACCOUNT_LEVEL_RESERVE",
    ]);
    expect(calls).toHaveLength(2);
    for (const url of calls) {
      expect(url.pathname).toBe("/finances/2024-06-19/balances");
      expect(url.searchParams.get("marketplaceIds")).toBe("A21TJRUUN4KGV");
      expect(url.searchParams.has("asOfDate")).toBe(false);
    }
    expect(calls[1]?.searchParams.get("nextToken")).toBe("page-2");
    expect(OPERATION_RATE_LIMITS.listBalances).toEqual({ ratePerSecond: 0.5, burst: 10 });
  });

  it("reads balances wrapped in payload, the shape listSummary uses live", async () => {
    const { fetchFn } = balancesFetch(() => jsonResponse({ payload: FINANCE_BALANCES_FIXTURE }));
    const client = createSpApiClient({ config: createLiveConfig(), fetchFn });
    const balances = await client.listBalances();
    expect(
      balances.map((b) => [
        b.partnerMetadata?.accountType,
        b.balanceType,
        b.amount?.currencyAmount,
      ]),
    ).toEqual([
      ["COD_FEES", "TOTAL", 300],
      ["ELECTRONIC_TRANSACTIONS", "TOTAL", 1250.75],
    ]);
  });

  it("rejects a page without a balances array instead of reading it as no balances, and does not retry a 403", async () => {
    for (const body of [{}, { payload: {} }, { balances: null }]) {
      const { fetchFn } = balancesFetch(() => jsonResponse(body));
      const client = createSpApiClient({ config: createLiveConfig(), fetchFn });
      await expect(client.listBalances()).rejects.toThrow();
    }

    const denied = balancesFetch(() =>
      jsonResponse({ errors: [{ code: "Unauthorized", message: "synthetic" }] }, { status: 403 }),
    );
    const deniedClient = createSpApiClient({ config: createLiveConfig(), fetchFn: denied.fetchFn });
    const error = await deniedClient.listBalances().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SpApiError);
    expect(String((error as Error).message)).not.toContain("Atza|balances");
    expect(denied.calls).toHaveLength(1);
  });

  it("returns nothing in mock mode without a request", async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const client = createSpApiClient({ config: createLiveConfig({ mode: "mock" }), fetchFn });
    expect(await client.listBalances()).toEqual([]);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("Listings Items v2021-08-01 and Catalog Items v2022-04-01 (mocked fetch, synthetic data)", () => {
  const SELLER_ID = "SYNTHETICSELLER1";
  const summary = (asin: string) => ({
    marketplaceId: "A21TJRUUN4KGV",
    asin,
    productType: "PILLOW",
    status: ["BUYABLE", "DISCOVERABLE"],
    itemName: "Synthetic listing title",
    createdDate: "2026-01-01T00:00:00Z",
    lastUpdatedDate: "2026-02-01T00:00:00Z",
  });

  function liveFetch(handler: (url: URL) => Response) {
    const calls: URL[] = [];
    const fetchFn = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.href === "https://api.amazon.com/auth/o2/token") {
        return jsonResponse({ access_token: "Atza|listings", expires_in: 3600 });
      }
      calls.push(url);
      return handler(url);
    });
    return { calls, fetchFn };
  }

  it("pages searchListingsItems to the end with the same parameters plus pageToken", async () => {
    const { calls, fetchFn } = liveFetch((url) =>
      url.searchParams.get("pageToken")
        ? jsonResponse({
            numberOfResults: 2,
            items: [{ sku: "SKU-B", summaries: [summary("B0TESTB0001")] }],
          })
        : jsonResponse({
            numberOfResults: 2,
            pagination: { nextToken: "page-2" },
            items: [{ sku: "SKU-A", summaries: [summary("B0TESTA0001")] }],
          }),
    );
    const client = createSpApiClient({
      config: createLiveConfig({ sellerId: SELLER_ID }),
      fetchFn,
    });

    const items = await client.searchAllListingsItems();

    expect(items.map((i) => i.sku)).toEqual(["SKU-A", "SKU-B"]);
    expect(calls).toHaveLength(2);
    for (const url of calls) {
      expect(url.pathname).toBe(`/listings/2021-08-01/items/${SELLER_ID}`);
      expect(url.searchParams.get("marketplaceIds")).toBe("A21TJRUUN4KGV");
      expect(url.searchParams.get("includedData")).toBe("summaries");
      expect(url.searchParams.get("pageSize")).toBe("20");
    }
    expect(calls[0]?.searchParams.has("pageToken")).toBe(false);
    expect(calls[1]?.searchParams.get("pageToken")).toBe("page-2");
    expect(OPERATION_RATE_LIMITS.searchListingsItems).toEqual({ ratePerSecond: 5, burst: 5 });
  });

  it("refuses to run without SPAPI_SELLER_ID or in mock mode, so no empty list is returned", async () => {
    const fetchFn = vi.fn<typeof fetch>();
    await expect(
      createSpApiClient({ config: createLiveConfig(), fetchFn }).searchAllListingsItems(),
    ).rejects.toThrow("SPAPI_SELLER_ID");
    await expect(
      createSpApiClient({
        config: createLiveConfig({ mode: "mock", sellerId: SELLER_ID }),
        fetchFn,
      }).searchAllListingsItems(),
    ).rejects.toBeInstanceOf(SpApiValidationError);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(loadSpApiConfig({ SPAPI_SELLER_ID: SELLER_ID }).sellerId).toBe(SELLER_ID);
    expect(loadSpApiConfig({}).sellerId).toBeUndefined();
  });

  it("rejects missing, empty and placeholder seller IDs before any call, never echoing the value", async () => {
    const fetchFn = vi.fn<typeof fetch>();
    for (const sellerId of [undefined, "", "   ", "your_merchant_token", " your_merchant_token "]) {
      const config = createLiveConfig({ sellerId });
      const problem = sellerIdProblem(config);
      expect(problem).toMatch(/^SPAPI_SELLER_ID /);
      await expect(createSpApiClient({ config, fetchFn }).searchAllListingsItems()).rejects.toThrow(
        problem ?? "",
      );
    }
    expect(fetchFn).not.toHaveBeenCalled();
    expect(sellerIdProblem({ sellerId: SELLER_ID })).toBeNull();
    expect(sellerIdProblem({ sellerId: "your_merchant_token" })).not.toContain("your_merchant");
  });

  it("turns Amazon's 400 \"Invalid 'sellerId' provided.\" into an actionable message without the value", async () => {
    const { calls, fetchFn } = liveFetch(() =>
      jsonResponse(
        { errors: [{ code: "InvalidInput", message: "Invalid 'sellerId' provided." }] },
        { status: 400 },
      ),
    );
    const client = createSpApiClient({
      config: createLiveConfig({ sellerId: SELLER_ID }),
      fetchFn,
    });
    const error = await client.searchAllListingsItems().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SpApiValidationError);
    expect((error as Error).message).toBe(
      "SPAPI_SELLER_ID rejected by Amazon. Check the Merchant Token in Seller Central > Settings > Account Info.",
    );
    expect((error as Error).message).not.toContain(SELLER_ID);
    expect(calls).toHaveLength(1);

    // Other 400s keep Amazon's own error.
    const other = liveFetch(() =>
      jsonResponse(
        { errors: [{ code: "InvalidInput", message: "Invalid pageSize" }] },
        { status: 400 },
      ),
    );
    await expect(
      createSpApiClient({
        config: createLiveConfig({ sellerId: SELLER_ID }),
        fetchFn: other.fetchFn,
      }).searchAllListingsItems(),
    ).rejects.toBeInstanceOf(SpApiError);
  });

  it("getCatalogItem requests summaries for the marketplace and returns null on 404", async () => {
    const { calls, fetchFn } = liveFetch((url) =>
      url.pathname.endsWith("B0MISSING01")
        ? jsonResponse({ errors: [{ code: "NOT_FOUND", message: "Not found" }] }, { status: 404 })
        : jsonResponse({
            asin: "B0TESTA0001",
            summaries: [{ marketplaceId: "A21TJRUUN4KGV", itemName: "Synthetic catalog title" }],
          }),
    );
    const client = createSpApiClient({ config: createLiveConfig(), fetchFn });

    const item = await client.getCatalogItem("B0TESTA0001");
    expect(item?.summaries?.[0]?.itemName).toBe("Synthetic catalog title");
    expect(calls[0]?.pathname).toBe("/catalog/2022-04-01/items/B0TESTA0001");
    expect(calls[0]?.searchParams.get("marketplaceIds")).toBe("A21TJRUUN4KGV");
    expect(calls[0]?.searchParams.get("includedData")).toBe("summaries");
    expect(await client.getCatalogItem("B0MISSING01")).toBeNull();
    expect(OPERATION_RATE_LIMITS.getCatalogItem).toEqual({ ratePerSecond: 2, burst: 2 });
  });

  it("supports per-call marketplaceId override on finances, listings, and catalog methods", async () => {
    const UK_MARKETPLACE = "A1F83G8C2ARO7P";
    const { calls, fetchFn } = liveFetch((url) => {
      if (url.pathname.startsWith("/finances/")) {
        return jsonResponse({ payload: { transactions: [] } });
      }
      if (url.pathname.startsWith("/listings/")) {
        return jsonResponse({ numberOfResults: 0, items: [] });
      }
      return jsonResponse({
        asin: "B0TESTA0001",
        summaries: [{ marketplaceId: UK_MARKETPLACE, itemName: "UK item" }],
      });
    });

    const client = createSpApiClient({
      config: createLiveConfig({ sellerId: "A1SELLER12345" }),
      fetchFn,
    });

    await client.listOrderTransactions("408-0000001-0000001", { marketplaceId: UK_MARKETPLACE });
    await client.searchAllListingsItems({ marketplaceId: UK_MARKETPLACE });
    await client.getCatalogItem("B0TESTA0001", { marketplaceId: UK_MARKETPLACE });

    expect(calls[0]?.searchParams.get("marketplaceId")).toBe(UK_MARKETPLACE);
    expect(calls[1]?.searchParams.get("marketplaceIds")).toBe(UK_MARKETPLACE);
    expect(calls[2]?.searchParams.get("marketplaceIds")).toBe(UK_MARKETPLACE);

    await expect(
      client.listOrderTransactions("408-0000001-0000001", { marketplaceId: " " }),
    ).rejects.toBeInstanceOf(SpApiValidationError);
    await expect(client.searchAllListingsItems({ marketplaceId: "" })).rejects.toBeInstanceOf(
      SpApiValidationError,
    );
    await expect(
      client.getCatalogItem("B0TESTA0001", { marketplaceId: " " }),
    ).rejects.toBeInstanceOf(SpApiValidationError);
  });
});

describe("SpApiHttpClient retries and the shared rate limiter", () => {
  const timeoutErr = () => new DOMException("Timed out", "TimeoutError");

  async function retryAcquires(
    responses: (Response | Error)[],
  ): Promise<{ acquires: string[]; result: "ok" | "error" }> {
    const acquires: string[] = [];
    const fetchFn = vi.fn<typeof fetch>();
    for (const response of responses) {
      if (response instanceof Error) fetchFn.mockRejectedValueOnce(response);
      else fetchFn.mockResolvedValueOnce(response);
    }
    const client = new SpApiHttpClient({
      baseUrl: "https://sellingpartnerapi-eu.amazon.com",
      userAgent: "SellerDashboard/0.1 (Language=TypeScript; Platform=Node)",
      tokenProvider: { getAccessToken: async () => "Atza|token" },
      rateLimiter: {
        acquire: async (operation) => {
          acquires.push(operation);
        },
      },
      fetchFn,
      sleepFn: async () => undefined,
      randomFn: () => 0.5,
      logger: createSpApiLogger({ level: "silent" }),
    });
    try {
      await client.request("/orders/2026-01-01/orders", { operation: "searchOrders" });
      return { acquires, result: "ok" };
    } catch {
      return { acquires, result: "error" };
    }
  }

  const status = (code: number) =>
    jsonResponse(code < 400 ? { orders: [] } : { errors: [] }, { status: code });

  it("takes one token for each 5xx retry", async () => {
    expect(await retryAcquires([status(503), status(503), status(200)])).toEqual({
      acquires: ["searchOrders", "searchOrders"],
      result: "ok",
    });
  });

  it("takes one token for a retry after a timeout or network error", async () => {
    expect(await retryAcquires([timeoutErr(), status(200)])).toEqual({
      acquires: ["searchOrders"],
      result: "ok",
    });
    expect(await retryAcquires([new TypeError("network reset"), status(200)])).toEqual({
      acquires: ["searchOrders"],
      result: "ok",
    });
  });

  it("takes one token for a retry after a 429", async () => {
    expect(await retryAcquires([status(429), status(200)])).toEqual({
      acquires: ["searchOrders"],
      result: "ok",
    });
  });

  it("takes no token in the retry loop for a first-attempt success or a 400", async () => {
    expect(await retryAcquires([status(200)])).toEqual({ acquires: [], result: "ok" });
    expect(await retryAcquires([status(400)])).toEqual({ acquires: [], result: "error" });
  });
});
