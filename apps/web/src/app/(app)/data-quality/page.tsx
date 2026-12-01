import { type DataQualityGroup, listOrdersWithoutProfit } from "@amazonxbaj/db";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { RefreshButton } from "@/components/refresh-button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PROFIT_UNAVAILABLE_LABELS } from "@/lib/finance-query";
import { formatDateTime, NOT_AVAILABLE } from "@/lib/format";
import { getDb } from "@/server/db";
import { requirePageSession, resolveActiveSellerAccount } from "@/server/session";

export const metadata: Metadata = { title: "Data quality · Amazon India Seller Dashboard" };

const SKU_COSTS = { href: "/sku-costs", label: "Set it on SKU Costs" };
const RELEASE_NOTE = "Clears when Amazon posts or releases the funds; nothing to do.";

/** Groups in the order the profit reason is chosen, with where each one is fixed. */
const GROUPS: readonly {
  group: DataQualityGroup;
  label: string;
  fix?: { href: string; label: string };
  note?: string;
}[] = [
  { group: "cogs_not_set", label: PROFIT_UNAVAILABLE_LABELS.cogs_not_set, fix: SKU_COSTS },
  { group: "packing_not_set", label: PROFIT_UNAVAILABLE_LABELS.packing_not_set, fix: SKU_COSTS },
  { group: "gst_rate_not_set", label: PROFIT_UNAVAILABLE_LABELS.gst_rate_not_set, fix: SKU_COSTS },
  { group: "gst_mode_not_set", label: PROFIT_UNAVAILABLE_LABELS.gst_mode_not_set, fix: SKU_COSTS },
  { group: "missing_item_data", label: PROFIT_UNAVAILABLE_LABELS.missing_item_data },
  {
    group: "sku_mismatch",
    label: PROFIT_UNAVAILABLE_LABELS.sku_mismatch,
    note: "Open the order to compare the Orders and Finances SKU/ASIN.",
  },
  {
    group: "return_unmarked",
    label: "Waiting for return mark",
    fix: { href: "/returns-to-mark", label: "Mark them on Returns to mark" },
    note: "Orders in other groups can also wait for a mark; Returns to mark lists them all.",
  },
  { group: "tax_lines_missing", label: PROFIT_UNAVAILABLE_LABELS.tax_lines_missing },
  { group: "currency_mismatch", label: PROFIT_UNAVAILABLE_LABELS.currency_mismatch },
  { group: "finance_unavailable", label: PROFIT_UNAVAILABLE_LABELS.finance_unavailable },
  { group: "pending", label: PROFIT_UNAVAILABLE_LABELS.pending, note: RELEASE_NOTE },
  {
    group: "deferred_no_estimate",
    label: "Deferred, no estimate",
    note: "Open the order to see which input the estimate is missing.",
  },
  { group: "deferred_estimate", label: "Deferred, estimate shown", note: RELEASE_NOTE },
  {
    group: "not_applicable",
    label: "Cancelled, no transactions",
    note: "No profit applies; nothing to do.",
  },
];

export default async function DataQualityPage() {
  await connection();
  const session = await requirePageSession();
  const db = getDb();
  const { activeAccount } = await resolveActiveSellerAccount(db, session);
  const orders = activeAccount ? await listOrdersWithoutProfit(db, activeAccount.id) : [];
  const groups = GROUPS.map((group) => ({
    ...group,
    orders: orders.filter((order) => order.group === group.group),
  })).filter((group) => group.orders.length > 0);

  return (
    <>
      <PageHeader
        title="Data quality"
        description="Orders with no profit figure, grouped by the reason the order page shows. Each order appears in one group."
        actions={<RefreshButton />}
      />
      {groups.length === 0 ? (
        <EmptyState
          title="Every order has a profit figure"
          description="Orders appear here while their profit waits for costs, a return mark or Amazon's funds."
        />
      ) : (
        <div className="space-y-6">
          {groups.map(({ group, label, fix, note, orders: rows }) => (
            <section key={group} aria-labelledby={`dq-${group}`} className="space-y-2">
              <h2 id={`dq-${group}`} className="flex items-center gap-2 text-title font-semibold">
                {label}
                <Badge variant="neutral">{rows.length} order(s)</Badge>
              </h2>
              {note || fix ? (
                <p className="text-body text-muted-foreground">
                  {note}
                  {note && fix ? " " : null}
                  {fix ? (
                    <Link href={fix.href} className="font-medium text-foreground underline">
                      {fix.label}
                    </Link>
                  ) : null}
                </p>
              ) : null}
              <Table containerClassName="overflow-auto rounded-xl border bg-card shadow-xs">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Order</TableHead>
                    <TableHead>Purchased</TableHead>
                    <TableHead>SKU</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((order) => (
                    <TableRow key={order.id}>
                      <TableCell className="font-mono">
                        <Link
                          href={`/orders/${order.id}`}
                          className="underline-offset-2 hover:underline"
                        >
                          {order.amazonOrderId}
                        </Link>
                      </TableCell>
                      <TableCell>{formatDateTime(order.createdTime.toISOString())}</TableCell>
                      <TableCell className="font-mono">
                        {order.skus.length > 0 ? order.skus.join(", ") : NOT_AVAILABLE}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
