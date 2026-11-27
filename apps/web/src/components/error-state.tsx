import { CircleAlert, RotateCw } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

/** An error message with a retry action. `onRetry` is a client callback, so render it from client code. */
export function ErrorState({
  title = "Something went wrong",
  message,
  onRetry,
}: {
  title?: string;
  message: ReactNode;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-3 rounded-xl border border-status-danger-border bg-status-danger-bg px-gutter py-10 text-center text-status-danger-fg"
    >
      <CircleAlert aria-hidden="true" className="size-8" />
      <div className="space-y-1">
        <p className="text-title font-semibold">{title}</p>
        <div className="mx-auto max-w-prose text-body">{message}</div>
      </div>
      <Button variant="outline" onClick={onRetry} className="h-11 md:h-8">
        <RotateCw aria-hidden="true" />
        Try again
      </Button>
    </div>
  );
}
