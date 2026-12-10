import { parseGstRateInput, parseInrInput } from "@/lib/inr-input";

export type SkuConfigStatus =
  "complete" | "missing_cogs" | "missing_packing" | "missing_gst" | "incomplete" | "invalid";

export type SkuOverviewFilter =
  "all" | "not_set" | "complete" | "missing_cogs" | "missing_packing" | "incomplete";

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
  missing_gst: { label: "Missing GST configuration", tone: "warning" },
  incomplete: { label: "Incomplete", tone: "neutral" },
  invalid: { label: "Invalid configuration", tone: "danger" },
};

/**
 * Classifies a SKU's saved cost configuration into a mutually exclusive status.
 * Intentional zero values ("0.00" / "0") are treated as set, never missing.
 */
export function getSkuConfigStatus(input: SkuCostConfigInput): SkuConfigStatus {
  const cogs = parseInrInput(input.cogsInput, "COGS");
  const packing = parseInrInput(input.packingInput, "Packing");
  const gstRate = parseGstRateInput(input.gstRateInput);
  const gstModeValid =
    input.gstMode === null || input.gstMode === "inclusive" || input.gstMode === "exclusive";

  if (!cogs.ok || !packing.ok || !gstRate.ok || !gstModeValid) {
    return "invalid";
  }

  const hasCogs = cogs.minor !== null;
  const hasPacking = packing.minor !== null;
  const hasGst = gstRate.bp !== null && input.gstMode !== null;

  if (hasCogs && hasPacking && hasGst) {
    return "complete";
  }
  if (!hasCogs && hasPacking && hasGst) {
    return "missing_cogs";
  }
  if (hasCogs && !hasPacking && hasGst) {
    return "missing_packing";
  }
  if (hasCogs && hasPacking && !hasGst) {
    return "missing_gst";
  }
  return "incomplete";
}

export function getSkuStatusPresentation(input: SkuCostConfigInput): SkuStatusPresentation {
  const status = getSkuConfigStatus(input);
  return { status, ...STATUS_LABELS[status] };
}

export interface SkuOverviewCounts {
  total: number;
  complete: number;
  missingCogs: number;
  missingPacking: number;
  incomplete: number;
}

/**
 * Computes mutually exclusive overview counts across all SKUs:
 * complete + missingCogs + missingPacking + incomplete === total.
 */
export function computeSkuOverviewCounts(rows: readonly SkuCostConfigInput[]): SkuOverviewCounts {
  let complete = 0;
  let missingCogs = 0;
  let missingPacking = 0;
  let incomplete = 0;

  for (const row of rows) {
    const status = getSkuConfigStatus(row);
    switch (status) {
      case "complete":
        complete += 1;
        break;
      case "missing_cogs":
        missingCogs += 1;
        break;
      case "missing_packing":
        missingPacking += 1;
        break;
      case "missing_gst":
      case "incomplete":
      case "invalid":
        incomplete += 1;
        break;
    }
  }

  return {
    total: rows.length,
    complete,
    missingCogs,
    missingPacking,
    incomplete,
  };
}

export function matchesSkuOverviewFilter(
  input: SkuCostConfigInput,
  filter: SkuOverviewFilter,
): boolean {
  if (filter === "all") return true;
  const status = getSkuConfigStatus(input);
  switch (filter) {
    case "not_set":
      return status !== "complete";
    case "complete":
      return status === "complete";
    case "missing_cogs":
      return status === "missing_cogs";
    case "missing_packing":
      return status === "missing_packing";
    case "incomplete":
      return status === "missing_gst" || status === "incomplete" || status === "invalid";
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
