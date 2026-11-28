import { listSkuCostsCatalog } from "@amazonxbaj/db";
import type { Metadata } from "next";
import { connection } from "next/server";
import { PageHeader } from "@/components/page-header";
import { RefreshButton } from "@/components/refresh-button";
import { SkuCostsTable, type SkuCostRowView } from "@/components/sku-costs-table";
import { formatPaiseInput } from "@/lib/finance-query";
import { formatDateTime } from "@/lib/format";
import { getDb } from "@/server/db";

export const metadata: Metadata = { title: "SKU Costs · Amazon India Seller Dashboard" };

export default async function SkuCostsPage() {
  await connection();
  const catalog = await listSkuCostsCatalog(getDb());

  const rows: SkuCostRowView[] = catalog.rows.map((row) => ({
    sellerAccountId: row.sellerAccountId,
    sellerAccountName: row.sellerAccountName,
    sku: row.sku,
    asin: row.asin,
    title: row.title,
    cogsInput: formatPaiseInput(row.cogsMinor),
    packagingInput: formatPaiseInput(row.packagingMinor),
    updatedAtLabel: row.updatedAt ? formatDateTime(row.updatedAt.toISOString()) : null,
  }));

  return (
    <>
      <PageHeader
        title="SKU Costs"
        description="Your own COGS and packaging per SKU. Not Amazon data; never changed by syncs."
        actions={<RefreshButton />}
      />
      <SkuCostsTable rows={rows} accounts={catalog.accounts} />
    </>
  );
}
