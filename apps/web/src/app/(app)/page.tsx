import { AlarmClock, IndianRupee, PackageOpen, Truck } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { Button } from "@/components/ui/button";

export default function DashboardPage() {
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
        <StatCard label="Fees pending" icon={IndianRupee} />
      </section>
      <EmptyState
        title="No data yet"
        description="These metrics are not connected yet. Synced orders are available on the Orders page."
        action={
          <Button asChild variant="outline" className="h-touch md:h-8">
            <Link href="/orders">View orders</Link>
          </Button>
        }
      />
    </>
  );
}
