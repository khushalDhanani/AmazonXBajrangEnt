import type { ReactNode } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime, formatText } from "@/lib/format";

export function formatStoredDateTime(value: Date | null): string {
  return value === null ? formatText(null) : formatDateTime(value.toISOString());
}

/** A titled card inside a region landmark named by `title`. */
export function Section({
  title,
  className,
  children,
}: {
  title: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className={className}>
      <Card size="sm">
        <CardHeader>
          <CardTitle className="text-lead">
            <h2>{title}</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="min-w-0 text-body">{children}</CardContent>
      </Card>
    </section>
  );
}
