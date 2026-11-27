"use client";

import { ErrorState } from "@/components/error-state";

function errorDigest(error: unknown): string | null {
  if (error instanceof Error && "digest" in error && typeof error.digest === "string") {
    return error.digest;
  }
  return null;
}

/** Server error details are not shown; the digest matches the server log entry. */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = errorDigest(error);

  return (
    <ErrorState
      title="This page couldn't load"
      message={
        <>
          <p>Check that the database is running, then try again.</p>
          {digest ? <p className="mt-1 font-mono text-caption">Reference: {digest}</p> : null}
        </>
      }
      onRetry={retry}
    />
  );
}
