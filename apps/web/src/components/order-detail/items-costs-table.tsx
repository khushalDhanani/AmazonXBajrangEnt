"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { formatText } from "@/lib/format";
import { CopyTextButton } from "./copy-text-button";
import { ItemCostForm } from "./item-cost-form";
import { ItemReturnMark } from "./item-return-mark";
import type { ItemCostRow } from "./item-rows";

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
          className="rounded-lg border border-status-danger-border bg-status-danger-bg p-3 text-caption font-medium text-status-danger-fg"
        >
          {flagged === 1 ? "1 item" : `${flagged} items`}: SKU or ASIN differs between the Orders
          API and the Finances API. Profit is not calculated for {flagged === 1 ? "it" : "them"}.
        </p>
      ) : null}

      <div className="space-y-3">
        {rows.map((row) => {
          const flaggedRow = row.issue !== null;
          const open = editing === row.key;
          const formId = `costs-${row.key.replace(/[^a-zA-Z0-9_-]/g, "_")}`;

          return (
            <article
              key={row.key}
              className={`rounded-xl border p-4 space-y-3 ${
                flaggedRow ? "border-status-danger-border bg-status-danger-bg/40" : "bg-card"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <h3 className="text-body font-medium leading-snug text-foreground">
                    {row.title ?? (row.orderSku === null ? "Finances API only" : formatText(null))}
                  </h3>
                  {flaggedRow ? (
                    <p className="text-caption font-medium text-status-danger-fg">{row.issue}</p>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-muted-foreground">
                    <div className="flex items-center gap-1">
                      <span>ASIN:</span>
                      {row.orderAsin ? (
                        <CopyTextButton value={row.orderAsin} label={`ASIN ${row.orderAsin}`} />
                      ) : (
                        <span className="font-mono text-foreground">{formatText(null)}</span>
                      )}
                      {flaggedRow ? (
                        <span className="text-status-danger-fg">
                          Finances: {formatText(row.financeAsin)}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-1">
                      <span>SKU:</span>
                      {row.orderSku ? (
                        <CopyTextButton value={row.orderSku} label={`SKU ${row.orderSku}`} />
                      ) : (
                        <span className="font-mono text-foreground">{formatText(null)}</span>
                      )}
                      {flaggedRow ? (
                        <span className="text-status-danger-fg">
                          Finances: {formatText(row.financeSku)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="text-left sm:text-right space-y-0.5">
                  <div className="text-caption text-muted-foreground">Product profit</div>
                  <div className="text-lead font-semibold tabular-nums text-foreground">
                    {row.profit ?? (row.orderSku !== null ? "In row above" : "—")}
                  </div>
                </div>
              </div>

              <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-lg border bg-muted/20 p-3 text-caption sm:grid-cols-5">
                <div>
                  <dt className="text-muted-foreground">Quantity</dt>
                  <dd className="font-medium tabular-nums text-foreground">
                    {formatText(row.quantity)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Unit selling price</dt>
                  <dd className="font-medium font-mono tabular-nums text-foreground">
                    {row.unitPrice}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">COGS / unit</dt>
                  <dd className="font-medium font-mono tabular-nums text-foreground">{row.cogs}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Packing / unit</dt>
                  <dd className="font-medium font-mono tabular-nums text-foreground">
                    {row.packing}
                  </dd>
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <dt className="text-muted-foreground">GST</dt>
                  <dd className="font-medium text-foreground">
                    {row.gst}
                    {row.costNote ? (
                      <span className="block font-medium text-status-warning-fg">
                        {row.costNote}
                      </span>
                    ) : null}
                  </dd>
                </div>
              </dl>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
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
                      {open ? "Close editor" : "Edit costs"}
                    </Button>
                  ) : row.orderSku !== null ? (
                    <span className="text-caption text-muted-foreground">Same SKU as above</span>
                  ) : null}
                  {row.orderSku !== null ? (
                    <Link
                      href={`/sku-costs?q=${encodeURIComponent(row.orderSku)}`}
                      className="text-caption font-medium text-primary hover:underline"
                    >
                      View cost history
                    </Link>
                  ) : null}
                </div>
              </div>

              {row.returnState && row.orderSku !== null ? (
                <div className="border-t pt-3">
                  <ItemReturnMark
                    state={row.returnState}
                    sku={row.orderSku}
                    sellerAccountId={sellerAccountId}
                    amazonOrderId={amazonOrderId}
                  />
                </div>
              ) : null}

              {open && row.orderSku !== null ? (
                <div id={formId} className="rounded-lg border bg-muted/20 p-3.5">
                  <ItemCostForm
                    // Saved values changing elsewhere re-initialise the form.
                    key={`${row.cogsInput}|${row.packingInput}|${row.gstRateInput}|${row.gstMode ?? ""}`}
                    id={formId}
                    sku={row.orderSku}
                    sellerAccountId={sellerAccountId}
                    saved={row}
                    onCancel={() => setEditing(null)}
                  />
                </div>
              ) : null}
            </article>
          );
        })}
      </div>

      {orderLevelCharges !== null ? (
        <p className="text-caption text-muted-foreground">
          Order-level charges of <strong>{orderLevelCharges}</strong> have no SKU, so per-SKU profit
          excludes them. The order&rsquo;s profit above includes them.
        </p>
      ) : null}
    </div>
  );
}
