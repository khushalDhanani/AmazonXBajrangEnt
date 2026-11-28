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
import { formatStoredDateTime, NoRows, Section } from "./section";

export function ReturnsSection({ returns }: { returns: OrderDetail["returns"] }) {
  return (
    <Section title="Returns (from returns reports)" className="md:col-span-2 xl:col-span-4">
      {returns.length === 0 ? (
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
            {returns.map((ret) => (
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
  );
}
