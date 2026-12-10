import { formatText } from "@/lib/format";

export function formatChannelLabel(fulfilledBy: string | null): string {
  if (fulfilledBy === "MERCHANT") return "Seller (MFN)";
  if (fulfilledBy === "AMAZON") return "Amazon (FBA)";
  return formatText(fulfilledBy);
}

const PROGRAM_LABELS: Record<string, string> = {
  PRIME: "Prime",
  AMAZON_EASY_SHIP: "Easy Ship",
  EASY_SHIP: "Easy Ship",
  COD: "Cash on Delivery",
  BUSINESS_ORDER: "B2B",
  PREMIUM: "Premium",
};

export function formatProgramLabel(program: string): string {
  const known = PROGRAM_LABELS[program];
  if (known) return known;
  return program
    .toLowerCase()
    .split("_")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Relative elapsed time (e.g. "3h ago", "5d ago") computed deterministically from `nowIso`. */
export function formatRelativeAge(iso: string, nowIso: string): string {
  const target = Date.parse(iso);
  const now = Date.parse(nowIso);
  if (Number.isNaN(target) || Number.isNaN(now)) return "";
  const diff = Math.max(0, now - target);
  if (diff < MINUTE_MS) return "Just now";
  if (diff < HOUR_MS) return `${Math.floor(diff / MINUTE_MS)}m ago`;
  if (diff < DAY_MS) return `${Math.floor(diff / HOUR_MS)}h ago`;
  return `${Math.floor(diff / DAY_MS)}d ago`;
}

function escapeCsvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export interface OrderCsvRow {
  orderId: string;
  purchaseDate: string;
  itemsSummary: string;
  unitsLabel: string;
  total: string;
  status: string | null;
  channel: string;
  marketplace: string;
  trackingSummary: string;
  lastUpdated: string;
}

/** Builds an RFC-4180 CSV export string for the given orders. */
export function buildOrdersCsv(rows: OrderCsvRow[]): string {
  const headers = [
    "Order ID",
    "Purchase Date (IST)",
    "Product / Items",
    "Units",
    "Order Total",
    "Status",
    "Fulfilment",
    "Marketplace",
    "Tracking",
    "Last Updated (IST)",
  ];
  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.orderId,
        row.purchaseDate,
        row.itemsSummary,
        row.unitsLabel,
        row.total,
        row.status ?? "",
        row.channel,
        row.marketplace,
        row.trackingSummary,
        row.lastUpdated,
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }
  return lines.join("\n");
}
