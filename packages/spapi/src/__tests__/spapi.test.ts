import { Writable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  createSpApiClient,
  createSpApiLogger,
  loadSpApiConfig,
  LwaTokenClient,
  MOCK_ORDERS,
  searchOrdersResponseSchema,
  SpApiAuthError,
  SpApiError,
  SpApiHttpClient,
  SpApiSchemaError,
  SpApiTimeoutError,
  SpApiValidationError,
  TokenBucketRateLimiter,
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

describe("loadSpApiConfig", () => {
  it("defaults SPAPI_MODE to mock, strictSchema by NODE_ENV, and requires credentials in non-mock modes", () => {
    const mockDevConfig = loadSpApiConfig({ NODE_ENV: "development" });
    expect(mockDevConfig.mode).toBe("mock");
    expect(mockDevConfig.marketplaceId).toBe("A21TJRUUN4KGV");
    expect(mockDevConfig.timeoutMs).toBe(30_000);
    expect(mockDevConfig.strictSchema).toBe(true);

    const prodConfig = loadSpApiConfig({ NODE_ENV: "production" });
    expect(prodConfig.strictSchema).toBe(false);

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
        return jsonResponse({ order: MOCK_ORDERS[0] });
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
      fulfilledBy: ["MFN"],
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
    expect(searchUrl.searchParams.get("fulfilledBy")).toBe("MFN");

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

describe("Schema validation and mock data", () => {
  it("passes mock data (keeping passthrough fields) and throws SpApiSchemaError on broken order in strict mode", async () => {
    const parsedMock = searchOrdersResponseSchema.safeParse({
      orders: MOCK_ORDERS,
      extraTopLevelField: "preserved",
    });
    expect(parsedMock.success).toBe(true);
    if (parsedMock.success) {
      expect((parsedMock.data as { extraTopLevelField?: string }).extraTopLevelField).toBe(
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

    const strictFetch = vi.fn<typeof fetch>().mockImplementation(async () =>
      jsonResponse(brokenPayload, {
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

    await expect(
      strictClient.searchOrders({
        marketplaceIds: ["A21TJRUUN4KGV"],
        createdAfter: "2026-11-01T00:00:00.000Z",
      }),
    ).rejects.toMatchObject({
      name: "SpApiSchemaError",
      requestId: "req-schema-fail",
    } satisfies Partial<SpApiSchemaError>);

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

    expect(rawResult).toEqual(brokenPayload);
    expect(getLines().some((line) => line.includes("schema validation"))).toBe(true);
  });
});

describe("searchOrders validation and mock pagination", () => {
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

  it("searchAllOrders walks all 12 mock orders across pages and omits maxResultsPerPage/includedData after page 1", async () => {
    const client = createSpApiClient({ config: loadSpApiConfig({ SPAPI_MODE: "mock" }) });
    const searchSpy = vi.spyOn(client, "searchOrders");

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

    expect(orders).toHaveLength(12);
    expect(searchSpy).toHaveBeenCalledTimes(3);

    const page1Call = searchSpy.mock.calls[0]?.[0];
    const page2Call = searchSpy.mock.calls[1]?.[0];
    const page3Call = searchSpy.mock.calls[2]?.[0];

    expect(page1Call?.maxResultsPerPage).toBe(5);
    expect(page1Call?.includedData).toEqual(["FULFILLMENT", "PACKAGES"]);
    expect(page2Call?.paginationToken).toBeTruthy();
    expect(page2Call?.maxResultsPerPage).toBeUndefined();
    expect(page2Call?.includedData).toBeUndefined();
    expect(page3Call?.paginationToken).toBeTruthy();
    expect(page3Call?.maxResultsPerPage).toBeUndefined();
    expect(page3Call?.includedData).toBeUndefined();

    const statuses = new Set(orders.map((o) => o.fulfillment?.fulfillmentStatus));
    expect(statuses.has("UNSHIPPED")).toBe(true);
    expect(statuses.has("SHIPPED")).toBe(true);
    expect(statuses.has("CANCELLED")).toBe(true);

    const packageStatuses = new Set(
      orders.flatMap((o) => o.packages ?? []).map((p) => p.packageStatus?.status),
    );
    expect(packageStatuses.has("IN_TRANSIT")).toBe(true);
    expect(packageStatuses.has("DELIVERED")).toBe(true);

    // getOrder works in mock mode and throws 404 when missing
    const singleOrder = await client.getOrder("408-1000001-1111111");
    expect(singleOrder.orderId).toBe("408-1000001-1111111");
    await expect(client.getOrder("408-0000000-0000000")).rejects.toMatchObject({
      name: "SpApiError",
      status: 404,
    });
    await expect(client.getOrder("   ")).rejects.toBeInstanceOf(SpApiValidationError);

    // Mock filtering by fulfillmentStatuses, fulfilledBy, and date windows
    const filtered = await client.searchOrders({
      marketplaceIds: ["A21TJRUUN4KGV"],
      lastUpdatedAfter: "2026-11-20T00:00:00.000Z",
      lastUpdatedBefore: "2026-11-26T23:59:59.000Z",
      fulfillmentStatuses: ["CANCELLED"],
      fulfilledBy: ["MFN"],
    });
    expect(filtered.orders.length).toBeGreaterThan(0);
    expect(filtered.orders.every((o) => o.fulfillment?.fulfillmentStatus === "CANCELLED")).toBe(
      true,
    );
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

    for (let i = 0; i < 5; i += 1) {
      await defaultLimiter.acquire("getOrder");
    }
    expect(defaultSleeps).toEqual([]);

    await defaultLimiter.acquire("getOrder");
    expect(defaultSleeps).toEqual([1000]);
  });
});

describe("searchAllOrderPages", () => {
  it("yields one response per page and stops at maxPages while a nextToken remains", async () => {
    const client = createSpApiClient({ config: loadSpApiConfig({ SPAPI_MODE: "mock" }) });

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

describe("MOCK_ORDERS data", () => {
  const BREAKDOWN_TYPES = ["ITEM", "SHIPPING", "TAX", "DISCOUNT", "COD_FEE"];
  const AMOUNT_STRING = /^-?\d+\.\d{2}$/;

  it("is valid against the order schema and never contains buyer/recipient or top-level sellerOrderId", () => {
    const parsed = searchOrdersResponseSchema.safeParse({ orders: MOCK_ORDERS });
    expect(parsed.success).toBe(true);

    const serialized = JSON.stringify(MOCK_ORDERS);
    expect(serialized).not.toMatch(/"(buyer|recipient)"/i);
    for (const order of MOCK_ORDERS) {
      expect(order).not.toHaveProperty("sellerOrderId");
    }
  });

  it("has at least 6 orders with order- and item-level ITEM/SHIPPING/TAX/DISCOUNT/COD_FEE string amounts", () => {
    const withBreakdowns = MOCK_ORDERS.filter((order) => {
      const orderTypes = (order.proceeds?.breakdowns ?? []).map((b) => b.type);
      const itemTypesOk = order.orderItems.every((item) => {
        const itemTypes = (item.proceeds?.breakdowns ?? []).map((b) => b.type);
        return BREAKDOWN_TYPES.every((type) => itemTypes.includes(type));
      });
      return BREAKDOWN_TYPES.every((type) => orderTypes.includes(type)) && itemTypesOk;
    });
    expect(withBreakdowns.length).toBeGreaterThanOrEqual(6);

    const allBreakdowns = MOCK_ORDERS.flatMap((order) => [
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
    const shipped = MOCK_ORDERS.filter(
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
