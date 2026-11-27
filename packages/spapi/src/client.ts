import type { FulfillmentStatus, Order, SearchOrdersResponse } from "@amazonxbaj/shared";
import type { Logger } from "pino";
import { loadSpApiConfig, type SpApiConfig } from "./config.js";
import { SpApiError, SpApiSchemaError, SpApiValidationError } from "./errors.js";
import { SpApiHttpClient } from "./http-client.js";
import { createSpApiLogger } from "./logger.js";
import { MOCK_ORDERS } from "./mock-data.js";
import { TokenBucketRateLimiter, type RateLimiter } from "./rate-limiter.js";
import { getOrderApiResponseSchema, searchOrdersResponseSchema } from "./schemas.js";
import { LwaTokenClient } from "./token-client.js";

const TWO_MINUTES_MS = 2 * 60 * 1000;
const DEFAULT_MAX_PAGES = 100;
const DEFAULT_MOCK_PAGE_SIZE = 100;

/** `includedData` values from the Orders API v2026-01-01 OpenAPI model (searchOrders and getOrder). */
export const ORDERS_INCLUDED_DATA_VALUES = [
  "BUYER",
  "RECIPIENT",
  "PROCEEDS",
  "EXPENSE",
  "PROMOTION",
  "CANCELLATION",
  "FULFILLMENT",
  "PACKAGES",
  "TAX",
  "PAYMENT",
  "FULFILLMENT_ORDERS",
] as const;
export type OrdersIncludedData = (typeof ORDERS_INCLUDED_DATA_VALUES)[number];

/**
 * includedData values that return buyer personal data. This project never requests them
 * (AGENTS.md data-privacy rules), so the client rejects them before any request is sent.
 */
export const PII_INCLUDED_DATA: readonly OrdersIncludedData[] = ["BUYER", "RECIPIENT"];

/** `fulfilledBy` filter values from the OpenAPI model (v0 `MFN` / `AFN`). */
export const FULFILLED_BY_VALUES = ["MERCHANT", "AMAZON"] as const;
export type FulfilledBy = (typeof FULFILLED_BY_VALUES)[number];

export interface SearchOrdersParams {
  marketplaceIds?: string[];
  createdAfter?: string;
  createdBefore?: string;
  lastUpdatedAfter?: string;
  lastUpdatedBefore?: string;
  fulfillmentStatuses?: FulfillmentStatus[];
  fulfilledBy?: FulfilledBy[];
  /** Omit for basic order information only (the API default). */
  includedData?: OrdersIncludedData[];
  maxResultsPerPage?: number;
  paginationToken?: string;
}

export interface GetOrderOptions {
  /** Omit for basic order information only; order items are always included. */
  includedData?: OrdersIncludedData[];
}

export interface SearchAllOrdersOptions {
  maxPages?: number;
}

export interface SpApiClientDependencies {
  config?: SpApiConfig;
  fetchFn?: typeof fetch;
  nowFn?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
  randomFn?: () => number;
  timeoutMs?: number;
  strictSchema?: boolean;
  logger?: Logger;
  rateLimiter?: RateLimiter;
  tokenClient?: LwaTokenClient;
  httpClient?: SpApiHttpClient;
}

interface MockCursor {
  offset: number;
  pageSize: number;
}

function encodeMockToken(cursor: MockCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

function decodeMockToken(token: string): MockCursor {
  try {
    const decoded = JSON.parse(
      Buffer.from(token, "base64url").toString("utf8"),
    ) as Partial<MockCursor>;
    if (
      typeof decoded.offset === "number" &&
      decoded.offset >= 0 &&
      typeof decoded.pageSize === "number" &&
      decoded.pageSize >= 1
    ) {
      return { offset: decoded.offset, pageSize: decoded.pageSize };
    }
  } catch {
    // Fall through to validation error below.
  }
  throw new SpApiValidationError("Invalid mock paginationToken");
}

function validateBeforeWindow(label: string, value: string | undefined, nowMs: number): void {
  if (value === undefined) return;
  const parsedMs = Date.parse(value);
  if (Number.isNaN(parsedMs)) {
    throw new SpApiValidationError(`${label} must be a valid ISO-8601 date-time`);
  }
  if (nowMs - parsedMs < TWO_MINUTES_MS) {
    throw new SpApiValidationError(`${label} must be at least 2 minutes before now`);
  }
}

/** Rejects unknown includedData values (they can arrive untyped at runtime) and buyer PII. */
export function validateIncludedData(includedData: readonly string[] | undefined): void {
  for (const value of includedData ?? []) {
    if (!(ORDERS_INCLUDED_DATA_VALUES as readonly string[]).includes(value)) {
      throw new SpApiValidationError(`Unknown includedData value: ${value}`);
    }
    if ((PII_INCLUDED_DATA as readonly string[]).includes(value)) {
      throw new SpApiValidationError(
        `includedData ${value} returns buyer personal data and is not allowed in this project`,
      );
    }
  }
}

export function validateSearchOrdersParams(params: SearchOrdersParams, nowMs: number): void {
  const hasCreatedAfter = params.createdAfter !== undefined;
  const hasLastUpdatedAfter = params.lastUpdatedAfter !== undefined;

  if (hasCreatedAfter === hasLastUpdatedAfter) {
    throw new SpApiValidationError(
      "Exactly one of createdAfter or lastUpdatedAfter must be provided",
    );
  }

  validateBeforeWindow("createdBefore", params.createdBefore, nowMs);
  validateBeforeWindow("lastUpdatedBefore", params.lastUpdatedBefore, nowMs);

  if (params.maxResultsPerPage !== undefined) {
    if (
      !Number.isInteger(params.maxResultsPerPage) ||
      params.maxResultsPerPage < 1 ||
      params.maxResultsPerPage > 100
    ) {
      throw new SpApiValidationError("maxResultsPerPage must be an integer between 1 and 100");
    }
  }

  for (const value of params.fulfilledBy ?? []) {
    if (!(FULFILLED_BY_VALUES as readonly string[]).includes(value)) {
      throw new SpApiValidationError(`Unknown fulfilledBy value: ${value}`);
    }
  }

  validateIncludedData(params.includedData);
}

function toCommaSeparated(values?: string[]): string | undefined {
  return values && values.length > 0 ? values.join(",") : undefined;
}

function filterMockOrders(orders: readonly Order[], params: SearchOrdersParams): Order[] {
  return orders.filter((order) => {
    if (
      params.marketplaceIds &&
      params.marketplaceIds.length > 0 &&
      (!order.salesChannel.marketplaceId ||
        !params.marketplaceIds.includes(order.salesChannel.marketplaceId))
    ) {
      return false;
    }

    if (
      params.fulfillmentStatuses &&
      params.fulfillmentStatuses.length > 0 &&
      (!order.fulfillment?.fulfillmentStatus ||
        !params.fulfillmentStatuses.includes(order.fulfillment.fulfillmentStatus))
    ) {
      return false;
    }

    if (
      params.fulfilledBy &&
      params.fulfilledBy.length > 0 &&
      (!order.fulfillment?.fulfilledBy ||
        !(params.fulfilledBy as readonly string[]).includes(order.fulfillment.fulfilledBy))
    ) {
      return false;
    }

    if (params.createdAfter && Date.parse(order.createdTime) < Date.parse(params.createdAfter)) {
      return false;
    }

    if (params.createdBefore && Date.parse(order.createdTime) > Date.parse(params.createdBefore)) {
      return false;
    }

    if (
      params.lastUpdatedAfter &&
      Date.parse(order.lastUpdatedTime) < Date.parse(params.lastUpdatedAfter)
    ) {
      return false;
    }

    if (
      params.lastUpdatedBefore &&
      Date.parse(order.lastUpdatedTime) > Date.parse(params.lastUpdatedBefore)
    ) {
      return false;
    }

    return true;
  });
}

/**
 * High-level SP-API Orders v2026-01-01 client supporting mock, sandbox, and live modes.
 */
export class SpApiClient {
  private readonly config: SpApiConfig;
  private readonly nowFn: () => number;
  private readonly strictSchema: boolean;
  private readonly logger: Logger;
  private readonly rateLimiter: RateLimiter;
  private readonly httpClient: SpApiHttpClient | null;

  constructor(deps: SpApiClientDependencies = {}) {
    this.config = deps.config ?? loadSpApiConfig();
    this.nowFn = deps.nowFn ?? Date.now;
    this.strictSchema = deps.strictSchema ?? this.config.strictSchema;
    this.logger = deps.logger ?? createSpApiLogger();
    this.rateLimiter =
      deps.rateLimiter ??
      new TokenBucketRateLimiter({
        nowFn: this.nowFn,
        sleepFn: deps.sleepFn,
      });

    if (this.config.mode === "mock") {
      this.httpClient = null;
      return;
    }

    if (deps.httpClient) {
      this.httpClient = deps.httpClient;
      return;
    }

    const timeoutMs = deps.timeoutMs ?? this.config.timeoutMs;
    const tokenClient =
      deps.tokenClient ??
      new LwaTokenClient({
        clientId: this.config.lwaClientId ?? "",
        clientSecret: this.config.lwaClientSecret ?? "",
        refreshToken: this.config.refreshToken ?? "",
        timeoutMs,
        fetchFn: deps.fetchFn,
        nowFn: this.nowFn,
        logger: this.logger,
      });

    this.httpClient = new SpApiHttpClient({
      baseUrl: this.config.endpoint,
      userAgent: this.config.userAgent,
      tokenProvider: tokenClient,
      rateLimiter: this.rateLimiter,
      logger: this.logger,
      timeoutMs,
      fetchFn: deps.fetchFn,
      sleepFn: deps.sleepFn,
      randomFn: deps.randomFn,
      nowFn: this.nowFn,
    });
  }

  /**
   * Calls GET /orders/2026-01-01/orders (or returns filtered mock orders in mock mode).
   */
  async searchOrders(params: SearchOrdersParams): Promise<SearchOrdersResponse> {
    validateSearchOrdersParams(params, this.nowFn());
    await this.rateLimiter.acquire("searchOrders");

    if (!this.httpClient) {
      return this.validateSearchOrdersResponse(this.searchMockOrders(params), undefined);
    }

    const { data, requestId } = await this.httpClient.requestWithMeta<unknown>(
      "/orders/2026-01-01/orders",
      {
        method: "GET",
        operation: "searchOrders",
        query: {
          marketplaceIds: toCommaSeparated(params.marketplaceIds),
          createdAfter: params.createdAfter,
          createdBefore: params.createdBefore,
          lastUpdatedAfter: params.lastUpdatedAfter,
          lastUpdatedBefore: params.lastUpdatedBefore,
          fulfillmentStatuses: toCommaSeparated(params.fulfillmentStatuses),
          fulfilledBy: toCommaSeparated(params.fulfilledBy),
          includedData: toCommaSeparated(params.includedData),
          maxResultsPerPage:
            params.maxResultsPerPage !== undefined ? String(params.maxResultsPerPage) : undefined,
          paginationToken: params.paginationToken,
        },
      },
    );

    return this.validateSearchOrdersResponse(data, requestId);
  }

  /**
   * Calls GET /orders/2026-01-01/orders/{orderId} (or looks up mock orders in mock mode).
   */
  async getOrder(orderId: string, options: GetOrderOptions = {}): Promise<Order> {
    if (!orderId.trim()) {
      throw new SpApiValidationError("orderId must be a non-empty string");
    }
    validateIncludedData(options.includedData);

    await this.rateLimiter.acquire("getOrder");

    if (!this.httpClient) {
      const match = MOCK_ORDERS.find((order) => order.orderId === orderId);
      if (!match) {
        throw new SpApiError({
          status: 404,
          errors: [{ code: "NotFound", message: `Order ${orderId} not found` }],
        });
      }
      return this.validateOrderPayload(match, undefined);
    }

    const { data, requestId } = await this.httpClient.requestWithMeta<unknown>(
      `/orders/2026-01-01/orders/${encodeURIComponent(orderId)}`,
      {
        method: "GET",
        operation: "getOrder",
        query: {
          includedData: toCommaSeparated(options.includedData),
        },
      },
    );

    return this.validateOrderPayload(data, requestId);
  }

  /**
   * Iterates searchOrders pages using paginationToken while keeping initial filter params,
   * yielding each page response. Stops after maxPages pages even if a nextToken remains.
   */
  async *searchAllOrderPages(
    params: SearchOrdersParams,
    options: SearchAllOrdersOptions = {},
  ): AsyncGenerator<SearchOrdersResponse> {
    const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
    if (!Number.isInteger(maxPages) || maxPages < 1) {
      throw new SpApiValidationError("maxPages must be an integer >= 1");
    }

    let pageCount = 0;
    let nextToken = params.paginationToken;

    while (pageCount < maxPages) {
      const pageParams: SearchOrdersParams =
        pageCount === 0
          ? params
          : {
              marketplaceIds: params.marketplaceIds,
              createdAfter: params.createdAfter,
              createdBefore: params.createdBefore,
              lastUpdatedAfter: params.lastUpdatedAfter,
              lastUpdatedBefore: params.lastUpdatedBefore,
              fulfillmentStatuses: params.fulfillmentStatuses,
              fulfilledBy: params.fulfilledBy,
              paginationToken: nextToken,
            };

      const response = await this.searchOrders(pageParams);
      pageCount += 1;

      yield response;

      nextToken = response.pagination?.nextToken;
      if (!nextToken) {
        break;
      }
    }
  }

  /**
   * Iterates across all searchOrders pages, yielding individual orders.
   */
  async *searchAllOrders(
    params: SearchOrdersParams,
    options: SearchAllOrdersOptions = {},
  ): AsyncGenerator<Order> {
    for await (const page of this.searchAllOrderPages(params, options)) {
      yield* page.orders;
    }
  }

  private validateSearchOrdersResponse(
    raw: unknown,
    requestId: string | undefined,
  ): SearchOrdersResponse {
    const parsed = searchOrdersResponseSchema.safeParse(raw);
    if (parsed.success) {
      return parsed.data;
    }

    if (this.strictSchema) {
      throw new SpApiSchemaError({
        requestId,
        issues: parsed.error.issues,
      });
    }

    this.logger.warn(
      {
        operation: "searchOrders",
        requestId,
        issues: parsed.error.issues,
      },
      "SearchOrdersResponse failed schema validation; returning raw body",
    );
    return raw as SearchOrdersResponse;
  }

  private validateOrderPayload(raw: unknown, requestId: string | undefined): Order {
    const parsed = getOrderApiResponseSchema.safeParse(raw);
    if (parsed.success) {
      return "order" in parsed.data ? parsed.data.order : parsed.data;
    }

    if (this.strictSchema) {
      throw new SpApiSchemaError({
        requestId,
        issues: parsed.error.issues,
      });
    }

    this.logger.warn(
      {
        operation: "getOrder",
        requestId,
        issues: parsed.error.issues,
      },
      "Order failed schema validation; returning raw body",
    );
    if (typeof raw === "object" && raw !== null && "order" in raw) {
      return (raw as { order: Order }).order;
    }
    return raw as Order;
  }

  private searchMockOrders(params: SearchOrdersParams): SearchOrdersResponse {
    const filtered = filterMockOrders(MOCK_ORDERS, params);
    const cursor = params.paginationToken ? decodeMockToken(params.paginationToken) : null;
    const pageSize = params.maxResultsPerPage ?? cursor?.pageSize ?? DEFAULT_MOCK_PAGE_SIZE;
    const offset = cursor?.offset ?? 0;

    const orders = filtered.slice(offset, offset + pageSize);
    const nextOffset = offset + orders.length;

    if (nextOffset < filtered.length) {
      return {
        orders,
        pagination: {
          nextToken: encodeMockToken({ offset: nextOffset, pageSize }),
        },
      };
    }

    return { orders };
  }
}

export function createSpApiClient(deps: SpApiClientDependencies = {}): SpApiClient {
  return new SpApiClient(deps);
}
