import type { FulfillmentStatus, Order, SearchOrdersResponse } from "@amazonxbaj/shared";
import type { Logger } from "pino";
import { loadSpApiConfig, sellerIdProblem, type SpApiConfig } from "./config.js";
import { SpApiError, SpApiReportError, SpApiSchemaError, SpApiValidationError } from "./errors.js";
import {
  listBalancesResponseSchema,
  listSummaryResponseSchema,
  listTransactionsResponseSchema,
  type FinanceBalance,
  type FinanceTransaction,
  type FinancialSummary,
} from "./finances.js";
import { SpApiHttpClient } from "./http-client.js";
import {
  catalogItemSchema,
  searchListingsItemsResponseSchema,
  type CatalogItem,
  type ListingItem,
} from "./listings.js";
import { createSpApiLogger } from "./logger.js";
import { TokenBucketRateLimiter, type RateLimiter } from "./rate-limiter.js";
import {
  createReportResponseSchema,
  decodeReportBytes,
  parseTabDelimitedReport,
  REPORT_IN_PROGRESS_STATUSES,
  reportDocumentSchema,
  reportSchema,
  type Report,
  type ReportDocument,
  type ReportRequest,
  type ReportRow,
} from "./reports.js";
import { getOrderApiResponseSchema, orderSchema, searchOrdersEnvelopeSchema } from "./schemas.js";
import { LwaTokenClient } from "./token-client.js";

const TWO_MINUTES_MS = 2 * 60 * 1000;
const DEFAULT_MAX_PAGES = 100;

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

/** An order on a searchOrders page that failed schema validation (strict mode). */
export interface InvalidOrderPayload {
  /** Position on the page. */
  index: number;
  /** Amazon's order ID when the payload has one; needed to dead-letter the order. */
  orderId: string | null;
  lastUpdatedTime: string | null;
  payload: unknown;
  issues: SpApiSchemaError["issues"];
}

/** A searchOrders page: valid orders, plus the ones that failed validation. */
export interface SearchOrdersPage extends SearchOrdersResponse {
  invalidOrders: InvalidOrderPayload[];
}

export interface SearchAllOrdersOptions {
  maxPages?: number;
}

export interface MarketplaceQueryOptions {
  /** Overrides config.marketplaceId for this request (multi-marketplace worker accounts). */
  marketplaceId?: string;
}

export interface FetchReportRowsOptions {
  /** Wait between getReport polls (default 30 s). */
  pollIntervalMs?: number;
  /** Polls before giving up (default 60, about 30 minutes). */
  maxPolls?: number;
}

const DEFAULT_REPORT_POLL_INTERVAL_MS = 30_000;
const DEFAULT_REPORT_MAX_POLLS = 60;

export interface DownloadReportOptions {
  /** Called with Amazon's reportId right after createReport, before any polling. */
  onCreated?: (reportId: string) => Promise<void> | void;
  /** Wait after poll `n` (1-based) that is still in progress; default exponential backoff with
   * jitter (5 s doubling up to 60 s). */
  pollDelayMs?: (poll: number) => number;
  /** Polls before giving up with outcome TIMED_OUT (default 60). */
  maxPolls?: number;
  /** Charset that overrides the download's Content-Type (e.g. a configured REPORTS_CHARSET). */
  forcedCharset?: string;
}

/**
 * The result of one report request. `DONE` carries the document exactly as downloaded plus its
 * decoded text; `TERMINAL` is any other final status Amazon sent (CANCELLED, FATAL or a value not
 * in the documented list); `TIMED_OUT` means it was still in progress after the last poll.
 */
export type ReportDownload =
  | {
      outcome: "DONE";
      reportId: string;
      documentId: string;
      bytes: Uint8Array;
      compression: "GZIP" | null;
      charset: string;
      text: string;
    }
  | { outcome: "TERMINAL"; reportId: string; status: string }
  | { outcome: "TIMED_OUT"; reportId: string; status: string };

const REPORT_POLL_MIN_MS = 5_000;
const REPORT_POLL_MAX_MS = 60_000;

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

/**
 * High-level SP-API Orders v2026-01-01 client. In mock mode it never calls Amazon and returns
 * no orders (there is no built-in sample data); sandbox and live call the SP-API.
 */
export class SpApiClient {
  private readonly config: SpApiConfig;
  private readonly nowFn: () => number;
  private readonly strictSchema: boolean;
  private readonly logger: Logger;
  private readonly rateLimiter: RateLimiter;
  private readonly httpClient: SpApiHttpClient | null;
  private readonly fetchFn: typeof fetch;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly randomFn: () => number;

  constructor(deps: SpApiClientDependencies = {}) {
    this.config = deps.config ?? loadSpApiConfig();
    this.nowFn = deps.nowFn ?? Date.now;
    this.fetchFn = deps.fetchFn ?? fetch;
    this.sleepFn =
      deps.sleepFn ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.randomFn = deps.randomFn ?? Math.random;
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
   * Calls GET /orders/2026-01-01/orders. In mock mode returns an empty page without any request.
   */
  async searchOrders(params: SearchOrdersParams): Promise<SearchOrdersPage> {
    validateSearchOrdersParams(params, this.nowFn());
    await this.rateLimiter.acquire("searchOrders");

    if (!this.httpClient) {
      return { orders: [], invalidOrders: [] };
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
   * Calls GET /orders/2026-01-01/orders/{orderId}. In mock mode every order is not found.
   */
  async getOrder(orderId: string, options: GetOrderOptions = {}): Promise<Order> {
    if (!orderId.trim()) {
      throw new SpApiValidationError("orderId must be a non-empty string");
    }
    validateIncludedData(options.includedData);

    await this.rateLimiter.acquire("getOrder");

    if (!this.httpClient) {
      throw new SpApiError({
        status: 404,
        errors: [
          { code: "NotFound", message: `Order ${orderId} not found (mock mode has no data)` },
        ],
      });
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
   * GET /finances/2024-06-19/transactions filtered by relatedIdentifierName=ORDER_ID for one order,
   * following nextToken (same arguments) until it is absent. Data can lag up to 48 hours, so an
   * empty result means "not posted yet", never zero. In mock mode returns no transactions.
   */
  async listOrderTransactions(
    amazonOrderId: string,
    options: MarketplaceQueryOptions = {},
  ): Promise<FinanceTransaction[]> {
    if (!amazonOrderId.trim()) {
      throw new SpApiValidationError("amazonOrderId must be a non-empty string");
    }
    const marketplaceId = this.resolveMarketplaceId(options.marketplaceId);
    if (!this.httpClient) return [];
    const transactions: FinanceTransaction[] = [];
    let nextToken: string | undefined;
    for (let page = 0; page < DEFAULT_MAX_PAGES; page += 1) {
      await this.rateLimiter.acquire("listTransactions");
      const { data } = await this.httpClient.requestWithMeta<unknown>(
        "/finances/2024-06-19/transactions",
        {
          operation: "listTransactions",
          query: {
            relatedIdentifierName: "ORDER_ID",
            relatedIdentifierValue: amazonOrderId,
            // Without marketplaceId the API returns US MFN data.
            marketplaceId,
            nextToken,
          },
        },
      );
      const payload = listTransactionsResponseSchema.parse(data).payload;
      transactions.push(...(payload?.transactions ?? []));
      nextToken = payload?.nextToken ?? undefined;
      if (!nextToken) return transactions;
    }
    throw new SpApiValidationError(
      `listTransactions for ${amazonOrderId} exceeded ${DEFAULT_MAX_PAGES} pages`,
    );
  }

  /**
   * GET /finances/2024-06-19/summary for one marketplace and a date range (YYYY-MM-DD, grouped by
   * Amazon in the marketplace's time zone), following nextToken with the same arguments. In mock
   * mode returns no summaries without a request.
   */
  async listFinancialSummaries(params: {
    periodStart: string;
    periodEnd: string;
    marketplaceId?: string;
  }): Promise<FinancialSummary[]> {
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    if (!datePattern.test(params.periodStart) || !datePattern.test(params.periodEnd)) {
      throw new SpApiValidationError("periodStart and periodEnd must be YYYY-MM-DD dates");
    }
    const marketplaceId = this.resolveMarketplaceId(params.marketplaceId);
    if (!this.httpClient) return [];
    const summaries: FinancialSummary[] = [];
    let nextToken: string | undefined;
    for (let page = 0; page < DEFAULT_MAX_PAGES; page += 1) {
      await this.rateLimiter.acquire("listSummary");
      const { data } = await this.httpClient.requestWithMeta<unknown>(
        "/finances/2024-06-19/summary",
        {
          operation: "listSummary",
          query: {
            marketplaceIds: marketplaceId,
            periodStart: params.periodStart,
            periodEnd: params.periodEnd,
            nextToken,
          },
        },
      );
      const payload = listSummaryResponseSchema.parse(data).payload;
      summaries.push(...(payload.summaries ?? []));
      nextToken = payload.nextToken ?? undefined;
      if (!nextToken) return summaries;
    }
    throw new SpApiValidationError(`listSummary exceeded ${DEFAULT_MAX_PAGES} pages`);
  }

  /**
   * GET /finances/2024-06-19/balances for one marketplace: the point-in-time balances (no
   * `asOfDate`), following nextToken with the same arguments. In mock mode returns no balances
   * without a request.
   */
  async listBalances(params: { marketplaceId?: string } = {}): Promise<FinanceBalance[]> {
    const marketplaceId = this.resolveMarketplaceId(params.marketplaceId);
    if (!this.httpClient) return [];
    const balances: FinanceBalance[] = [];
    let nextToken: string | undefined;
    for (let page = 0; page < DEFAULT_MAX_PAGES; page += 1) {
      await this.rateLimiter.acquire("listBalances");
      const { data } = await this.httpClient.requestWithMeta<unknown>(
        "/finances/2024-06-19/balances",
        { operation: "listBalances", query: { marketplaceIds: marketplaceId, nextToken } },
      );
      const parsed = listBalancesResponseSchema.parse(data);
      balances.push(...parsed.balances);
      nextToken = parsed.nextToken ?? undefined;
      if (!nextToken) return balances;
    }
    throw new SpApiValidationError(`listBalances exceeded ${DEFAULT_MAX_PAGES} pages`);
  }

  /**
   * GET /listings/2021-08-01/items/{sellerId} with `includedData=summaries` and the maximum
   * `pageSize` (20) for the configured or overridden marketplace, following `pagination.nextToken`
   * (all other parameters unchanged) until it is absent. Throws instead of returning a partial list.
   * Not available in mock mode (an empty list would wrongly mark every SKU as unlisted).
   */
  async searchAllListingsItems(options: MarketplaceQueryOptions = {}): Promise<ListingItem[]> {
    const httpClient = this.requireHttpClient("searchListingsItems");
    const problem = sellerIdProblem(this.config);
    const sellerId = this.config.sellerId;
    if (problem || !sellerId) {
      throw new SpApiValidationError(problem ?? "SPAPI_SELLER_ID is not set.");
    }
    const marketplaceId = this.resolveMarketplaceId(options.marketplaceId);
    const items: ListingItem[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < DEFAULT_MAX_PAGES; page += 1) {
      await this.rateLimiter.acquire("searchListingsItems");
      let data: unknown;
      try {
        ({ data } = await httpClient.requestWithMeta<unknown>(
          `/listings/2021-08-01/items/${encodeURIComponent(sellerId)}`,
          {
            operation: "searchListingsItems",
            query: {
              marketplaceIds: marketplaceId,
              includedData: "summaries",
              pageSize: "20",
              pageToken,
            },
          },
        ));
      } catch (error: unknown) {
        // Amazon answers 400 "Invalid 'sellerId' provided." for a seller ID it does not accept.
        if (
          error instanceof SpApiError &&
          error.status === 400 &&
          error.errors.some((e) => e.message?.includes("sellerId"))
        ) {
          throw new SpApiValidationError(
            "SPAPI_SELLER_ID rejected by Amazon. Check the Merchant Token in Seller Central > Settings > Account Info.",
          );
        }
        throw error;
      }
      const parsed = searchListingsItemsResponseSchema.parse(data);
      items.push(...parsed.items);
      pageToken = parsed.pagination?.nextToken ?? undefined;
      if (!pageToken) return items;
    }
    throw new SpApiValidationError(
      `searchListingsItems exceeded ${DEFAULT_MAX_PAGES} pages; the listing set is incomplete`,
    );
  }

  /**
   * GET /catalog/2022-04-01/items/{asin} with `includedData=summaries` for the configured or
   * overridden marketplace. Returns null when Amazon answers 404 (no catalog item for that ASIN).
   */
  async getCatalogItem(
    asin: string,
    options: MarketplaceQueryOptions = {},
  ): Promise<CatalogItem | null> {
    if (!asin.trim()) {
      throw new SpApiValidationError("asin must be a non-empty string");
    }
    const marketplaceId = this.resolveMarketplaceId(options.marketplaceId);
    const httpClient = this.requireHttpClient("getCatalogItem");
    await this.rateLimiter.acquire("getCatalogItem");
    try {
      const { data } = await httpClient.requestWithMeta<unknown>(
        `/catalog/2022-04-01/items/${encodeURIComponent(asin)}`,
        {
          operation: "getCatalogItem",
          query: { marketplaceIds: marketplaceId, includedData: "summaries" },
        },
      );
      return catalogItemSchema.parse(data);
    } catch (error: unknown) {
      if (error instanceof SpApiError && error.status === 404) return null;
      throw error;
    }
  }

  /** POST /reports/2021-06-30/reports. Returns the new reportId. */
  async createReport(request: ReportRequest): Promise<string> {
    const httpClient = this.requireHttpClient("createReport");
    await this.rateLimiter.acquire("createReport");
    const { data } = await httpClient.requestWithMeta<unknown>("/reports/2021-06-30/reports", {
      method: "POST",
      operation: "createReport",
      body: request,
    });
    return createReportResponseSchema.parse(data).reportId;
  }

  /** GET /reports/2021-06-30/reports/{reportId}. */
  async getReport(reportId: string): Promise<Report> {
    const httpClient = this.requireHttpClient("getReport");
    await this.rateLimiter.acquire("getReport");
    const { data } = await httpClient.requestWithMeta<unknown>(
      `/reports/2021-06-30/reports/${encodeURIComponent(reportId)}`,
      { operation: "getReport" },
    );
    return reportSchema.parse(data);
  }

  /** GET /reports/2021-06-30/documents/{reportDocumentId}. The URL expires after 5 minutes. */
  async getReportDocument(reportDocumentId: string): Promise<ReportDocument> {
    const httpClient = this.requireHttpClient("getReportDocument");
    await this.rateLimiter.acquire("getReportDocument");
    const { data } = await httpClient.requestWithMeta<unknown>(
      `/reports/2021-06-30/documents/${encodeURIComponent(reportDocumentId)}`,
      { operation: "getReportDocument" },
    );
    return reportDocumentSchema.parse(data);
  }

  /**
   * createReport, then poll getReport (exponential backoff with jitter) until it leaves IN_QUEUE /
   * IN_PROGRESS, then on DONE getReportDocument and download the presigned URL at once (it
   * expires after five minutes). Never throws for CANCELLED, FATAL or a timeout: the outcome is
   * returned so the caller can record it. Extension point: a REPORT_PROCESSING_FINISHED (SQS)
   * consumer could hand over the reportId and document instead of this polling.
   */
  async downloadReport(
    request: ReportRequest,
    options: DownloadReportOptions = {},
  ): Promise<ReportDownload> {
    const maxPolls = options.maxPolls ?? DEFAULT_REPORT_MAX_POLLS;
    const pollDelayMs =
      options.pollDelayMs ??
      ((poll: number) => {
        const base = Math.min(REPORT_POLL_MAX_MS, REPORT_POLL_MIN_MS * 2 ** (poll - 1));
        return Math.ceil(base * (0.5 + this.randomFn() * 0.5));
      });

    const reportId = await this.createReport(request);
    await options.onCreated?.(reportId);
    let report: Report | null = null;
    for (let poll = 1; poll <= maxPolls; poll += 1) {
      report = await this.getReport(reportId);
      if (!REPORT_IN_PROGRESS_STATUSES.includes(report.processingStatus)) break;
      await this.sleepFn(pollDelayMs(poll));
    }

    const status = report?.processingStatus ?? "IN_QUEUE";
    if (REPORT_IN_PROGRESS_STATUSES.includes(status)) {
      return { outcome: "TIMED_OUT", reportId, status };
    }
    if (status !== "DONE") {
      return { outcome: "TERMINAL", reportId, status };
    }
    if (!report?.reportDocumentId) {
      throw new SpApiReportError(
        reportId,
        status,
        `Report ${reportId} is DONE but has no reportDocumentId`,
      );
    }

    const document = await this.getReportDocument(report.reportDocumentId);
    // The presigned document URL is not an SP-API endpoint: no access token is sent to it.
    const response = await this.fetchFn(document.url);
    if (!response.ok) {
      throw new SpApiReportError(
        reportId,
        status,
        `Report document download failed with HTTP ${response.status}`,
      );
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    const decoded = decodeReportBytes(
      bytes,
      document.compressionAlgorithm,
      response.headers.get("content-type"),
      options.forcedCharset,
    );
    return {
      outcome: "DONE",
      reportId,
      documentId: document.reportDocumentId,
      bytes,
      compression: document.compressionAlgorithm ?? null,
      charset: decoded.charset,
      text: decoded.text,
    };
  }

  /**
   * Requests a report and returns its tab-delimited rows (see `downloadReport`). Any outcome other
   * than DONE throws SpApiReportError (the docs do not say CANCELLED means "no data", so it is not
   * treated as an empty report). In mock mode there is no data: returns [] without any request.
   */
  async fetchReportRows(
    request: ReportRequest,
    options: FetchReportRowsOptions = {},
  ): Promise<ReportRow[]> {
    if (!this.httpClient) {
      return [];
    }
    const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_REPORT_POLL_INTERVAL_MS;
    const result = await this.downloadReport(request, {
      pollDelayMs: () => pollIntervalMs,
      maxPolls: options.maxPolls ?? DEFAULT_REPORT_MAX_POLLS,
    });
    if (result.outcome !== "DONE") {
      throw new SpApiReportError(
        result.reportId,
        result.status,
        `Report ${result.reportId} ended with status ${result.status} after polling`,
      );
    }
    return parseTabDelimitedReport(result.text);
  }

  private resolveMarketplaceId(override?: string): string {
    if (override !== undefined) {
      const trimmed = override.trim();
      if (!trimmed) {
        throw new SpApiValidationError("marketplaceId must be a non-empty string");
      }
      return trimmed;
    }
    return this.config.marketplaceId;
  }

  private requireHttpClient(operation: string): SpApiHttpClient {
    if (!this.httpClient) {
      throw new SpApiValidationError(`${operation} is not available in mock mode`);
    }
    return this.httpClient;
  }

  /**
   * Iterates searchOrders pages using paginationToken, yielding each page response. Every page
   * repeats all the first request's parameters, including includedData and maxResultsPerPage:
   * Amazon requires the other values to stay the same and only allows (not requires) changing
   * those two, and pages sent without includedData come back without those datasets.
   * Stops after maxPages pages even if a nextToken remains.
   */
  async *searchAllOrderPages(
    params: SearchOrdersParams,
    options: SearchAllOrdersOptions = {},
  ): AsyncGenerator<SearchOrdersPage> {
    const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
    if (!Number.isInteger(maxPages) || maxPages < 1) {
      throw new SpApiValidationError("maxPages must be an integer >= 1");
    }

    let pageCount = 0;
    let nextToken = params.paginationToken;

    while (pageCount < maxPages) {
      const pageParams: SearchOrdersParams =
        pageCount === 0 ? params : { ...params, paginationToken: nextToken };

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
   * Iterates across all searchOrders pages, yielding individual orders. It cannot dead-letter
   * orders, so in strict mode a page with an invalid order throws SpApiSchemaError.
   */
  async *searchAllOrders(
    params: SearchOrdersParams,
    options: SearchAllOrdersOptions = {},
  ): AsyncGenerator<Order> {
    for await (const page of this.searchAllOrderPages(params, options)) {
      const [invalid] = page.invalidOrders;
      if (invalid) {
        throw new SpApiSchemaError({ requestId: page.requestId, issues: invalid.issues });
      }
      yield* page.orders;
    }
  }

  /**
   * Validates the page envelope, then each order on its own. In strict mode an invalid order is
   * returned in `invalidOrders` (so the caller can dead-letter it) instead of failing the page; a
   * malformed envelope still throws. Without strict mode an invalid order is passed through raw.
   */
  private validateSearchOrdersResponse(
    raw: unknown,
    requestId: string | undefined,
  ): SearchOrdersPage {
    const envelope = searchOrdersEnvelopeSchema.safeParse(raw);
    if (!envelope.success) {
      if (this.strictSchema) {
        throw new SpApiSchemaError({ requestId, issues: envelope.error.issues });
      }
      this.logger.warn(
        { operation: "searchOrders", requestId, issues: envelope.error.issues },
        "SearchOrdersResponse failed schema validation; returning raw body",
      );
      const body = (
        typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {}
      ) as SearchOrdersResponse;
      return {
        ...body,
        orders: body.orders ?? [],
        invalidOrders: [],
        ...(requestId ? { requestId } : {}),
      };
    }

    const orders: Order[] = [];
    const invalidOrders: InvalidOrderPayload[] = [];
    envelope.data.orders.forEach((candidate, index) => {
      const parsed = orderSchema.safeParse(candidate);
      if (parsed.success) {
        orders.push(parsed.data);
        return;
      }
      if (!this.strictSchema) {
        this.logger.warn(
          { operation: "searchOrders", requestId, index, issues: parsed.error.issues },
          "Order failed schema validation; passing it through raw",
        );
        orders.push(candidate as Order);
        return;
      }
      const record =
        typeof candidate === "object" && candidate !== null && !Array.isArray(candidate)
          ? (candidate as Record<string, unknown>)
          : {};
      invalidOrders.push({
        index,
        orderId:
          typeof record.orderId === "string" && record.orderId.trim() !== ""
            ? record.orderId
            : null,
        lastUpdatedTime: typeof record.lastUpdatedTime === "string" ? record.lastUpdatedTime : null,
        payload: candidate,
        issues: parsed.error.issues,
      });
    });

    return {
      ...envelope.data,
      orders,
      invalidOrders,
      ...(requestId ? { requestId } : {}),
    } as SearchOrdersPage;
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
}

export function createSpApiClient(deps: SpApiClientDependencies = {}): SpApiClient {
  return new SpApiClient(deps);
}
