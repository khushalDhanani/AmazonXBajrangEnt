"use client";

import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { buildSelectableYears, shiftMonth } from "./summary-kpis";

const MONTHS = [
  { value: "01", label: "January" },
  { value: "02", label: "February" },
  { value: "03", label: "March" },
  { value: "04", label: "April" },
  { value: "05", label: "May" },
  { value: "06", label: "June" },
  { value: "07", label: "July" },
  { value: "08", label: "August" },
  { value: "09", label: "September" },
  { value: "10", label: "October" },
  { value: "11", label: "November" },
  { value: "12", label: "December" },
] as const;

export function MonthSelector({
  selectedMonth,
  currentMonth,
  syncedMonths,
}: {
  /** Active reporting month as YYYY-MM. */
  selectedMonth: string;
  /** Current calendar month in Asia/Kolkata as YYYY-MM. */
  currentMonth: string;
  /** Synced months as YYYY-MM-DD (periodStart), newest first. */
  syncedMonths: readonly string[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const syncedSet = new Set(syncedMonths.map((m) => m.slice(0, 7)));
  const years = buildSelectableYears(selectedMonth, syncedMonths, currentMonth);
  const selectedYear = selectedMonth.slice(0, 4);
  const selectedMonthNum = selectedMonth.slice(5, 7);

  const prevMonth = shiftMonth(selectedMonth, -1);
  const nextMonth = shiftMonth(selectedMonth, 1);
  const isAtCurrentMonth = selectedMonth >= currentMonth;
  const isSelectedSynced = syncedSet.has(selectedMonth);

  function navigateTo(monthYm: string) {
    startTransition(() => {
      router.push(`/finance-summary?month=${monthYm}`);
    });
  }

  return (
    <div
      role="region"
      aria-label="Reporting month selector"
      className={cn(
        "flex flex-wrap items-center justify-between gap-2.5 rounded-xl border bg-card p-3 shadow-xs",
        pending && "opacity-75",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-touch w-touch md:h-8 md:w-8"
          aria-label="Previous month"
          disabled={pending}
          onClick={() => navigateTo(prevMonth)}
        >
          <ChevronLeft aria-hidden="true" className="size-4" />
        </Button>

        <div className="flex items-center gap-1.5">
          <Select
            value={selectedMonthNum}
            disabled={pending}
            onValueChange={(monthPart) => navigateTo(`${selectedYear}-${monthPart}`)}
          >
            <SelectTrigger aria-label="Select month" className="h-touch min-w-34 md:h-8">
              <Calendar aria-hidden="true" className="size-3.5 text-muted-foreground" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MONTHS.map((m) => {
                const candidate = `${selectedYear}-${m.value}`;
                const synced = syncedSet.has(candidate);
                return (
                  <SelectItem key={m.value} value={m.value}>
                    <span className="flex items-center gap-2">
                      <span>{m.label}</span>
                      {synced ? (
                        <span className="text-caption text-muted-foreground">· Synced</span>
                      ) : null}
                    </span>
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>

          <Select
            value={selectedYear}
            disabled={pending}
            onValueChange={(yearPart) => navigateTo(`${yearPart}-${selectedMonthNum}`)}
          >
            <SelectTrigger aria-label="Select year" className="h-touch min-w-22 md:h-8">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {years.map((year) => (
                <SelectItem key={year} value={String(year)}>
                  {year}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-touch w-touch md:h-8 md:w-8"
          aria-label="Next month"
          disabled={pending || isAtCurrentMonth}
          onClick={() => navigateTo(nextMonth)}
        >
          <ChevronRight aria-hidden="true" className="size-4" />
        </Button>

        <Button
          type="button"
          variant={selectedMonth === currentMonth ? "secondary" : "outline"}
          className="h-touch md:h-8"
          disabled={pending || selectedMonth === currentMonth}
          onClick={() => navigateTo(currentMonth)}
        >
          Current month
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={isSelectedSynced ? "success" : "neutral"}>
          {isSelectedSynced ? "Synced" : "Not synced"}
        </Badge>
        {syncedMonths.length > 0 ? (
          <span className="text-caption text-muted-foreground">
            {syncedMonths.length} {syncedMonths.length === 1 ? "period" : "periods"} available
          </span>
        ) : null}
      </div>
    </div>
  );
}
