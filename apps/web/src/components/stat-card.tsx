import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";

/** A single metric. With no `value` it says "No data yet" instead of showing a made-up zero. */
export function StatCard({
  label,
  value,
  description,
}: {
  label: string;
  value?: ReactNode;
  description?: ReactNode;
}) {
  return (
    <Card size="sm">
      <CardContent>
        <p className="text-body font-medium text-muted-foreground">{label}</p>
        {value === undefined ? (
          <p className="mt-2 text-lead font-medium text-muted-foreground">No data yet</p>
        ) : (
          <p className="mt-2 text-display font-semibold">{value}</p>
        )}
        {description ? (
          <p className="mt-1 text-caption text-muted-foreground">{description}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}
