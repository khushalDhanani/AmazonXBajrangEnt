"use client";

import { ErrorState } from "@/components/error-state";

function errorDigest(error: unknown): string | null {
  if (error instanceof Error && "digest" in error && typeof error.digest === "string") {
    return error.digest;
  }
  return null;
}

export default function FinanceSummaryError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  const digest = errorDigest(error);

  return (
    <ErrorState
      title="Monthly Financial Summary couldn't load"
      message={
        <>
          <p>
            Unable to read synchronized Amazon financial summaries from the database. Check that
            PostgreSQL is running and try again.
          </p>
          {digest ? <p className="mt-1 font-mono text-caption">Reference: {digest}</p> : null}
        </>
      }
      onRetry={retry}
    />
  );
}
