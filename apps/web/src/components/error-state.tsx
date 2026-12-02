"use client";

import { CircleAlert, RotateCw } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

/** An error message with a retry action. Without `onRetry`, retry re-reads the page's server data. */
export function ErrorState({
  title = "Something went wrong",
  message,
  onRetry,
}: {
  title?: string;
  message: ReactNode;
  onRetry?: () => void;
}) {
  const router = useRouter();
  return (
    <div
      role="alert"
      className="flex flex-col gap-3 rounded-xl border border-status-danger-border bg-status-danger-bg p-3 text-status-danger-fg shadow-xs sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-2">
        <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <div className="space-y-0.5">
          <p className="text-body font-semibold">{title}</p>
          <div className="text-body">{message}</div>
        </div>
      </div>
      <Button
        variant="outline"
        onClick={onRetry ?? (() => router.refresh())}
        className="h-touch shrink-0 md:h-8"
      >
        <RotateCw aria-hidden="true" />
        Try again
      </Button>
    </div>
  );
}
