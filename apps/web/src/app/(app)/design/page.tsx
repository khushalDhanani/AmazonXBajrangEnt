import { Package } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import {
  ORDER_STATUSES,
  PACKAGE_STATUSES,
  StatusBadge,
  type StatusTone,
} from "@/components/status-badge";
import { TableSkeleton } from "@/components/table-skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatDateTime, formatINR, formatRelativeDeadline } from "@/lib/format";
import { ErrorStateDemo, ToastDemo } from "./interactive-demos";

export const metadata: Metadata = { title: "Design system · Amazon India Seller Dashboard" };

const COLOUR_TOKENS: { name: string; className: string }[] = [
  { name: "background", className: "bg-background" },
  { name: "foreground", className: "bg-foreground" },
  { name: "card", className: "bg-card" },
  { name: "muted", className: "bg-muted" },
  { name: "muted-foreground", className: "bg-muted-foreground" },
  { name: "foreground-subtle", className: "bg-foreground-subtle" },
  { name: "primary", className: "bg-primary" },
  { name: "primary-foreground", className: "bg-primary-foreground" },
  { name: "secondary", className: "bg-secondary" },
  { name: "destructive", className: "bg-destructive" },
  { name: "border", className: "bg-border" },
  { name: "input", className: "bg-input" },
  { name: "ring (focus)", className: "bg-ring" },
  { name: "overlay", className: "bg-overlay" },
];

const TONES: StatusTone[] = ["success", "warning", "danger", "info", "neutral"];

const CHART_TOKENS: { name: string; className: string }[] = [
  { name: "chart-primary", className: "bg-chart-primary" },
  { name: "chart-positive", className: "bg-chart-positive" },
  { name: "chart-secondary", className: "bg-chart-secondary" },
  { name: "chart-payout", className: "bg-chart-payout" },
  { name: "chart-muted", className: "bg-chart-muted" },
  { name: "chart-grid", className: "bg-chart-grid" },
  { name: "chart-axis", className: "bg-chart-axis" },
];

const TYPE_SCALE: { name: string; className: string }[] = [
  { name: "display", className: "text-display font-semibold" },
  { name: "heading", className: "text-heading font-semibold" },
  { name: "title", className: "text-title font-semibold" },
  { name: "lead", className: "text-lead" },
  { name: "body", className: "text-body" },
  { name: "caption", className: "text-caption" },
];

const RADII: { name: string; className: string }[] = [
  { name: "sm", className: "rounded-sm" },
  { name: "md", className: "rounded-md" },
  { name: "lg", className: "rounded-lg" },
  { name: "xl", className: "rounded-xl" },
  { name: "2xl", className: "rounded-2xl" },
];

const SHADOWS: { name: string; className: string }[] = [
  { name: "xs", className: "shadow-xs" },
  { name: "sm", className: "shadow-sm" },
  { name: "md", className: "shadow-md" },
  { name: "lg", className: "shadow-lg" },
];

const SPACING: { name: string; className: string }[] = [
  { name: "gutter (1rem)", className: "w-gutter" },
  { name: "section (1.5rem)", className: "w-section" },
  { name: "page (2rem)", className: "w-page" },
  { name: "touch (2.75rem)", className: "w-touch" },
];

const SAMPLE_NOW = new Date("2026-11-27T12:00:00.000Z");

/** `example` marks sections whose numbers, IDs and messages are invented samples, not real data. */
function GuideSection({
  title,
  example = false,
  children,
}: {
  title: string;
  example?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <h2 className="flex items-center gap-2 text-title font-semibold">
        {title}
        {example ? <Badge variant="outline">Example data</Badge> : null}
      </h2>
      {children}
    </section>
  );
}

function ThemePreview({ theme }: { theme: "light" | "dark" }) {
  return (
    <div className={`${theme} space-y-4 rounded-xl border bg-background p-gutter text-foreground`}>
      <p className="text-body font-semibold capitalize">{theme} theme</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {COLOUR_TOKENS.map((token) => (
          <div key={token.name} className="space-y-1">
            <div className={`h-8 rounded-md border ${token.className}`} />
            <p className="text-caption text-muted-foreground">{token.name}</p>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {TONES.map((tone) => (
          <Badge key={tone} variant={tone}>
            {tone}
          </Badge>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {CHART_TOKENS.map((token) => (
          <div key={token.name} className="flex items-center gap-2">
            <span className={`size-3 rounded-sm ${token.className}`} />
            <span className="text-caption text-muted-foreground">{token.name}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function DesignPage() {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }

  return (
    <>
      <PageHeader
        title="Design system"
        description="Development-only reference for tokens and components. Values marked Example data are invented samples, not real orders. Use the theme toggle to check every component in both themes."
        actions={<Badge variant="outline">Dev only</Badge>}
      />

      <GuideSection title="Colour tokens">
        <div className="grid gap-gutter lg:grid-cols-2">
          <ThemePreview theme="light" />
          <ThemePreview theme="dark" />
        </div>
      </GuideSection>

      <GuideSection title="Type scale (Inter, tabular numbers)" example>
        <div className="space-y-2 rounded-xl border bg-card shadow-xs p-gutter">
          {TYPE_SCALE.map((step) => (
            <p key={step.name} className={step.className}>
              {step.name}: Orders ₹1,23,456.78 · 0123456789
            </p>
          ))}
        </div>
      </GuideSection>

      <GuideSection title="Radius, shadow and spacing">
        <div className="grid gap-gutter md:grid-cols-3">
          <div className="flex flex-wrap gap-3">
            {RADII.map((radius) => (
              <div
                key={radius.name}
                className={`flex size-14 items-center justify-center border bg-card text-caption ${radius.className}`}
              >
                {radius.name}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-3">
            {SHADOWS.map((shadow) => (
              <div
                key={shadow.name}
                className={`flex size-14 items-center justify-center rounded-md bg-card text-caption ${shadow.className}`}
              >
                {shadow.name}
              </div>
            ))}
          </div>
          <div className="space-y-2">
            {SPACING.map((step) => (
              <div key={step.name} className="flex items-center gap-3">
                <div className={`h-3 rounded-sm bg-primary ${step.className}`} />
                <span className="text-caption text-muted-foreground">{step.name}</span>
              </div>
            ))}
          </div>
        </div>
      </GuideSection>

      <GuideSection title="Status badges">
        <div className="space-y-3 rounded-xl border bg-card shadow-xs p-gutter">
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-20 text-caption text-muted-foreground">Order</span>
            {ORDER_STATUSES.map((status) => (
              <StatusBadge key={status} kind="order" status={status} />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-20 text-caption text-muted-foreground">Package</span>
            {PACKAGE_STATUSES.map((status) => (
              <StatusBadge key={status} kind="package" status={status} />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-20 text-caption text-muted-foreground">Derived</span>
            <StatusBadge kind="return" status="PARTIALLY_RETURNED" />
            <StatusBadge kind="return" status="RETURNED" />
            <StatusBadge kind="delivery" status="DELIVERED" />
            <StatusBadge kind="delivery" status="UNKNOWN" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-20 text-caption text-muted-foreground">Unknown</span>
            <StatusBadge kind="order" status="SOME_NEW_STATUS" />
          </div>
        </div>
      </GuideSection>

      <GuideSection title="Formatters" example>
        <ul className="space-y-1 rounded-xl border bg-card shadow-xs p-gutter text-body">
          <li>formatINR(12345678) → {formatINR(12345678)}</li>
          <li>formatINR(-9999) → {formatINR(-9999)}</li>
          <li>
            formatDateTime(&quot;2026-11-27T08:00:00Z&quot;) →{" "}
            {formatDateTime("2026-11-27T08:00:00Z")}
          </li>
          {["2026-11-27T09:00:00Z", "2026-11-27T17:00:00Z", "2026-11-29T13:00:00Z"].map((iso) => {
            const deadline = formatRelativeDeadline(iso, SAMPLE_NOW);
            return (
              <li key={iso}>
                formatRelativeDeadline → {deadline.label} ({deadline.tone})
              </li>
            );
          })}
        </ul>
      </GuideSection>

      <GuideSection title="Buttons and badges">
        <div className="flex flex-wrap gap-2">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Destructive</Button>
          <Button variant="link">Link</Button>
          <Button disabled>Disabled</Button>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge>Default</Badge>
          <Badge variant="secondary">Secondary</Badge>
          <Badge variant="outline">Outline</Badge>
          <Badge variant="destructive">Destructive</Badge>
        </div>
      </GuideSection>

      <GuideSection title="Form controls">
        <div className="grid gap-gutter sm:grid-cols-2">
          <div className="grid gap-1.5">
            <label htmlFor="design-input" className="text-caption font-medium">
              Input
            </label>
            <Input id="design-input" placeholder="Order ID" />
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="design-select" className="text-caption font-medium">
              Select
            </label>
            <Select>
              <SelectTrigger id="design-select" className="w-full">
                <SelectValue placeholder="Choose a status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="UNSHIPPED">Unshipped</SelectItem>
                <SelectItem value="SHIPPED">Shipped</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </GuideSection>

      <GuideSection title="Tabs, card and separator">
        <Tabs defaultValue="first">
          <TabsList>
            <TabsTrigger value="first">First</TabsTrigger>
            <TabsTrigger value="second">Second</TabsTrigger>
          </TabsList>
          <TabsContent value="first">
            <Card>
              <CardHeader>
                <CardTitle>Card title</CardTitle>
                <CardDescription>Card description text.</CardDescription>
              </CardHeader>
              <CardContent>
                <p className="text-body">Card content.</p>
                <Separator className="my-3" />
                <p className="text-body text-muted-foreground">Below a separator.</p>
              </CardContent>
            </Card>
          </TabsContent>
          <TabsContent value="second">
            <p className="text-body">Second tab content.</p>
          </TabsContent>
        </Tabs>
      </GuideSection>

      <GuideSection title="Table" example>
        <div className="rounded-xl border bg-card shadow-xs">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Order ID</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Amount</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell className="font-mono">408-0000000-0000001</TableCell>
                <TableCell>
                  <StatusBadge kind="order" status="UNSHIPPED" />
                </TableCell>
                <TableCell className="text-right">{formatINR(94400)}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-mono">408-0000000-0000002</TableCell>
                <TableCell>
                  <StatusBadge kind="order" status="SHIPPED" />
                </TableCell>
                <TableCell className="text-right">{formatINR(-5000)}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      </GuideSection>

      <GuideSection title="Overlays" example>
        <div className="flex flex-wrap gap-2">
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline">Open dialog</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Dialog title</DialogTitle>
                <DialogDescription>Dialogs trap focus and close with Escape.</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button>Confirm</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="outline">Open sheet</Button>
            </SheetTrigger>
            <SheetContent>
              <SheetHeader>
                <SheetTitle>Sheet title</SheetTitle>
                <SheetDescription>Sheets slide in from the edge.</SheetDescription>
              </SheetHeader>
            </SheetContent>
          </Sheet>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">Open menu</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuLabel>Actions</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem>First action</DropdownMenuItem>
              <DropdownMenuItem>Second action</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="outline">Hover or focus me</Button>
            </TooltipTrigger>
            <TooltipContent>Tooltip text</TooltipContent>
          </Tooltip>
        </div>
        <ToastDemo />
      </GuideSection>

      <GuideSection title="Page building blocks" example>
        <div className="grid gap-gutter sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label="With value"
            value={formatINR(12345678)}
            description="Example description"
            icon={Package}
          />
          <StatCard label="Without value" icon={Package} />
        </div>
        <EmptyState title="Empty state" description="Shown when there is nothing to display." />
        <ErrorStateDemo />
        <div className="space-y-2">
          <Skeleton className="h-4 w-48" />
          <TableSkeleton rows={3} columns={4} />
        </div>
      </GuideSection>
    </>
  );
}
