import type { OrderDetail } from "@amazonxbaj/db";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatStoredAmount, formatText } from "@/lib/format";
import { NoRows, Section } from "./section";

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

export function ItemsSection({ order }: { order: OrderDetail }) {
  return (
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
                <TableCell className="text-right">{formatText(item.quantityFulfilled)}</TableCell>
                <TableCell className="text-right">{formatText(item.quantityUnfulfilled)}</TableCell>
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
  );
}
