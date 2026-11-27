import { Skeleton } from "@/components/ui/skeleton";

export function TableSkeleton({
  rows = 5,
  columns = 4,
  label = "Loading…",
}: {
  rows?: number;
  columns?: number;
  label?: string;
}) {
  const columnKeys = Array.from({ length: columns }, (_, index) => index);
  return (
    <div role="status" className="overflow-hidden rounded-xl border bg-card shadow-xs">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="divide-y">
        <div className="flex gap-4 bg-muted px-4 py-3">
          {columnKeys.map((column) => (
            <Skeleton key={column} className="h-3 flex-1 bg-border" />
          ))}
        </div>
        {Array.from({ length: rows }, (_, row) => (
          <div key={row} className="flex gap-4 px-4 py-3">
            {columnKeys.map((column) => (
              <Skeleton key={column} className="h-4 flex-1" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
