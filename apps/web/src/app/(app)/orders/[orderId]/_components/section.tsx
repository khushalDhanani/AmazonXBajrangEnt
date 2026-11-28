import type { ReactNode } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime, formatText } from "@/lib/format";

export function formatStoredDateTime(value: Date | null): string {
  return value === null ? formatText(null) : formatDateTime(value.toISOString());
}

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
    <Card size="sm" className={className}>
      <CardHeader>
        <CardTitle className="text-lead">{title}</CardTitle>
      </CardHeader>
      <CardContent className="text-body">{children}</CardContent>
    </Card>
  );
}

export function Fields({ entries }: { entries: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
      {entries.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-medium break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function NoRows({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground">{children}</p>;
}
