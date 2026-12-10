import { listSkuCatalog, type SkuCatalogRow } from "@amazonxbaj/db";
import type { Metadata } from "next";
import { connection } from "next/server";
import { PageHeader } from "@/components/page-header";
import { RefreshButton } from "@/components/refresh-button";
import { SkuCostsTable, type SkuCostRowView } from "@/components/sku-costs-table";
import { Badge } from "@/components/ui/badge";
import { formatGstRateInput, formatPaiseInput } from "@/lib/finance-query";
import { formatDateTime } from "@/lib/format";
import type { SkuOverviewFilter } from "@/lib/sku-cost-status";
import { getDb } from "@/server/db";
import { requirePageSession, resolveActiveSellerAccount } from "@/server/session";

export const metadata: Metadata = { title: "SKU Cost Management · Amazon India Seller Dashboard" };

const VALID_FILTERS = new Set<SkuOverviewFilter>([
  "all",
  "not_set",
  "complete",
  "missing_cogs",
  "missing_packing",
  "incomplete",
]);
const VALID_PAGE_SIZES = new Set([25, 50, 100]);

/** Listing status exactly as returned: null (shown "Not available") when not in the listings. */
function listingStatus(row: SkuCatalogRow): string | null {
  if (!row.listing || row.listing.statuses === null) return null;
  return row.listing.statuses.length > 0 ? row.listing.statuses.join(", ") : "No status returned";
}

function toView(row: SkuCatalogRow): SkuCostRowView {
  return {
    sellerAccountId: row.sellerAccountId,
    sku: row.sku,
    asin: row.asin,
    title: row.title,
    titleReason: row.titleReason,
    listingStatus: listingStatus(row),
    listingStatuses: row.listing?.statuses ?? null,
    imageUrl: null,
    sources: [
      row.listing ? "Listings API" : null,
      row.inOrders ? "Orders API" : null,
      row.inFinances ? "Finances API" : null,
    ].filter((source): source is string => source !== null),
    flags: row.flags,
    cogsInput: formatPaiseInput(row.cogsMinor),
    packingInput: formatPaiseInput(row.packagingMinor),
    gstRateInput: formatGstRateInput(row.gstRateBp),
    gstMode: row.gstMode === "inclusive" || row.gstMode === "exclusive" ? row.gstMode : null,
    updatedAtIso: row.updatedAt ? row.updatedAt.toISOString() : null,
    updatedAtLabel: row.updatedAt ? `Saved ${formatDateTime(row.updatedAt.toISOString())}` : null,
  };
}

function latestCostUpdatedAt(rows: readonly SkuCatalogRow[]): Date | null {
  let latest: Date | null = null;
  for (const row of rows) {
    if (row.updatedAt && (!latest || row.updatedAt.getTime() > latest.getTime())) {
      latest = row.updatedAt;
    }
  }
  return latest;
}

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function SkuCostsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const params = searchParams ? await searchParams : {};
  const session = await requirePageSession();
  const db = getDb();
  const { activeAccount } = await resolveActiveSellerAccount(db, session);
  const { syncs, rows } = activeAccount
    ? await listSkuCatalog(db, activeAccount.id)
    : { syncs: [], rows: [] };

  const lastCostUpdate = latestCostUpdatedAt(rows);
  const rawFilter = firstParam(params.filter);
  const initialFilter: SkuOverviewFilter =
    rawFilter && VALID_FILTERS.has(rawFilter as SkuOverviewFilter)
      ? (rawFilter as SkuOverviewFilter)
      : "all";
  const initialQuery = firstParam(params.q) ?? "";
  const rawPage = Number(firstParam(params.page));
  const initialPage = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  const rawSize = Number(firstParam(params.size));
  const initialPageSize = VALID_PAGE_SIZES.has(rawSize) ? rawSize : 50;

  return (
    <>
      <PageHeader
        title="SKU Cost Management"
        description={
          <div className="space-y-1">
            <p>
              Manage per-SKU unit COGS, packing costs, and GST settings for order profitability
              calculations across SKUs discovered from Listings, Orders, and Finances. COGS,
              packing, and GST are seller-maintained inputs, not Amazon-reported cost values.
            </p>
            <ul className="flex flex-wrap gap-x-4 gap-y-0.5 text-caption text-muted-foreground">
              {syncs.map((sync) => (
                <li key={sync.sellerAccountId}>
                  {sync.sellerAccountName}: last successful listings sync{" "}
                  {sync.lastSuccessAt ? formatDateTime(sync.lastSuccessAt.toISOString()) : "never"}
                  {sync.lastError ? (
                    <span className="text-status-danger-fg">
                      {" "}
                      · most recent listings sync attempt failed (see worker logs)
                    </span>
                  ) : null}
                </li>
              ))}
              <li>
                Last cost update:{" "}
                {lastCostUpdate
                  ? formatDateTime(lastCostUpdate.toISOString())
                  : "No costs saved yet"}
              </li>
            </ul>
          </div>
        }
        actions={
          <>
            <Badge variant="neutral" className="h-touch px-3 text-body md:h-8">
              SKUs: {rows.length}
            </Badge>
            <RefreshButton />
          </>
        }
      />
      <SkuCostsTable
        rows={rows.map(toView)}
        initialFilter={initialFilter}
        initialQuery={initialQuery}
        initialPage={initialPage}
        initialPageSize={initialPageSize}
      />
    </>
  );
}
