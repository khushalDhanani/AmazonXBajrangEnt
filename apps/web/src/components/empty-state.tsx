import type { ReactNode } from "react";

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border bg-card p-6 text-center shadow-xs">
      <p className="text-body font-medium text-foreground-subtle">{title}</p>
      {description ? (
        <p className="mx-auto max-w-prose text-caption text-muted-foreground">{description}</p>
      ) : null}
      {action}
    </div>
  );
}
