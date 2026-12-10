import { parseIstDay } from "@amazonxbaj/shared";

export type GstModeInput = "inclusive" | "exclusive";

/** Shown when fetch rejects (offline, server down) so the form never stays on "Saving…". */
export const NETWORK_ERROR = "Could not reach the server. Check your connection and try again.";

/** Today's cost for a SKU as the save API returns it (paise as strings). */
export interface SavedSkuCost {
  cogsMinor: string | null;
  packagingMinor: string | null;
  gstRateBp: number | null;
  gstMode: GstModeInput | null;
}

export interface SkuCostVersionItem {
  id: string;
  cogsMinor: string | null;
  packagingMinor: string | null;
  gstRateBp: number | null;
  gstMode: string | null;
  currency: string;
  effectiveFrom: string;
  createdAt: string;
}

export async function postSkuCost(payload: {
  sellerAccountId?: string;
  sku: string;
  cogs: string | null;
  packaging: string | null;
  gstRate?: string | null;
  gstMode?: GstModeInput | null;
  /** YYYY-MM-DD; absent = from now. */
  effectiveFrom?: string;
}): Promise<{ ok: true; current: SavedSkuCost } | { ok: false; error: string }> {
  let response: Response;
  try {
    response = await fetch("/api/sku-costs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
  const data = (await response.json().catch(() => null)) as
    ({ error?: string } & Partial<SavedSkuCost>) | null;
  if (!response.ok) {
    return { ok: false, error: data?.error ?? `Request failed (${response.status})` };
  }
  return {
    ok: true,
    current: {
      cogsMinor: data?.cogsMinor ?? null,
      packagingMinor: data?.packagingMinor ?? null,
      gstRateBp: data?.gstRateBp ?? null,
      gstMode: data?.gstMode ?? null,
    },
  };
}

export async function fetchSkuCostHistory(
  sku: string,
  sellerAccountId?: string,
): Promise<{ ok: true; versions: SkuCostVersionItem[] } | { ok: false; error: string }> {
  const params = new URLSearchParams({ sku });
  if (sellerAccountId) params.set("sellerAccountId", sellerAccountId);
  let response: Response;
  try {
    response = await fetch(`/api/sku-costs/history?${params.toString()}`);
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
  const data = (await response.json().catch(() => null)) as {
    error?: string;
    versions?: SkuCostVersionItem[];
  } | null;
  if (!response.ok) {
    return { ok: false, error: data?.error ?? `Request failed (${response.status})` };
  }
  return { ok: true, versions: data?.versions ?? [] };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Mirrors packages/db `costVersionsAt` for a YYYY-MM-DD (Asia/Kolkata) order purchase date:
 * picks the latest version effective on or before the end of that IST day, or the earliest
 * version if the order was purchased before the first saved version.
 */
export function resolveCostVersionForDay(
  versions: readonly SkuCostVersionItem[],
  istDay: string,
): SkuCostVersionItem | null {
  if (versions.length === 0) return null;
  let dayEndMs: number;
  try {
    dayEndMs = parseIstDay(istDay.trim()).getTime() + DAY_MS - 1;
  } catch {
    return null;
  }
  const chronological = [...versions].sort(
    (a, b) =>
      Date.parse(a.effectiveFrom) - Date.parse(b.effectiveFrom) ||
      Date.parse(a.createdAt) - Date.parse(b.createdAt),
  );
  let chosen = chronological[0] ?? null;
  for (const version of chronological) {
    if (Date.parse(version.effectiveFrom) <= dayEndMs) {
      chosen = version;
    }
  }
  return chosen;
}
