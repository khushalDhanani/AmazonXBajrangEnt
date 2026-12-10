"use client";

import { Search, SlidersHorizontal, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  DERIVED_ORDER_STATUSES,
  getStatusPresentation,
  ORDER_STATUSES,
} from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  activeFilterCount,
  ALL,
  ordersHref,
  type OrdersDatePresets,
  type OrdersPageState,
} from "@/lib/orders-query";
import { cn } from "@/lib/utils";

export interface MarketplaceOption {
  value: string;
  label: string;
}

function FilterSelect({
  id,
  name,
  label,
  value,
  allLabel,
  options,
  onValueChange,
}: {
  id: string;
  name: string;
  label: string;
  value: string | null;
  allLabel: string;
  options: { value: string; label: string }[];
  onValueChange?: (next: string) => void;
}) {
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="text-caption font-medium text-muted-foreground">
        {label}
      </label>
      <Select name={name} value={value ?? ALL} onValueChange={onValueChange}>
        <SelectTrigger id={id} className="h-touch w-full md:h-8 sm:w-44">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{allLabel}</SelectItem>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

interface FilterChip {
  key: string;
  label: string;
  href: string;
}

function dateChipLabel(state: OrdersPageState, presets: OrdersDatePresets): string {
  if (state.from === presets.today && state.to === presets.today) return "Date: Today";
  if (state.from === presets.yesterday && state.to === presets.yesterday) return "Date: Yesterday";
  if (state.from === presets.last7From && state.to === presets.today) return "Date: Last 7 days";
  if (state.from === presets.last30From && state.to === presets.today) return "Date: Last 30 days";
  if (state.from && state.to) return `Date: ${state.from} to ${state.to}`;
  if (state.from) return `From: ${state.from}`;
  return `To: ${state.to}`;
}

export function OrdersFilters({
  state,
  marketplaces,
  channels,
  programs,
  presets,
}: {
  state: OrdersPageState;
  marketplaces: MarketplaceOption[];
  channels: string[];
  programs: string[];
  presets: OrdersDatePresets;
}) {
  const router = useRouter();
  const [searchValue, setSearchValue] = useState(state.q ?? "");
  const [prevStateQ, setPrevStateQ] = useState(state.q);
  const [fromValue, setFromValue] = useState(state.from ?? "");
  const [prevStateFrom, setPrevStateFrom] = useState(state.from);
  const [toValue, setToValue] = useState(state.to ?? "");
  const [prevStateTo, setPrevStateTo] = useState(state.to);
  const [statusValue, setStatusValue] = useState<string | null>(state.status);
  const [prevStateStatus, setPrevStateStatus] = useState(state.status);
  const [marketplaceValue, setMarketplaceValue] = useState<string | null>(state.marketplace);
  const [prevStateMarketplace, setPrevStateMarketplace] = useState(state.marketplace);
  const [channelValue, setChannelValue] = useState<string | null>(state.channel);
  const [prevStateChannel, setPrevStateChannel] = useState(state.channel);
  const [programValue, setProgramValue] = useState<string | null>(state.program);
  const [prevStateProgram, setPrevStateProgram] = useState(state.program);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  if (prevStateQ !== state.q) {
    setPrevStateQ(state.q);
    setSearchValue(state.q ?? "");
  }
  if (prevStateFrom !== state.from) {
    setPrevStateFrom(state.from);
    setFromValue(state.from ?? "");
  }
  if (prevStateTo !== state.to) {
    setPrevStateTo(state.to);
    setToValue(state.to ?? "");
  }
  if (prevStateStatus !== state.status) {
    setPrevStateStatus(state.status);
    setStatusValue(state.status);
  }
  if (prevStateMarketplace !== state.marketplace) {
    setPrevStateMarketplace(state.marketplace);
    setMarketplaceValue(state.marketplace);
  }
  if (prevStateChannel !== state.channel) {
    setPrevStateChannel(state.channel);
    setChannelValue(state.channel);
  }
  if (prevStateProgram !== state.program) {
    setPrevStateProgram(state.program);
    setProgramValue(state.program);
  }

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  function handleSearchChange(next: string) {
    setSearchValue(next);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      const trimmed = next.trim();
      const target = trimmed || null;
      if (target !== state.q) {
        router.push(ordersHref(state, { q: target, page: 1 }));
      }
    }, 300);
  }

  function clearSearch() {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    setSearchValue("");
    if (state.q !== null) {
      router.push(ordersHref(state, { q: null, page: 1 }));
    }
  }

  const clearAllHref = ordersHref(state, {
    from: null,
    to: null,
    marketplace: null,
    status: null,
    attention: null,
    channel: null,
    program: null,
    q: null,
    page: 1,
  });

  const count = activeFilterCount(state);
  const marketplaceMap = new Map(marketplaces.map((m) => [m.value, m.label]));

  const chips: FilterChip[] = [];
  if (state.q) {
    chips.push({
      key: "q",
      label: `Search: "${state.q}"`,
      href: ordersHref(state, { q: null, page: 1 }),
    });
  }
  if (state.from || state.to) {
    chips.push({
      key: "date",
      label: dateChipLabel(state, presets),
      href: ordersHref(state, { from: null, to: null, page: 1 }),
    });
  }
  if (state.attention === "needs_attention") {
    chips.push({
      key: "attention",
      label: "View: Needs Attention",
      href: ordersHref(state, { attention: null, page: 1 }),
    });
  }
  if (state.status) {
    chips.push({
      key: "status",
      label: `Status: ${getStatusPresentation("order", state.status).label}`,
      href: ordersHref(state, { status: null, page: 1 }),
    });
  }
  if (state.marketplace) {
    chips.push({
      key: "marketplace",
      label: `Marketplace: ${marketplaceMap.get(state.marketplace) ?? state.marketplace}`,
      href: ordersHref(state, { marketplace: null, page: 1 }),
    });
  }
  if (state.channel) {
    chips.push({
      key: "channel",
      label: `Channel: ${state.channel}`,
      href: ordersHref(state, { channel: null, page: 1 }),
    });
  }
  if (state.program) {
    chips.push({
      key: "program",
      label: `Program: ${state.program}`,
      href: ordersHref(state, { program: null, page: 1 }),
    });
  }

  const datePresetItems = [
    { label: "Today", from: presets.today, to: presets.today },
    { label: "Yesterday", from: presets.yesterday, to: presets.yesterday },
    { label: "Last 7 days", from: presets.last7From, to: presets.today },
    { label: "Last 30 days", from: presets.last30From, to: presets.today },
  ];

  const availableChannels =
    state.channel && !channels.includes(state.channel) ? [state.channel, ...channels] : channels;
  const availablePrograms =
    state.program && !programs.includes(state.program) ? [state.program, ...programs] : programs;

  return (
    <section aria-label="Search and filters" className="space-y-2.5">
      <form
        method="get"
        action="/orders"
        role="search"
        aria-label="Filter orders"
        className="space-y-3 rounded-xl border bg-card p-3.5 shadow-xs"
      >
        {/* Row 1: Global search & primary actions */}
        <div className="flex flex-wrap items-end gap-2.5">
          <div className="grid min-w-0 flex-1 gap-1 sm:min-w-64">
            <label
              htmlFor="orders-search"
              className="text-caption font-medium text-muted-foreground"
            >
              Search
            </label>
            <div className="relative">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                id="orders-search"
                name="q"
                type="search"
                value={searchValue}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder="Search order ID, SKU, ASIN, product, or tracking"
                className="h-touch pr-8 pl-9 md:h-8"
              />
              {searchValue ? (
                <button
                  type="button"
                  onClick={clearSearch}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded-sm p-1 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" className="h-touch md:h-8">
              Apply
            </Button>
            {count > 0 ? (
              <Button asChild variant="ghost" className="h-touch md:h-8">
                <Link href={clearAllHref}>Clear filters</Link>
              </Button>
            ) : null}
            {count > 0 ? (
              <Badge variant="secondary" className="gap-1">
                <SlidersHorizontal aria-hidden="true" className="size-3" />
                {count} active
              </Badge>
            ) : null}
          </div>
        </div>

        {/* Row 2: Logical filter groups (Date | Order & Fulfillment) */}
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3 border-t pt-3">
          {/* Date group */}
          <div className="flex w-full flex-wrap items-end gap-2 lg:w-auto">
            <div className="grid w-full gap-1 sm:w-auto">
              <span className="text-caption font-medium text-muted-foreground">Date range</span>
              <div className="flex flex-wrap items-center gap-1">
                {datePresetItems.map((preset) => {
                  const active = state.from === preset.from && state.to === preset.to;
                  return (
                    <Button
                      key={preset.label}
                      asChild
                      size="sm"
                      variant={active ? "default" : "outline"}
                      className="h-touch md:h-8"
                    >
                      <Link href={ordersHref(state, { from: preset.from, to: preset.to, page: 1 })}>
                        {preset.label}
                      </Link>
                    </Button>
                  );
                })}
              </div>
            </div>

            <div className="grid w-full gap-1 sm:w-auto">
              <label
                htmlFor="orders-from"
                className="text-caption font-medium text-muted-foreground"
              >
                Purchased from
              </label>
              <Input
                id="orders-from"
                name="from"
                type="date"
                value={fromValue}
                onChange={(e) => setFromValue(e.target.value)}
                className="h-touch w-full sm:w-auto md:h-8"
              />
            </div>

            <div className="grid w-full gap-1 sm:w-auto">
              <label htmlFor="orders-to" className="text-caption font-medium text-muted-foreground">
                Purchased to
              </label>
              <Input
                id="orders-to"
                name="to"
                type="date"
                value={toValue}
                onChange={(e) => setToValue(e.target.value)}
                className="h-touch w-full sm:w-auto md:h-8"
              />
            </div>
          </div>

          {/* Order & Fulfillment group */}
          <div className="grid w-full grid-cols-1 gap-2.5 sm:flex sm:w-auto sm:flex-wrap sm:items-end">
            <FilterSelect
              id="orders-status"
              name="status"
              label="Status"
              value={statusValue}
              allLabel="All statuses"
              options={[...ORDER_STATUSES, ...DERIVED_ORDER_STATUSES].map((status) => ({
                value: status,
                label: getStatusPresentation("order", status).label,
              }))}
              onValueChange={(next) => setStatusValue(next === ALL ? null : next)}
            />

            <FilterSelect
              id="orders-marketplace"
              name="marketplace"
              label="Marketplace"
              value={marketplaceValue}
              allLabel="All marketplaces"
              options={marketplaces}
              onValueChange={(next) => setMarketplaceValue(next === ALL ? null : next)}
            />

            <FilterSelect
              id="orders-channel"
              name="channel"
              label="Channel"
              value={channelValue}
              allLabel="All channels"
              options={availableChannels.map((channel) => ({ value: channel, label: channel }))}
              onValueChange={(next) => setChannelValue(next === ALL ? null : next)}
            />

            {availablePrograms.length > 0 ? (
              <FilterSelect
                id="orders-program"
                name="program"
                label="Program"
                value={programValue}
                allLabel="All programs"
                options={availablePrograms.map((program) => ({ value: program, label: program }))}
                onValueChange={(next) => setProgramValue(next === ALL ? null : next)}
              />
            ) : null}
          </div>
        </div>

        {/* Keep the current sort, attention filter, and page size; any filter change starts again at page 1. */}
        {state.sort !== "createdTime" ? (
          <input type="hidden" name="sort" value={state.sort} />
        ) : null}
        {state.dir !== "desc" ? <input type="hidden" name="dir" value={state.dir} /> : null}
        {state.attention && !statusValue ? (
          <input type="hidden" name="attention" value={state.attention} />
        ) : null}
        <input type="hidden" name="size" value={state.size} />
      </form>

      {/* Active filter chips */}
      {chips.length > 0 ? (
        <div
          aria-label="Active filters"
          className="flex flex-wrap items-center gap-1.5 text-caption"
        >
          <span className="font-medium text-muted-foreground">Active filters:</span>
          {chips.map((chip) => (
            <Link
              key={chip.key}
              href={chip.href}
              aria-label={`Remove ${chip.label}`}
              className={cn(
                "inline-flex items-center gap-1 rounded-full border bg-card px-2.5 py-1 text-caption font-medium text-foreground shadow-2xs transition-colors hover:border-muted-foreground/50 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              )}
            >
              <span>{chip.label}</span>
              <X aria-hidden="true" className="size-3 text-muted-foreground" />
            </Link>
          ))}
          <Link
            href={clearAllHref}
            className="ml-1 font-medium text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            Clear all
          </Link>
        </div>
      ) : null}
    </section>
  );
}
