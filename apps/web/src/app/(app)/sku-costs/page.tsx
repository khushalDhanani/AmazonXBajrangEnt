import { listSkuCatalog, type SkuCatalogRow } from "@amazonxbaj/db";
import type { Metadata } from "next";
import { connection } from "next/server";
import { PageHeader } from "@/components/page-header";
import { RefreshButton } from "@/components/refresh-button";
import { SkuCostsTable, type SkuCostRowView } from "@/components/sku-costs-table";
import { formatGstRateInput, formatPaiseInput } from "@/lib/finance-query";
import { formatDateTime } from "@/lib/format";
import { getDb } from "@/server/db";
import { requirePageSession, resolveActiveSellerAccount } from "@/server/session";

export const metadata: Metadata = { title: "SKU Costs · Amazon India Seller Dashboard" };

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
    updatedAtLabel: row.updatedAt ? `Saved ${formatDateTime(row.updatedAt.toISOString())}` : null,
  };
}

export default async function SkuCostsPage() {
  await connection();
  const session = await requirePageSession();
  const db = getDb();
  const { activeAccount } = await resolveActiveSellerAccount(db, session);
  const { syncs, rows } = activeAccount
    ? await listSkuCatalog(db, activeAccount.id)
    : { syncs: [], rows: [] };

  return (
    <>
      <PageHeader
        title="SKU Costs"
        description={
          <ul className="space-y-0.5">
            <li>
              SKUs from the Listings Items API, plus any SKU seen in Orders or Finances. COGS,
              packing and GST are your own inputs, not Amazon data.
            </li>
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
          </ul>
        }
        actions={<RefreshButton />}
      />
      <SkuCostsTable rows={rows.map(toView)} />
    </>
  );
}
