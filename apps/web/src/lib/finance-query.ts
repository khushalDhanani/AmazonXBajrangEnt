import type {
  FinanceFilterStatus,
  FinanceOrdersQuery,
  ProfitUnavailableReason,
} from "@amazonxbaj/db";
import { DEFAULT_PAGE_SIZE, istDayStart, PAGE_SIZES } from "@/lib/orders-query";
export {
  formatGstRateInput,
  formatPaiseInput,
  parseGstRateInput,
  parseInrInput,
  type ParsedInrInput,
} from "@/lib/inr-input";

export const FINANCE_TABS = ["orders", "costs"] as const;
export type FinanceTab = (typeof FINANCE_TABS)[number];

export const FINANCE_FILTER_STATUSES: readonly FinanceFilterStatus[] = [
  "all",
  "settled",
  "pending",
  "missing_costs",
];

/** Shown instead of a net profit amount, so missing or unreleased data never reads as zero. */
export const PROFIT_UNAVAILABLE_LABELS: Record<ProfitUnavailableReason, string> = {
  cogs_not_set: "COGS not set",
  packing_not_set: "Packing not set",
  gst_rate_not_set: "GST % not set",
  gst_mode_not_set: "GST mode not set",
  missing_item_data: "Missing item SKU or quantity",
  sku_mismatch: "SKU/ASIN mismatch",
  return_unmarked: "Mark returned costs",
  pending: "Pending finances",
  deferred: "Deferred, not yet released",
  finance_unavailable: "Not available",
  not_applicable: "Not applicable",
};

const MAX_SEARCH_LENGTH = 100;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface FinancePageState {
  tab: FinanceTab;
  from: string | null;
  to: string | null;
  status: FinanceFilterStatus;
  q: string | null;
  page: number;
  size: (typeof PAGE_SIZES)[number];
}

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

function validDate(value: string | null): string | null {
  if (!value || !DATE_PATTERN.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value) ? value : null;
}

export function parseFinancePageState(params: SearchParams): FinancePageState {
  const page = Number(single(params, "page"));
  const sizeValue = Number(single(params, "size"));
  const q = single(params, "q");

  return {
    tab: oneOf(single(params, "tab"), FINANCE_TABS) ?? "orders",
    from: validDate(single(params, "from")),
    to: validDate(single(params, "to")),
    status: oneOf(single(params, "status"), FINANCE_FILTER_STATUSES) ?? "all",
    q: q ? q.slice(0, MAX_SEARCH_LENGTH) : null,
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    size: oneOf(sizeValue, PAGE_SIZES) ?? DEFAULT_PAGE_SIZE,
  };
}

export function toFinanceOrdersQuery(state: FinancePageState): FinanceOrdersQuery {
  return {
    createdFrom: state.from ? istDayStart(state.from) : undefined,
    createdBefore: state.to ? new Date(istDayStart(state.to).getTime() + DAY_MS) : undefined,
    financeStatus: state.status,
    search: state.q ?? undefined,
    limit: state.size,
    offset: (state.page - 1) * state.size,
  };
}

export function hasActiveFinanceFilters(state: FinancePageState): boolean {
  return Boolean(state.from || state.to || state.status !== "all" || state.q);
}

export function financeHref(
  state: FinancePageState,
  overrides: Partial<FinancePageState> = {},
): string {
  const next = { ...state, ...overrides };
  const params = new URLSearchParams();
  const entries: [string, string | number | null][] = [
    ["tab", next.tab === "orders" ? null : next.tab],
    ["from", next.from],
    ["to", next.to],
    ["status", next.status === "all" ? null : next.status],
    ["q", next.q],
    ["size", next.size === DEFAULT_PAGE_SIZE ? null : next.size],
    ["page", next.page === 1 ? null : next.page],
  ];
  for (const [key, value] of entries) {
    if (value !== null) params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `/finance?${query}` : "/finance";
}
