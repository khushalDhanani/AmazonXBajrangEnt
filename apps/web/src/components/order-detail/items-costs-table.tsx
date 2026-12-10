"use client";

import { Fragment, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatText } from "@/lib/format";
import { ItemCostForm } from "./item-cost-form";
import { ItemReturnMark } from "./item-return-mark";
import type { ItemCostRow } from "./item-rows";

const COLUMNS = 10;

/** Orders API items with the seller's per-SKU costs, editable inline (one form per SKU). */
export function ItemsCostsTable({
  rows,
  sellerAccountId,
  amazonOrderId,
  orderLevelCharges,
}: {
  rows: ItemCostRow[];
  sellerAccountId: string;
  amazonOrderId: string;
  /** Formatted order-level charges excluded from per-SKU profit (multi-SKU orders), or null. */
  orderLevelCharges: string | null;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const flagged = rows.filter((row) => row.issue !== null).length;

  if (rows.length === 0) {
    return <p className="text-muted-foreground">No items stored for this order.</p>;
  }

  return (
    <div className="space-y-3">
      {flagged > 0 ? (
        <p
          role="alert"
          className="rounded-lg border border-status-danger-border bg-status-danger-bg p-2 text-caption font-medium text-status-danger-fg"
        >
          {flagged === 1 ? "1 item" : `${flagged} items`}: SKU or ASIN differs between the Orders
          API and the Finances API. Profit is not calculated for {flagged === 1 ? "it" : "them"}.
        </p>
      ) : null}
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Item</TableHead>
            <TableHead>ASIN</TableHead>
            <TableHead>SKU</TableHead>
            <TableHead className="text-right">Qty</TableHead>
            <TableHead className="text-right">Unit price</TableHead>
            <TableHead className="text-right">COGS / unit</TableHead>
            <TableHead className="text-right">Packing / unit</TableHead>
            <TableHead>GST</TableHead>
            <TableHead className="text-right">Profit</TableHead>
            <TableHead>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const flaggedRow = row.issue !== null;
            const open = editing === row.key;
            const formId = `costs-${row.key.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
            return (
              <Fragment key={row.key}>
                <TableRow className={flaggedRow ? "bg-status-danger-bg" : undefined}>
                  <TableCell className="max-w-72 min-w-40 whitespace-normal">
                    <span className="line-clamp-2" title={row.title ?? undefined}>
                      {row.title ??
                        (row.orderSku === null ? "Finances API only" : formatText(null))}
                    </span>
                    {flaggedRow ? (
                      <span className="block text-caption font-medium text-status-danger-fg">
                        {row.issue}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="font-mono">
                    {formatText(row.orderAsin)}
                    {flaggedRow ? (
                      <span className="block text-caption text-status-danger-fg">
                        Finances: {formatText(row.financeAsin)}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="font-mono">
                    {formatText(row.orderSku)}
                    {flaggedRow ? (
                      <span className="block text-caption text-status-danger-fg">
                        Finances: {formatText(row.financeSku)}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatText(row.quantity)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums whitespace-nowrap">
                    {row.unitPrice}
                  </TableCell>
                  <TableCell className="text-right tabular-nums whitespace-nowrap">
                    {row.cogs}
                  </TableCell>
                  <TableCell className="text-right tabular-nums whitespace-nowrap">
                    {row.packing}
                  </TableCell>
                  <TableCell>
                    {row.gst}
                    {row.costNote ? (
                      <span className="block text-caption font-medium text-status-warning-fg">
                        {row.costNote}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums whitespace-nowrap">
                    {row.profit ?? (row.orderSku !== null ? "In row above" : null)}
                  </TableCell>
                  <TableCell className="text-right">
                    {row.editsCosts && row.orderSku !== null ? (
                      <Button
                        type="button"
                        variant="outline"
                        className="h-touch md:h-8"
                        aria-expanded={open}
                        aria-controls={formId}
                        aria-label={`Edit costs for ${row.orderSku}`}
                        onClick={() => setEditing(open ? null : row.key)}
                      >
                        Edit costs
                      </Button>
                    ) : row.orderSku !== null ? (
                      <span className="text-caption text-muted-foreground">Same SKU as above</span>
                    ) : null}
                  </TableCell>
                </TableRow>
                {row.returnState && row.orderSku !== null ? (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={COLUMNS} className="whitespace-normal">
                      <ItemReturnMark
                        state={row.returnState}
                        sku={row.orderSku}
                        sellerAccountId={sellerAccountId}
                        amazonOrderId={amazonOrderId}
                      />
                    </TableCell>
                  </TableRow>
                ) : null}
                {open && row.orderSku !== null ? (
                  <TableRow id={formId} className="hover:bg-transparent">
                    <TableCell colSpan={COLUMNS} className="whitespace-normal">
                      <ItemCostForm
                        // Saved values changing elsewhere re-initialise the form.
                        key={`${row.cogsInput}|${row.packingInput}|${row.gstRateInput}|${row.gstMode ?? ""}`}
                        id={formId}
                        sku={row.orderSku}
                        sellerAccountId={sellerAccountId}
                        saved={row}
                      />
                    </TableCell>
                  </TableRow>
                ) : null}
              </Fragment>
            );
          })}
        </TableBody>
      </Table>
      {orderLevelCharges !== null ? (
        <p className="text-caption">
          Order-level charges of <strong>{orderLevelCharges}</strong> have no SKU, so per-SKU profit
          excludes them. The order&rsquo;s profit above includes them.
        </p>
      ) : null}
      <p className="text-caption text-muted-foreground">
        Costs are your own inputs, saved once per SKU. The table shows the costs in force when this
        order was bought; a save applies to orders bought from then on. Everything else is Amazon
        data.
      </p>
    </div>
  );
}
