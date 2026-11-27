"use client";

import { toast } from "sonner";
import { ErrorState } from "@/components/error-state";
import { Button } from "@/components/ui/button";

export function ToastDemo() {
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={() => toast("Example: order list refreshed")}>
        Default toast
      </Button>
      <Button variant="outline" onClick={() => toast.success("Example: sync finished")}>
        Success toast
      </Button>
      <Button variant="outline" onClick={() => toast.error("Example: sync failed")}>
        Error toast
      </Button>
    </div>
  );
}

export function ErrorStateDemo() {
  return (
    <ErrorState message="Example error message." onRetry={() => toast("Example: retry pressed")} />
  );
}
