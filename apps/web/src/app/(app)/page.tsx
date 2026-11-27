import { getPendingFinancesCount } from "@amazonxbaj/db";
import { AlarmClock, IndianRupee, PackageOpen, Truck } from "lucide-react";
import Link from "next/link";
import { connection } from "next/server";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { getDb } from "@/server/db";

async function safePendingFinancesCount(): Promise<number | null> {
  try {
    return await getPendingFinancesCount(getDb());
  } catch {
    return null;
  }
}

export default async function DashboardPage() {
  await connection();
  const pendingFinances = await safePendingFinancesCount();

  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Your daily overview of orders, shipping and fees."
      />
      <section aria-label="Key metrics" className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="To ship" icon={PackageOpen} />
        <StatCard label="Late risk" icon={AlarmClock} />
        <StatCard label="In transit" icon={Truck} />
        <StatCard
          label="Fees pending"
          value={pendingFinances === null ? undefined : String(pendingFinances)}
          description={
            pendingFinances === null
              ? "Database unavailable"
              : "Non-cancelled orders awaiting transactions"
          }
          icon={IndianRupee}
        />
      </section>
      <EmptyState
        title="No data yet"
        description="Shipping metrics are not connected yet. Synced orders and finances are available on their pages."
        action={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" className="h-touch md:h-8">
              <Link href="/orders">View orders</Link>
            </Button>
            <Button asChild variant="outline" className="h-touch md:h-8">
              <Link href="/finance">View finance</Link>
            </Button>
          </div>
        }
      />
    </>
  );
}
