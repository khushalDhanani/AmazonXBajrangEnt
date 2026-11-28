import {
  getOrderDetail,
  getOrderFinanceDetail,
  type FinTransactionWithBreakdowns,
  type OrderDetail,
  type OrderProfit,
  type TransactionReconciliation,
} from "@amazonxbaj/db";
import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { PageHeader } from "@/components/page-header";
import { RefreshButton } from "@/components/refresh-button";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { OrderCostsPanel } from "@/components/order-costs-panel";
import {
  formatGstRateInput,
  formatPaiseInput,
  PROFIT_UNAVAILABLE_LABELS,
} from "@/lib/finance-query";
import { formatDateTime, formatStoredAmount, formatText } from "@/lib/format";
import { getDb } from "@/server/db";
import { requirePageSession, resolveActiveSellerAccount } from "@/server/session";

export const metadata: Metadata = { title: "Order · Amazon India Seller Dashboard" };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Program values that replace the v0 IsPrime / IsBusinessOrder flags (Orders API migration guide). */
const PROGRAM_FLAGS = [
  { label: "Prime order", program: "PRIME" },
  { label: "Business order", program: "AMAZON_BUSINESS" },
] as const;

function formatStoredDateTime(value: Date | null): string {
  return value === null ? formatText(null) : formatDateTime(value.toISOString());
}

function Section({
  title,
  className,
  children,
}: {
  title: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Card size="sm" className={className}>
      <CardHeader>
        <CardTitle className="text-lead">{title}</CardTitle>
      </CardHeader>
      <CardContent className="text-body">{children}</CardContent>
    </Card>
  );
}

function Fields({ entries }: { entries: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
      {entries.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-medium break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function NoRows({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground">{children}</p>;
}

function itemLabel(order: OrderDetail, orderItemId: string | null): string {
  if (orderItemId === null) {
    return "Order";
  }
  return order.items.find((item) => item.id === orderItemId)?.amazonOrderItemId ?? orderItemId;
}

/** The item's TAX proceeds lines as Amazon reported them (one per subtype, never summed). */
function itemTax(order: OrderDetail, itemId: string): string {
  const lines = order.proceedsLines.filter(
    (line) => line.orderItemId === itemId && line.type === "TAX",
  );
  if (lines.length === 0) return formatText(null);
  return lines
    .map((line) => {
      const amount = formatStoredAmount(line.amountMinor, line.currency);
      return line.subtype ? `${line.subtype} ${amount}` : amount;
    })
    .join("; ");
}

type BreakdownLine = FinTransactionWithBreakdowns["breakdownLines"][number];

function LineTree({
  lines,
  childrenOf,
}: {
  lines: readonly BreakdownLine[];
  childrenOf: ReadonlyMap<string, BreakdownLine[]>;
}) {
  return (
    <ul className="space-y-1 border-l pl-3">
      {lines.map((line) => {
        const children = childrenOf.get(line.id) ?? [];
        return (
          <li key={line.id}>
            <div className="flex justify-between gap-3">
              <span className="font-mono text-caption break-all">{line.breakdownType}</span>
              <span className="font-medium whitespace-nowrap">
                {formatStoredAmount(line.amountMinor, line.currency)}
              </span>
            </div>
            {children.length > 0 ? <LineTree lines={children} childrenOf={childrenOf} /> : null}
          </li>
        );
      })}
    </ul>
  );
}

function Difference({ value, currency }: { value: bigint | null; currency: string }) {
  return (
    <span className={value !== null && value !== 0n ? "font-semibold text-status-danger-fg" : ""}>
      {formatStoredAmount(value, currency)}
    </span>
  );
}

/** Every breakdown line of one transaction, nested as Amazon returned it. No SKU is shown. */
function TransactionLines({
  tx,
  reconciliation,
}: {
  tx: FinTransactionWithBreakdowns;
  reconciliation: TransactionReconciliation | undefined;
}) {
  const childrenOf = new Map<string, BreakdownLine[]>();
  for (const line of tx.breakdownLines) {
    if (line.parentId === null) continue;
    const list = childrenOf.get(line.parentId);
    if (list) list.push(line);
    else childrenOf.set(line.parentId, [line]);
  }
  const roots = tx.breakdownLines.filter((line) => line.parentId === null);
  const summaryRoots = roots.filter((line) => line.path.startsWith("breakdowns/"));
  const itemGroups = new Map<string, BreakdownLine[]>();
  for (const line of roots) {
    const match = /^items\/(\d+)\//.exec(line.path);
    if (!match?.[1]) continue;
    const list = itemGroups.get(match[1]);
    if (list) list.push(line);
    else itemGroups.set(match[1], [line]);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">
          {tx.transactionType} · {formatText(tx.transactionStatus)}
          {tx.transactionStatus === "DEFERRED_RELEASED" ? " (superseded)" : ""}
        </p>
        <p className="font-semibold">
          Amazon total {formatStoredAmount(tx.totalAmountMinor, tx.currency)}
        </p>
      </div>
      <p className="text-caption text-muted-foreground">
        {formatStoredDateTime(tx.postedDate)} ·{" "}
        <span className="font-mono">{tx.transactionId}</span>
        {tx.description ? ` · ${tx.description}` : ""}
      </p>
      {summaryRoots.length > 0 ? (
        <div>
          <p className="text-caption font-medium text-muted-foreground">Transaction breakdowns</p>
          <LineTree lines={summaryRoots} childrenOf={childrenOf} />
        </div>
      ) : null}
      {[...itemGroups.entries()].map(([index, lines]) => (
        <div key={index}>
          <p className="text-caption font-medium text-muted-foreground">
            Item {Number(index) + 1} breakdowns
          </p>
          <LineTree lines={lines} childrenOf={childrenOf} />
        </div>
      ))}
      {roots.length === 0 ? <NoRows>Amazon returned no breakdown lines.</NoRows> : null}
      {reconciliation ? (
        <dl className="grid gap-1 border-t pt-2 text-caption">
          <div className="flex justify-between gap-3">
            <dt>Reconciliation: transaction breakdowns − Amazon total</dt>
            <dd>
              <Difference value={reconciliation.summaryDifferenceMinor} currency={tx.currency} />
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt>Reconciliation: item breakdowns − Amazon total</dt>
            <dd>
              <Difference value={reconciliation.itemDifferenceMinor} currency={tx.currency} />
            </dd>
          </div>
        </dl>
      ) : null}
    </div>
  );
}

function ProfitCell({ value, profit }: { value: bigint | null; profit: OrderProfit }) {
  return <>{formatStoredAmount(value, value === null ? null : (profit.currency ?? "INR"))}</>;
}

/** Amazon net (Finances API) − COGS − packing − GST, per SKU and in total, every term shown. */
function ProfitTable({
  profit,
  transactions,
}: {
  profit: OrderProfit;
  transactions: readonly FinTransactionWithBreakdowns[];
}) {
  if (profit.skus.length === 0) {
    return <NoRows>No items stored for this order.</NoRows>;
  }
  return (
    <div className="space-y-3">
      {transactions.length > 0 ? (
        <dl className="grid gap-1">
          {profit.netByTransactionType.map((row) => (
            <div key={row.breakdownType} className="flex justify-between gap-3">
              <dt>Amazon net: {row.breakdownType}</dt>
              <dd className="font-medium">{formatStoredAmount(row.amountMinor, row.currency)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>SKU</TableHead>
            <TableHead className="text-right">Qty</TableHead>
            <TableHead className="text-right">Amazon net</TableHead>
            <TableHead className="text-right">COGS</TableHead>
            <TableHead className="text-right">Packing</TableHead>
            <TableHead className="text-right">GST</TableHead>
            <TableHead className="text-right">Profit</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {profit.skus.map((row, index) => (
            <TableRow key={`${row.sku ?? "none"}-${index}`}>
              <TableCell className="font-mono">{formatText(row.sku)}</TableCell>
              <TableCell className="text-right">{formatText(row.quantity)}</TableCell>
              <TableCell className="text-right">
                <ProfitCell value={row.amazonNetMinor} profit={profit} />
              </TableCell>
              <TableCell className="text-right">
                <ProfitCell value={row.cogsMinor} profit={profit} />
                {row.returnTreatment === "recovered" ? (
                  <span className="block text-caption text-muted-foreground">Recovered</span>
                ) : null}
              </TableCell>
              <TableCell className="text-right">
                <ProfitCell value={row.packingMinor} profit={profit} />
              </TableCell>
              <TableCell className="text-right">
                <ProfitCell value={row.gstMinor} profit={profit} />
                {row.gstMode !== null && row.gstRateBp !== null ? (
                  <span className="block text-caption text-muted-foreground">
                    {formatGstRateInput(row.gstRateBp)}% {row.gstMode}
                    {row.gstIncludedMinor !== null
                      ? `, ${formatStoredAmount(row.gstIncludedMinor, "INR")} included in cost`
                      : ""}
                  </span>
                ) : null}
              </TableCell>
              <TableCell className="text-right font-semibold">
                {row.reason === null ? (
                  <ProfitCell value={row.profitMinor} profit={profit} />
                ) : (
                  <span className="font-normal text-muted-foreground">
                    {PROFIT_UNAVAILABLE_LABELS[row.reason]}
                  </span>
                )}
              </TableCell>
            </TableRow>
          ))}
          {profit.unattributedNetMinor !== null ? (
            <TableRow>
              <TableCell colSpan={2}>Amazon lines not linked to a SKU</TableCell>
              <TableCell className="text-right">
                <ProfitCell value={profit.unattributedNetMinor} profit={profit} />
              </TableCell>
              <TableCell colSpan={4} />
            </TableRow>
          ) : null}
          <TableRow className="font-semibold">
            <TableCell colSpan={2}>All SKUs</TableCell>
            <TableCell className="text-right">
              <ProfitCell value={profit.amazonNetMinor} profit={profit} />
            </TableCell>
            <TableCell className="text-right">
              <ProfitCell value={profit.totalCogsMinor} profit={profit} />
            </TableCell>
            <TableCell className="text-right">
              <ProfitCell value={profit.totalPackingMinor} profit={profit} />
            </TableCell>
            <TableCell className="text-right">
              <ProfitCell value={profit.totalGstMinor} profit={profit} />
            </TableCell>
            <TableCell className="text-right">
              {profit.reason === null ? (
                <ProfitCell value={profit.totalProfitMinor} profit={profit} />
              ) : (
                <span className="font-normal text-muted-foreground">
                  {PROFIT_UNAVAILABLE_LABELS[profit.reason]}
                </span>
              )}
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
      <p className="text-caption text-muted-foreground">
        The all-SKUs profit uses Amazon&rsquo;s transaction totals (Finances API). COGS, packing and
        GST are your own inputs, not Amazon data.
      </p>
    </div>
  );
}

export default async function OrderDetailPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const { orderId } = await params;
  if (!UUID_PATTERN.test(orderId)) {
    notFound();
  }

  await connection();
  const session = await requirePageSession();
  const db = getDb();
  const { activeAccount } = await resolveActiveSellerAccount(db, session);
  if (!activeAccount) {
    notFound();
  }
  const order = await getOrderDetail(db, orderId, activeAccount.id);
  if (!order) {
    notFound();
  }

  const finance = await getOrderFinanceDetail(
    db,
    order.sellerAccountId,
    order.amazonOrderId,
    order.items,
    order.fulfillmentStatus,
  );
  const programs = order.programs ?? [];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button asChild variant="ghost" className="h-touch md:h-8">
          <Link href="/orders">
            <ArrowLeft aria-hidden="true" />
            Orders
          </Link>
        </Button>
        <RefreshButton />
      </div>

      <PageHeader
        title={<span className="font-mono">{order.amazonOrderId}</span>}
        actions={
          order.displayStatus ? (
            <StatusBadge kind="order" status={order.displayStatus} />
          ) : undefined
        }
      />

      <div className="grid gap-gutter md:grid-cols-2 xl:grid-cols-4">
        <Section title="Summary" className="md:col-span-2">
          <Fields
            entries={[
              ["Purchase date", formatStoredDateTime(order.createdTime)],
              ["Last updated", formatStoredDateTime(order.lastUpdatedTime)],
              ["Seller order ID", formatText(order.sellerOrderId)],
              ["Marketplace", formatText(order.marketplaceId)],
              [
                "Amazon status (as synced)",
                order.fulfillmentStatus ? (
                  <StatusBadge kind="order" status={order.fulfillmentStatus} />
                ) : (
                  formatText(null)
                ),
              ],
              ["Channel", formatText(order.fulfilledBy)],
              ["Service level", formatText(order.serviceLevel)],
              ["Ship by (latest)", formatStoredDateTime(order.shipByLatest)],
              ["Deliver by (latest)", formatStoredDateTime(order.deliverByLatest)],
              ["Order total", formatStoredAmount(order.grandTotalMinor, order.currency)],
              ["Last saved by sync", formatStoredDateTime(order.updatedAt)],
            ]}
          />
        </Section>

        <Section title="Programs and flags">
          <div className="space-y-2">
            <Fields
              entries={PROGRAM_FLAGS.map(({ label, program }) => [
                label,
                programs.includes(program) ? "Yes" : "No",
              ])}
            />
            {programs.length === 0 ? (
              <NoRows>No programs.</NoRows>
            ) : (
              <div className="flex flex-wrap gap-1">
                {programs.map((program) => (
                  <Badge key={program} variant="outline">
                    {program}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        </Section>

        <Section title="Buyer and shipping address">
          <NoRows>
            Not available: this dashboard never requests buyer or recipient data (includedData BUYER
            and RECIPIENT), so nothing is stored or shown.
          </NoRows>
        </Section>

        <Section title="Items" className="md:col-span-2 xl:col-span-4">
          {order.items.length === 0 ? (
            <NoRows>No items stored for this order.</NoRows>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>SKU</TableHead>
                  <TableHead>ASIN</TableHead>
                  <TableHead>Title</TableHead>
                  <TableHead className="text-right">Qty ordered</TableHead>
                  <TableHead className="text-right">Fulfilled</TableHead>
                  <TableHead className="text-right">Unfulfilled</TableHead>
                  <TableHead className="text-right">Unit price</TableHead>
                  <TableHead className="text-right">Tax (proceeds)</TableHead>
                  <TableHead className="text-right">Proceeds total</TableHead>
                  <TableHead>Order item ID</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {order.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="font-mono">{formatText(item.sku)}</TableCell>
                    <TableCell className="font-mono">{formatText(item.asin)}</TableCell>
                    <TableCell className="max-w-96 truncate" title={item.title ?? undefined}>
                      {formatText(item.title)}
                    </TableCell>
                    <TableCell className="text-right">{formatText(item.quantityOrdered)}</TableCell>
                    <TableCell className="text-right">
                      {formatText(item.quantityFulfilled)}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatText(item.quantityUnfulfilled)}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatStoredAmount(item.unitPriceMinor, item.currency)}
                    </TableCell>
                    <TableCell className="text-right">{itemTax(order, item.id)}</TableCell>
                    <TableCell className="text-right">
                      {formatStoredAmount(item.proceedsTotalMinor, item.currency)}
                    </TableCell>
                    <TableCell className="font-mono">{item.amazonOrderItemId}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>

        <Section title="Proceeds (as reported by Amazon)" className="md:col-span-2">
          {order.proceedsLines.length === 0 ? (
            <NoRows>No proceeds breakdown stored for this order.</NoRows>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Applies to</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Subtype</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {order.proceedsLines.map((line) => (
                  <TableRow key={line.id}>
                    <TableCell className="font-mono">
                      {itemLabel(order, line.orderItemId)}
                    </TableCell>
                    <TableCell>{line.type}</TableCell>
                    <TableCell>{formatText(line.subtype)}</TableCell>
                    <TableCell className="text-right">
                      {formatStoredAmount(line.amountMinor, line.currency)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>

        <Section title="Returns (from returns reports)" className="md:col-span-2 xl:col-span-4">
          {order.returns.length === 0 ? (
            <NoRows>No returns recorded for this order.</NoRows>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Return date</TableHead>
                  <TableHead>SKU</TableHead>
                  <TableHead>ASIN</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>RMA ID</TableHead>
                  <TableHead>Return event</TableHead>
                  <TableHead className="text-right">Refunded</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {order.returns.map((ret) => (
                  <TableRow key={ret.id}>
                    <TableCell>{formatStoredDateTime(ret.returnDate)}</TableCell>
                    <TableCell className="font-mono">{ret.sku}</TableCell>
                    <TableCell className="font-mono">{formatText(ret.asin)}</TableCell>
                    <TableCell className="text-right">{formatText(ret.quantity)}</TableCell>
                    <TableCell>{formatText(ret.reason)}</TableCell>
                    <TableCell>{formatText(ret.status)}</TableCell>
                    <TableCell>{ret.fulfillmentType}</TableCell>
                    <TableCell className="font-mono">{formatText(ret.rmaId)}</TableCell>
                    <TableCell className="font-mono">{ret.returnEventId}</TableCell>
                    <TableCell className="text-right">
                      {formatStoredAmount(ret.refundAmountMinor, ret.currency)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>

        <Section title="Packages and tracking" className="md:col-span-2">
          {order.packages.length === 0 ? (
            <NoRows>No packages stored for this order.</NoRows>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Package</TableHead>
                  <TableHead>Carrier</TableHead>
                  <TableHead>Tracking number</TableHead>
                  <TableHead>Service</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Detailed status</TableHead>
                  <TableHead>Shipped</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {order.packages.map((pkg) => (
                  <TableRow key={pkg.id}>
                    <TableCell className="font-mono">{pkg.packageReferenceId}</TableCell>
                    <TableCell>{formatText(pkg.carrier)}</TableCell>
                    <TableCell className="font-mono">{formatText(pkg.trackingNumber)}</TableCell>
                    <TableCell>{formatText(pkg.shippingService)}</TableCell>
                    <TableCell>
                      {pkg.status ? (
                        <StatusBadge kind="package" status={pkg.status} />
                      ) : (
                        formatText(null)
                      )}
                    </TableCell>
                    <TableCell>{formatText(pkg.detailedStatus)}</TableCell>
                    <TableCell>{formatStoredDateTime(pkg.shipTime)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Section>

        <div className="grid gap-gutter md:col-span-2 xl:col-span-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="min-w-0 space-y-gutter">
            <section aria-label="Finances">
              <Section title="Finances (Finances API v2024-06-19)">
                {finance.transactions.length === 0 ? (
                  <NoRows>
                    No financial transactions posted yet (Amazon Finances data can lag up to 48
                    hours).
                  </NoRows>
                ) : (
                  <div className="space-y-4">
                    <Fields
                      entries={[
                        [
                          "Product charges",
                          formatStoredAmount(
                            finance.summary.productChargesMinor,
                            finance.summary.currency,
                          ),
                        ],
                        [
                          "Tax collected",
                          formatStoredAmount(finance.summary.taxMinor, finance.summary.currency),
                        ],
                        [
                          "TCS",
                          formatStoredAmount(finance.summary.tcsMinor, finance.summary.currency),
                        ],
                        [
                          "Amazon fees",
                          formatStoredAmount(
                            finance.summary.amazonFeesMinor,
                            finance.summary.currency,
                          ),
                        ],
                        [
                          "Promotions",
                          formatStoredAmount(
                            finance.summary.promoRebatesMinor,
                            finance.summary.currency,
                          ),
                        ],
                        [
                          "Other / unclassified",
                          formatStoredAmount(
                            finance.summary.otherChargesMinor,
                            finance.summary.currency,
                          ),
                        ],
                        [
                          "Net (Amazon transaction totals)",
                          formatStoredAmount(
                            finance.summary.netSettlementMinor,
                            finance.summary.currency,
                          ),
                        ],
                      ]}
                    />

                    {finance.summary.otherLines.length > 0 ? (
                      <div className="rounded-lg border bg-muted/30 p-3">
                        <p className="text-caption font-medium text-muted-foreground">
                          Other / unclassified breakdown
                        </p>
                        <dl className="mt-1.5 space-y-1">
                          {finance.summary.otherLines.map((line) => (
                            <div key={line.breakdownType} className="flex justify-between gap-2">
                              <dt className="font-mono text-caption">{line.breakdownType}</dt>
                              <dd className="font-medium">
                                {formatStoredAmount(line.amountMinor, line.currency)}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      </div>
                    ) : null}

                    <ul className="space-y-3">
                      {finance.transactions.map((tx, index) => (
                        <li key={tx.id} className="rounded-lg border p-3">
                          <TransactionLines
                            tx={tx}
                            reconciliation={finance.reconciliations[index]}
                          />
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Section>
            </section>

            <section aria-label="Profit">
              <Section title="Profit (Amazon net minus your costs)">
                <ProfitTable profit={finance.profit} transactions={finance.transactions} />
              </Section>
            </section>
          </div>

          <aside aria-label="Items and your costs" className="min-w-0">
            <OrderCostsPanel
              sellerAccountId={order.sellerAccountId}
              amazonOrderId={order.amazonOrderId}
              isReturned={finance.profit.isReturned}
              returnTreatment={finance.profit.returnTreatment}
              items={finance.profit.productChecks.map((check, index) => {
                // Checks list the Orders API items first, in order, then Finances-only products.
                const item = order.items[index];
                const cost =
                  check.orderSku === null ? undefined : finance.skuCosts.get(check.orderSku);
                return {
                  key: `${index}-${check.orderSku ?? check.financeSku ?? "none"}`,
                  ...check,
                  title: item?.title ?? null,
                  quantity: item?.quantityOrdered ?? null,
                  cogsInput: formatPaiseInput(cost?.cogsMinor ?? null),
                  packingInput: formatPaiseInput(cost?.packagingMinor ?? null),
                  gstRateInput: formatGstRateInput(cost?.gstRateBp ?? null),
                  gstMode:
                    cost?.gstMode === "inclusive" || cost?.gstMode === "exclusive"
                      ? cost.gstMode
                      : null,
                };
              })}
            />
          </aside>
        </div>

        <Section title="Raw SP-API payload" className="md:col-span-2 xl:col-span-4">
          {order.rawPayload === null ? (
            <NoRows>No raw payload stored for this order.</NoRows>
          ) : (
            <details className="group">
              <summary className="cursor-pointer rounded-sm font-medium text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                Show raw JSON (saved {formatStoredDateTime(order.rawPayload.fetchedAt)}, buyer data
                removed)
              </summary>
              <pre className="mt-2 max-h-96 overflow-auto rounded-md bg-muted p-3 font-mono text-caption">
                {JSON.stringify(order.rawPayload.payload, null, 2)}
              </pre>
            </details>
          )}
        </Section>
      </div>
    </>
  );
}
