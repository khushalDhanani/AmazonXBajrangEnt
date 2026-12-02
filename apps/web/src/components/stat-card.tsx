import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";

/**
 * A single metric. With no `value` it shows `missingLabel` instead of a made-up zero. With `href`
 * the whole card links to a page listing exactly the items it counts.
 */
export function StatCard({
  label,
  value,
  missingLabel = "No data yet",
  description,
  icon: Icon,
  href,
}: {
  label: string;
  value?: ReactNode;
  missingLabel?: string;
  description?: ReactNode;
  icon?: LucideIcon;
  href?: string;
}) {
  const card = (
    <Card
      size="sm"
      className={href ? "transition-colors group-hover/stat:border-muted-foreground/40" : undefined}
    >
      <CardContent>
        <div className="flex items-start justify-between gap-2">
          <span className="text-body font-medium text-muted-foreground">{label}</span>
          {Icon ? (
            <span className="shrink-0 rounded-lg bg-muted p-1.5 text-muted-foreground">
              <Icon aria-hidden="true" className="size-4" />
            </span>
          ) : null}
        </div>
        {value === undefined ? (
          <p className="mt-2 text-lead font-medium text-muted-foreground">{missingLabel}</p>
        ) : (
          <p className="mt-2 text-heading font-bold">{value}</p>
        )}
        {description ? (
          <p className="mt-1 text-caption text-muted-foreground">{description}</p>
        ) : null}
      </CardContent>
    </Card>
  );

  return href ? (
    <Link
      href={href}
      className="group/stat block rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      {card}
    </Link>
  ) : (
    card
  );
}
