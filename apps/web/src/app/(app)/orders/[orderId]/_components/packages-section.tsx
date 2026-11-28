import type { OrderDetail } from "@amazonxbaj/db";
import { StatusBadge } from "@/components/status-badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatText } from "@/lib/format";
import { formatStoredDateTime, NoRows, Section } from "./section";

export function PackagesSection({ packages }: { packages: OrderDetail["packages"] }) {
  return (
    <Section title="Packages and tracking" className="md:col-span-2">
      {packages.length === 0 ? (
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
            {packages.map((pkg) => (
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
  );
}
