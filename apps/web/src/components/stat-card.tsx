import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

/** A single metric. With no `value` it says "No data yet" instead of showing a made-up zero. */
export function StatCard({
  label,
  value,
  description,
  icon: Icon,
}: {
  label: string;
  value?: ReactNode;
  description?: ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <Card className="gap-2">
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="text-body font-medium text-muted-foreground">{label}</CardTitle>
        {Icon ? <Icon aria-hidden="true" className="size-4 text-muted-foreground" /> : null}
      </CardHeader>
      <CardContent className="space-y-1">
        {value === undefined ? (
          <p className="text-lead font-medium text-muted-foreground">No data yet</p>
        ) : (
          <p className="text-display font-semibold tracking-tight">{value}</p>
        )}
        {description ? (
          <CardDescription className="text-caption">{description}</CardDescription>
        ) : null}
      </CardContent>
    </Card>
  );
}
