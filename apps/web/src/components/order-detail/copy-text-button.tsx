"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";

/** Compact inline copy button for identifiers like ASIN, SKU, or tracking numbers. */
export function CopyTextButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API unavailable (e.g. non-secure context or denied permission).
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={copied ? `Copied ${label}` : `Copy ${label}`}
      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-caption text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span>{value}</span>
      {copied ? (
        <Check className="size-3 text-status-success-fg" aria-hidden="true" />
      ) : (
        <Copy className="size-3 text-muted-foreground" aria-hidden="true" />
      )}
    </button>
  );
}
