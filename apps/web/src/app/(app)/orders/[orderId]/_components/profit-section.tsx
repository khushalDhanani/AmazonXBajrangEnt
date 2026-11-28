import type { FinTransactionWithBreakdowns, OrderProfit } from "@amazonxbaj/db";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatGstRateInput, PROFIT_UNAVAILABLE_LABELS } from "@/lib/finance-query";
import { formatStoredAmount, formatText } from "@/lib/format";
import { NoRows, Section } from "./section";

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

export function ProfitSection({
  profit,
  transactions,
}: {
  profit: OrderProfit;
  transactions: readonly FinTransactionWithBreakdowns[];
}) {
  return (
    <Section title="Profit (Amazon net minus your costs)">
      <ProfitTable profit={profit} transactions={transactions} />
    </Section>
  );
}
