import { parseGstRateInput, parseInrInput } from "@/lib/inr-input";

export type SkuConfigStatus =
  "complete" | "missing_cogs" | "missing_packing" | "missing_gst" | "multiple_missing" | "invalid";

export type SkuOverviewFilter =
  | "all"
  | "complete"
  | "needs_attention"
  | "not_set"
  | "missing_cogs"
  | "missing_packing"
  | "missing_gst"
  | "multiple_missing"
  | "invalid";

export interface SkuCostConfigInput {
  cogsInput: string;
  packingInput: string;
  gstRateInput: string;
  gstMode: string | null;
}

export interface SkuStatusPresentation {
  status: SkuConfigStatus;
  label: string;
  tone: "success" | "warning" | "danger" | "neutral";
}

const STATUS_LABELS: Record<SkuConfigStatus, Omit<SkuStatusPresentation, "status">> = {
  complete: { label: "Complete", tone: "success" },
  missing_cogs: { label: "Missing COGS", tone: "danger" },
  missing_packing: { label: "Missing packing", tone: "warning" },
  missing_gst: { label: "Missing GST", tone: "warning" },
  multiple_missing: { label: "Multiple missing fields", tone: "neutral" },
  invalid: { label: "Invalid configuration", tone: "danger" },
};

interface ParsedConfigFlags {
  valid: boolean;
  hasCogs: boolean;
  hasPacking: boolean;
  hasGst: boolean;
}

function parseConfigFlags(input: SkuCostConfigInput): ParsedConfigFlags {
  const cogs = parseInrInput(input.cogsInput, "COGS");
  const packing = parseInrInput(input.packingInput, "Packing");
  const gstRate = parseGstRateInput(input.gstRateInput);
  const gstModeValid =
    input.gstMode === null || input.gstMode === "inclusive" || input.gstMode === "exclusive";

  if (!cogs.ok || !packing.ok || !gstRate.ok || !gstModeValid) {
    return { valid: false, hasCogs: false, hasPacking: false, hasGst: false };
  }

  return {
    valid: true,
    hasCogs: cogs.minor !== null,
    hasPacking: packing.minor !== null,
    hasGst: gstRate.bp !== null && input.gstMode !== null,
  };
}

/**
 * Classifies a SKU's saved cost configuration into one of 6 mutually exclusive statuses.
 * Intentional zero values ("0.00" / "0") are treated as set, never missing.
 */
export function getSkuConfigStatus(input: SkuCostConfigInput): SkuConfigStatus {
  const flags = parseConfigFlags(input);
  if (!flags.valid) return "invalid";

  const missingCount = Number(!flags.hasCogs) + Number(!flags.hasPacking) + Number(!flags.hasGst);

  if (missingCount === 0) return "complete";
  if (missingCount > 1) return "multiple_missing";
  if (!flags.hasCogs) return "missing_cogs";
  if (!flags.hasPacking) return "missing_packing";
  return "missing_gst";
}

export function getSkuStatusPresentation(input: SkuCostConfigInput): SkuStatusPresentation {
  const status = getSkuConfigStatus(input);
  return { status, ...STATUS_LABELS[status] };
}

export interface SkuOverviewCounts {
  total: number;
  complete: number;
  needsAttention: number;
  missingCogs: number;
  missingPacking: number;
}

/**
 * Computes operational summary counts:
 * - complete + needsAttention === total
 * - missingCogs counts every valid SKU with unset COGS (matches table rows)
 * - missingPacking counts every valid SKU with unset packing (matches table rows)
 */
export function computeSkuOverviewCounts(rows: readonly SkuCostConfigInput[]): SkuOverviewCounts {
  let complete = 0;
  let needsAttention = 0;
  let missingCogs = 0;
  let missingPacking = 0;

  for (const row of rows) {
    const flags = parseConfigFlags(row);
    if (!flags.valid) {
      needsAttention += 1;
      continue;
    }
    if (flags.hasCogs && flags.hasPacking && flags.hasGst) {
      complete += 1;
    } else {
      needsAttention += 1;
    }
    if (!flags.hasCogs) missingCogs += 1;
    if (!flags.hasPacking) missingPacking += 1;
  }

  return {
    total: rows.length,
    complete,
    needsAttention,
    missingCogs,
    missingPacking,
  };
}

export function matchesSkuOverviewFilter(
  input: SkuCostConfigInput,
  filter: SkuOverviewFilter,
): boolean {
  if (filter === "all") return true;
  const flags = parseConfigFlags(input);
  const status = getSkuConfigStatus(input);
  switch (filter) {
    case "complete":
      return status === "complete";
    case "needs_attention":
    case "not_set":
      return status !== "complete";
    case "missing_cogs":
      return flags.valid && !flags.hasCogs;
    case "missing_packing":
      return flags.valid && !flags.hasPacking;
    case "missing_gst":
      return status === "missing_gst";
    case "multiple_missing":
      return status === "multiple_missing";
    case "invalid":
      return status === "invalid";
  }
}

const LISTING_STATUS_LABELS: Record<string, string> = {
  BUYABLE: "Buyable",
  DISCOVERABLE: "Discoverable",
};

export interface ListingStatusPresentation {
  label: string;
  raw: string | null;
}

/**
 * Converts known SP-API listing status codes (BUYABLE, DISCOVERABLE) into readable labels while
 * preserving the original raw codes for secondary technical details.
 */
export function formatListingStatus(
  statuses: readonly string[] | null,
): ListingStatusPresentation | null {
  if (statuses === null) return null;
  if (statuses.length === 0) {
    return { label: "No status returned", raw: null };
  }
  const labels = statuses.map((s) => LISTING_STATUS_LABELS[s] ?? s);
  const raw = statuses.join(", ");
  const joined = labels.join(", ");
  return {
    label: joined,
    raw: joined === raw ? null : raw,
  };
}
