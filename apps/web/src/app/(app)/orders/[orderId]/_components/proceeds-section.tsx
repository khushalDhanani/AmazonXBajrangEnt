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

function itemLabel(order: OrderDetail, orderItemId: string | null): string {
  if (orderItemId === null) {
    return "Order";
  }
  return order.items.find((item) => item.id === orderItemId)?.amazonOrderItemId ?? orderItemId;
}

export function ProceedsSection({ order }: { order: OrderDetail }) {
  return (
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
                <TableCell className="font-mono">{itemLabel(order, line.orderItemId)}</TableCell>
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
  );
}
