import { countOrderSyncFailures, listSyncHealth, type SyncHealthStatus } from "@amazonxbaj/db";
import type { Metadata } from "next";
import { connection } from "next/server";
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
import { formatDateTime, NOT_AVAILABLE } from "@/lib/format";
import { getServerNow } from "@/server/clock";
import { getDb } from "@/server/db";
import { requirePageSession, resolveActiveSellerAccount } from "@/server/session";

export const metadata: Metadata = { title: "Sync health · Amazon India Seller Dashboard" };

const JOB_LABELS: Record<string, string> = {
  orders: "Orders",
  finances: "Finances",
  finances_summary: "Monthly summary",
  finances_balances: "Balances",
  returns: "Returns",
  "returns_report:GET_FLAT_FILE_RETURNS_DATA_BY_RETURN_DATE": "Returns (seller-fulfilled report)",
  "returns_report:GET_FBA_FULFILLMENT_CUSTOMER_RETURNS_DATA": "Returns (FBA report)",
  listings: "Listings",
};

const STATUS: Record<
  SyncHealthStatus,
  { label: string; tone: "success" | "warning" | "danger" | "neutral" | "info" }
> = {
  ok: { label: "OK", tone: "success" },
  stale: { label: "Stale", tone: "warning" },
  error: { label: "Error", tone: "danger" },
  never_run: { label: "Never run", tone: "neutral" },
  manual: { label: "Manual", tone: "info" },
};

export default async function SyncHealthPage() {
  await connection();
  const session = await requirePageSession();
  const db = getDb();
  const { activeAccount } = await resolveActiveSellerAccount(db, session);
  const [jobs, failures] = activeAccount
    ? await Promise.all([
        listSyncHealth(db, activeAccount.id, getServerNow()),
        countOrderSyncFailures(db, activeAccount.id),
      ])
    : [[], null];

  return (
    <>
      <PageHeader
        title="Sync health"
        description="Each sync job's last success and last error. Stale means no success within twice its interval (orders 30 min, finances 2 h, returns 48 h); listings run only by hand."
        actions={<RefreshButton />}
      />
      <section aria-label="Sync jobs" className="space-y-3">
        <Table containerClassName="overflow-auto rounded-xl border bg-card shadow-xs">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Job</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Last success</TableHead>
              <TableHead>Last error</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {jobs.map((job) => (
              <TableRow key={job.stream}>
                <TableCell className="font-medium">
                  {JOB_LABELS[job.stream] ?? job.stream}
                </TableCell>
                <TableCell>
                  <Badge variant={STATUS[job.status].tone}>{STATUS[job.status].label}</Badge>
                </TableCell>
                <TableCell>
                  {job.lastSuccessAt
                    ? formatDateTime(job.lastSuccessAt.toISOString())
                    : NOT_AVAILABLE}
                </TableCell>
                <TableCell className="whitespace-normal break-words">
                  {job.lastError ?? NOT_AVAILABLE}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {failures ? (
          <p className="text-body text-muted-foreground">
            Orders that failed to save: {failures.retrying} waiting for a retry,{" "}
            {failures.quarantined} quarantined.
          </p>
        ) : null}
      </section>
    </>
  );
}
