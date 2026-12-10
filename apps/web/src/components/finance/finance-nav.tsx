import Link from "next/link";

export type FinanceSectionKey =
  "overview" | "settlements" | "transactions" | "fee-analysis" | "reconciliation";

const FINANCE_SECTIONS: ReadonlyArray<{ key: FinanceSectionKey; label: string; href: string }> = [
  { key: "overview", label: "Overview", href: "/finance" },
  { key: "settlements", label: "Settlements", href: "/finance/settlements" },
  { key: "transactions", label: "Transactions", href: "/finance/transactions" },
  { key: "fee-analysis", label: "Fee Analysis", href: "/finance/fee-analysis" },
  { key: "reconciliation", label: "Reconciliation", href: "/finance/reconciliation" },
];

export function FinanceSectionNav({ active }: { active: FinanceSectionKey }) {
  return (
    <nav
      aria-label="Finance sections"
      className="flex flex-wrap items-center gap-1.5 border-b pb-2.5"
    >
      {FINANCE_SECTIONS.map((item) => (
        <Link
          key={item.label}
          href={item.href}
          aria-current={item.key === active ? "page" : undefined}
          className={
            item.key === active
              ? "inline-flex h-8 items-center rounded-lg bg-primary px-3 text-body font-medium text-primary-foreground"
              : "inline-flex h-8 items-center rounded-lg border bg-card px-3 text-body font-medium text-foreground transition-colors hover:bg-muted/60"
          }
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
