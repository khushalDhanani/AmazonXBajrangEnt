import type { OrderSummaryCounts } from "@amazonxbaj/db";
import { AlertTriangle, Clock, Package, Truck, XCircle } from "lucide-react";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { ordersHref, type OrdersPageState } from "@/lib/orders-query";
import { cn } from "@/lib/utils";

interface SummaryCardConfig {
  key: string;
  label: string;
  description: string;
  count: number;
  href: string;
  active: boolean;
  icon: typeof Package;
  toneClass: string;
}

/**
 * Clickable operational summary cards for the Orders page. Counts come from the complete
 * matching dataset in PostgreSQL (never from the current page only).
 */
export function OrdersSummaryCards({
  state,
  counts,
}: {
  state: OrdersPageState;
  counts: OrderSummaryCounts;
}) {
  const cards: SummaryCardConfig[] = [
    {
      key: "all",
      label: "All Orders",
      description: "Total matching orders",
      count: counts.all,
      href: ordersHref(state, { status: null, attention: null, page: 1 }),
      active: !state.status && !state.attention,
      icon: Package,
      toneClass: "bg-muted text-muted-foreground",
    },
    {
      key: "unshipped",
      label: "Unshipped",
      description: "Awaiting dispatch",
      count: counts.unshipped,
      href: ordersHref(state, { status: "UNSHIPPED", attention: null, page: 1 }),
      active: state.status === "UNSHIPPED" && !state.attention,
      icon: Clock,
      toneClass: "bg-status-warning-bg text-status-warning-fg",
    },
    {
      key: "shipped",
      label: "Shipped",
      description: "Dispatched by seller or FBA",
      count: counts.shipped,
      href: ordersHref(state, { status: "SHIPPED", attention: null, page: 1 }),
      active: state.status === "SHIPPED" && !state.attention,
      icon: Truck,
      toneClass: "bg-status-success-bg text-status-success-fg",
    },
    {
      key: "cancelled",
      label: "Cancelled",
      description: "Cancelled orders",
      count: counts.cancelled,
      href: ordersHref(state, { status: "CANCELLED", attention: null, page: 1 }),
      active: state.status === "CANCELLED" && !state.attention,
      icon: XCircle,
      toneClass: "bg-status-neutral-bg text-status-neutral-fg",
    },
    {
      key: "needs_attention",
      label: "Needs Attention",
      description: "Late-risk, returns, or undeliverable",
      count: counts.needsAttention,
      href: ordersHref(state, { status: null, attention: "needs_attention", page: 1 }),
      active: state.attention === "needs_attention",
      icon: AlertTriangle,
      toneClass: "bg-status-danger-bg text-status-danger-fg",
    },
  ];

  return (
    <section
      aria-label="Orders operational summary"
      className="grid grid-cols-2 gap-gutter sm:grid-cols-3 lg:grid-cols-5"
    >
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <Link
            key={card.key}
            href={card.href}
            aria-current={card.active ? "page" : undefined}
            data-active={card.active ? "true" : "false"}
            className={cn(
              "group/summary block rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              card.key === "needs_attention" && "col-span-2 sm:col-span-1",
            )}
          >
            <Card
              size="sm"
              className={cn(
                "h-full transition-colors",
                card.active
                  ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                  : "group-hover/summary:border-muted-foreground/40",
              )}
            >
              <CardContent className="flex h-full flex-col justify-between gap-2">
                <div className="flex items-start justify-between gap-2">
                  <span
                    className={cn(
                      "text-body font-medium",
                      card.active ? "text-primary" : "text-muted-foreground",
                    )}
                  >
                    {card.label}
                  </span>
                  <span className={cn("shrink-0 rounded-lg p-1.5", card.toneClass)}>
                    <Icon aria-hidden="true" className="size-4" />
                  </span>
                </div>
                <div>
                  <p className="text-heading font-bold tabular-nums">{card.count}</p>
                  <p className="mt-0.5 text-caption text-muted-foreground">{card.description}</p>
                </div>
              </CardContent>
            </Card>
          </Link>
        );
      })}
    </section>
  );
}
