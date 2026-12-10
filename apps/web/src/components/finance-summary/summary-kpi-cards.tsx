import type { StoredFinancialSummary } from "@amazonxbaj/db";
import { ArrowDownRight, ArrowUpRight, Info, Landmark, ShieldAlert } from "lucide-react";
import type { ComponentType } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatStoredAmount, NOT_AVAILABLE } from "@/lib/format";
import { cn } from "@/lib/utils";
import { computeMonthlySummaryKpis, type MonthlyKpiValue } from "./summary-kpis";

type CardTone = "success" | "danger" | "neutral" | "info";

const TONE_CLASSES: Record<
  CardTone,
  { accent: string; iconBg: string; badgeVariant: "success" | "danger" | "neutral" | "info" }
> = {
  success: {
    accent: "border-l-2 border-l-status-success-border",
    iconBg: "bg-status-success-bg text-status-success-fg",
    badgeVariant: "success",
  },
  danger: {
    accent: "border-l-2 border-l-status-danger-border",
    iconBg: "bg-status-danger-bg text-status-danger-fg",
    badgeVariant: "danger",
  },
  neutral: {
    accent: "border-l-2 border-l-status-neutral-border",
    iconBg: "bg-status-neutral-bg text-status-neutral-fg",
    badgeVariant: "neutral",
  },
  info: {
    accent: "border-l-2 border-l-status-info-border",
    iconBg: "bg-status-info-bg text-status-info-fg",
    badgeVariant: "info",
  },
};

function formatKpiAmount(value: MonthlyKpiValue): { text: string; muted: boolean } {
  if (value.status === "available") {
    return { text: formatStoredAmount(value.amountMinor, value.currency), muted: false };
  }
  switch (value.reason) {
    case "not_synced":
      return { text: "Not synced", muted: true };
    case "not_reported":
    case "currency_mismatch":
      return { text: NOT_AVAILABLE, muted: true };
  }
}

interface KpiCardSpec {
  id: string;
  title: string;
  badgeLabel: string;
  value: MonthlyKpiValue;
  description: string;
  tooltip: string;
  tone: CardTone;
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
}

export function SummaryKpiCards({ summaries }: { summaries: readonly StoredFinancialSummary[] }) {
  const kpis = computeMonthlySummaryKpis(summaries);

  const cards: KpiCardSpec[] = [
    {
      id: "earnings",
      title: "Amazon-reported earnings",
      badgeLabel: "Earnings",
      value: kpis.earnings,
      description: "Account-level sales, product tax, and promo rebates.",
      tooltip:
        "Sum of Amazon's top-level EARNINGS breakdown across COD and electronic accounts. Does not represent order-level revenue or seller profit.",
      tone: "success",
      icon: ArrowUpRight,
    },
    {
      id: "service-charges",
      title: "Amazon service charges and fees",
      badgeLabel: "Deduction",
      value: kpis.serviceChargesAndFees,
      description: "Referral, closing, shipping, and advertising charges.",
      tooltip:
        "Sum of Amazon's top-level AMAZON_SERVICE_CHARGES_AND_FEES breakdown across accounts, shown as reported by Amazon.",
      tone: "danger",
      icon: ArrowDownRight,
    },
    {
      id: "deductions",
      title: "Deductions and withholdings",
      badgeLabel:
        kpis.deductionsAndWithholdings.status === "available" ? "Deduction" : "Supporting",
      value: kpis.deductionsAndWithholdings,
      description:
        kpis.deductionsAndWithholdings.status === "unavailable" &&
        kpis.deductionsAndWithholdings.reason === "not_reported"
          ? "No separate deductions reported by Amazon for this period."
          : "Other account-level deductions, taxes, or withholdings.",
      tooltip:
        "Any top-level breakdown groups reported by Amazon outside EARNINGS and AMAZON_SERVICE_CHARGES_AND_FEES. Shows Not available when Amazon reports none.",
      tone:
        kpis.deductionsAndWithholdings.status === "available" &&
        kpis.deductionsAndWithholdings.amountMinor < 0n
          ? "danger"
          : "neutral",
      icon: ShieldAlert,
    },
    {
      id: "net-proceeds",
      title: "Net proceeds",
      badgeLabel: "Net total",
      value: kpis.netProceeds,
      description: "Combined Amazon-reported net proceeds across accounts.",
      tooltip:
        "Sum of Amazon's reported netProceeds across COD_FEES and ELECTRONIC_TRANSACTIONS for this period. Not reconciled with order profit or COGS.",
      tone:
        kpis.netProceeds.status === "available"
          ? kpis.netProceeds.amountMinor < 0n
            ? "danger"
            : "success"
          : "info",
      icon: Landmark,
    },
  ];

  return (
    <section
      aria-label="Monthly financial overview"
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
    >
      {cards.map((card) => {
        const amount = formatKpiAmount(card.value);
        const styles = TONE_CLASSES[card.tone];
        const Icon = card.icon;
        return (
          <Card key={card.id} size="sm" className={cn(styles.accent)}>
            <CardContent className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-body font-medium text-muted-foreground">
                      {card.title}
                    </span>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          aria-label={`About ${card.title}`}
                          className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        >
                          <Info aria-hidden="true" className="size-3.5" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="top" className="max-w-xs text-left leading-snug">
                        {card.tooltip}
                      </TooltipContent>
                    </Tooltip>
                  </div>
                  <Badge variant={styles.badgeVariant}>{card.badgeLabel}</Badge>
                </div>
                <span className={cn("shrink-0 rounded-lg p-1.5", styles.iconBg)}>
                  <Icon aria-hidden={true} className="size-4" />
                </span>
              </div>

              <p
                className={cn(
                  "tabular-nums",
                  amount.muted
                    ? "text-lead font-medium text-muted-foreground"
                    : "text-heading font-bold tracking-tight",
                )}
              >
                {amount.text}
              </p>

              <p className="text-caption text-muted-foreground">{card.description}</p>
            </CardContent>
          </Card>
        );
      })}
    </section>
  );
}
