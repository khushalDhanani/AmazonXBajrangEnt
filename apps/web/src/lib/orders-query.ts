import type {
  DerivedDisplayStatus,
  OrderAttentionFilter,
  OrderListQuery,
  OrderSortField,
  SortDirection,
} from "@amazonxbaj/db";
import { IST_OFFSET_MS, istDayStart, type FulfillmentStatus } from "@amazonxbaj/shared";

const DERIVED_DISPLAY_STATUSES = [
  "RETURNED",
  "PARTIALLY_RETURNED",
  "DELIVERED",
] as const satisfies readonly DerivedDisplayStatus[];
const ORDER_ATTENTION_FILTERS = [
  "needs_attention",
] as const satisfies readonly OrderAttentionFilter[];
const ORDER_SORT_FIELDS = [
  "createdTime",
  "lastUpdatedTime",
  "amazonOrderId",
  "fulfillmentStatus",
  "grandTotal",
] as const satisfies readonly OrderSortField[];

export const PAGE_SIZES = [10, 25, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 50;
export const FULFILLED_BY_OPTIONS = ["MERCHANT", "AMAZON"] as const;
const FULFILLMENT_STATUSES: readonly FulfillmentStatus[] = [
  "PENDING_AVAILABILITY",
  "PENDING",
  "UNSHIPPED",
  "PARTIALLY_SHIPPED",
  "SHIPPED",
  "CANCELLED",
  "UNFULFILLABLE",
];
/** Select value meaning "no filter" (a Select option cannot have an empty value). */
export const ALL = "all";
const MAX_SEARCH_LENGTH = 100;
const MAX_PROGRAM_LENGTH = 64;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Orders page state, always valid: unknown or malformed URL values fall back to defaults. */
export interface OrdersPageState {
  from: string | null;
  to: string | null;
  marketplace: string | null;
  /** Displayed status: Amazon's status or a derived one (RETURNED, PARTIALLY_RETURNED, DELIVERED). */
  status: FulfillmentStatus | (typeof DERIVED_DISPLAY_STATUSES)[number] | null;
  /** Operational attention filter. */
  attention: OrderAttentionFilter | null;
  channel: (typeof FULFILLED_BY_OPTIONS)[number] | null;
  program: string | null;
  q: string | null;
  sort: OrderSortField;
  dir: SortDirection;
  page: number;
  size: (typeof PAGE_SIZES)[number];
  after: string | null;
  before: string | null;
}

const MAX_CURSOR_LENGTH = 512;

type SearchParams = Record<string, string | string[] | undefined>;

function single(params: SearchParams, key: string): string | null {
  const value = params[key];
  const first = Array.isArray(value) ? value[0] : value;
  const trimmed = first?.trim();
  return trimmed ? trimmed : null;
}

function oneOf<T extends string | number>(value: unknown, allowed: readonly T[]): T | null {
  return allowed.find((candidate) => candidate === value) ?? null;
}

/** A real calendar date in YYYY-MM-DD form, or null. */
function validDate(value: string | null): string | null {
  if (!value || !DATE_PATTERN.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value) ? value : null;
}

export function parseOrdersPageState(params: SearchParams): OrdersPageState {
  const page = Number(single(params, "page"));
  const sizeValue = Number(single(params, "size"));
  const q = single(params, "q");
  const programRaw = single(params, "program");
  const afterRaw = single(params, "after");
  const beforeRaw = single(params, "before");
  const after = afterRaw && afterRaw.length <= MAX_CURSOR_LENGTH ? afterRaw : null;
  const before = !after && beforeRaw && beforeRaw.length <= MAX_CURSOR_LENGTH ? beforeRaw : null;
  return {
    from: validDate(single(params, "from")),
    to: validDate(single(params, "to")),
    marketplace: single(params, "marketplace") === ALL ? null : single(params, "marketplace"),
    status: oneOf(single(params, "status"), [...FULFILLMENT_STATUSES, ...DERIVED_DISPLAY_STATUSES]),
    attention: oneOf(single(params, "attention"), ORDER_ATTENTION_FILTERS),
    channel: oneOf(single(params, "channel"), FULFILLED_BY_OPTIONS),
    program: programRaw && programRaw !== ALL ? programRaw.slice(0, MAX_PROGRAM_LENGTH) : null,
    q: q ? q.slice(0, MAX_SEARCH_LENGTH) : null,
    sort: oneOf(single(params, "sort"), ORDER_SORT_FIELDS) ?? "createdTime",
    dir: single(params, "dir") === "asc" ? "asc" : "desc",
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    size: oneOf(sizeValue, PAGE_SIZES) ?? DEFAULT_PAGE_SIZE,
    after,
    before,
  };
}

/**
 * Converts page state to a database query. `from`/`to` are whole days in Asia/Kolkata. The caller
 * adds the seller account ID from the session.
 */
export function toOrderListQuery(state: OrdersPageState): Omit<OrderListQuery, "sellerAccountId"> {
  const base: Omit<OrderListQuery, "sellerAccountId"> = {
    createdFrom: state.from ? istDayStart(state.from) : undefined,
    createdBefore: state.to ? new Date(istDayStart(state.to).getTime() + DAY_MS) : undefined,
    marketplaceId: state.marketplace ?? undefined,
    status: state.status ?? undefined,
    attention: state.attention ?? undefined,
    fulfilledBy: state.channel ?? undefined,
    program: state.program ?? undefined,
    search: state.q ?? undefined,
    sort: state.sort,
    direction: state.dir,
    limit: state.size,
  };
  if (state.after) {
    return { ...base, after: state.after };
  }
  if (state.before) {
    return { ...base, before: state.before };
  }
  return { ...base, offset: (state.page - 1) * state.size };
}

export function hasActiveFilters(state: OrdersPageState): boolean {
  return activeFilterCount(state) > 0;
}

export function activeFilterCount(state: OrdersPageState): number {
  let count = 0;
  if (state.from || state.to) count += 1;
  if (state.marketplace) count += 1;
  if (state.status) count += 1;
  if (state.attention) count += 1;
  if (state.channel) count += 1;
  if (state.program) count += 1;
  if (state.q) count += 1;
  return count;
}

function istDateString(instant: Date): string {
  return new Date(instant.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export interface OrdersDatePresets {
  today: string;
  yesterday: string;
  last7From: string;
  last30From: string;
}

/** Calendar dates in Asia/Kolkata for quick date filter presets. */
export function buildOrdersDatePresets(now: Date): OrdersDatePresets {
  return {
    today: istDateString(now),
    yesterday: istDateString(new Date(now.getTime() - DAY_MS)),
    last7From: istDateString(new Date(now.getTime() - 6 * DAY_MS)),
    last30From: istDateString(new Date(now.getTime() - 29 * DAY_MS)),
  };
}

/** Validates a `returnTo` query param so back links only ever target `/orders` paths. */
export function safeOrdersReturnTo(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return "/orders";
  return raw === "/orders" || raw.startsWith("/orders?") ? raw : "/orders";
}

/** Builds an /orders URL from the state plus overrides, omitting default values. */
export function ordersHref(
  state: OrdersPageState,
  overrides: Partial<OrdersPageState> = {},
): string {
  const hasExplicitCursor = "after" in overrides || "before" in overrides;
  const keepCurrentCursor = Object.keys(overrides).length === 0;
  const next = {
    ...state,
    ...(hasExplicitCursor || keepCurrentCursor ? {} : { after: null, before: null }),
    ...overrides,
  };
  const params = new URLSearchParams();
  const entries: [string, string | number | null][] = [
    ["from", next.from],
    ["to", next.to],
    ["marketplace", next.marketplace],
    ["status", next.status],
    ["attention", next.attention],
    ["channel", next.channel],
    ["program", next.program],
    ["q", next.q],
    ["sort", next.sort === "createdTime" ? null : next.sort],
    ["dir", next.dir === "desc" ? null : next.dir],
    ["size", next.size === DEFAULT_PAGE_SIZE ? null : next.size],
    ["page", next.page === 1 ? null : next.page],
    ["after", next.after],
    ["before", next.before],
  ];
  for (const [key, value] of entries) {
    if (value !== null) params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `/orders?${query}` : "/orders";
}

/** Clicking a column sorts by it; clicking the current sort column flips the direction. */
export function sortHref(state: OrdersPageState, field: OrderSortField): string {
  const dir: SortDirection =
    state.sort === field
      ? state.dir === "asc"
        ? "desc"
        : "asc"
      : field === "amazonOrderId" || field === "fulfillmentStatus"
        ? "asc"
        : "desc";
  return ordersHref(state, { sort: field, dir, page: 1 });
}
