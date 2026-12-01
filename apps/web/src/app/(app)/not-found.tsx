import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";

/** Shown inside the app shell when a page calls notFound(), such as an unknown order ID. */
export default function NotFound() {
  return (
    <>
      <PageHeader title="Page not found" />
      <EmptyState
        title="This page does not exist"
        description="The link may be out of date, or the order is not in the synced data."
        action={
          <Button asChild variant="outline" className="h-touch md:h-8">
            <Link href="/orders">View orders</Link>
          </Button>
        }
      />
    </>
  );
}
