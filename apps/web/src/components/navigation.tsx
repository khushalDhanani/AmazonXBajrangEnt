"use client";

import {
  Boxes,
  CalendarRange,
  ClipboardCheck,
  HeartPulse,
  Landmark,
  LayoutDashboard,
  type LucideIcon,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  ReceiptIndianRupee,
  Settings,
  Truck,
  Undo2,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

interface NavItem {
  label: string;
  icon: LucideIcon;
  /** Items without an href are not built yet: shown disabled with a "Soon" label, never linked. */
  href?: string;
}

const NAV_ITEMS: readonly NavItem[] = [
  { label: "Dashboard", icon: LayoutDashboard, href: "/" },
  { label: "Orders", icon: Package, href: "/orders" },
  { label: "Shipping", icon: Truck },
  { label: "Finance", icon: Wallet, href: "/finance" },
  { label: "Monthly summary", icon: CalendarRange, href: "/finance-summary" },
  { label: "Returns to mark", icon: Undo2, href: "/returns-to-mark" },
  { label: "Data quality", icon: ClipboardCheck, href: "/data-quality" },
  { label: "Sync health", icon: HeartPulse, href: "/sync-health" },
  { label: "SKU Costs", icon: Boxes, href: "/sku-costs" },
  { label: "GST and Tax", icon: Landmark },
  { label: "Settings", icon: Settings },
];

const PRODUCT_NAME = "Seller Dashboard";
const PRODUCT_TAGLINE = "Amazon India";

function BrandMark() {
  return (
    <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
      <ReceiptIndianRupee aria-hidden="true" className="size-5" />
    </div>
  );
}

function isActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

const itemClass =
  "flex h-touch items-center gap-2.5 rounded-lg px-3 text-body font-medium transition-colors md:h-8 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

function NavList({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();

  return (
    <ul className="flex flex-col gap-1">
      {NAV_ITEMS.map(({ label, icon: Icon, href }) => {
        if (!href) {
          return (
            <li key={label}>
              <span
                aria-disabled="true"
                className={cn(
                  itemClass,
                  "cursor-not-allowed text-muted-foreground",
                  collapsed && "justify-center px-0",
                )}
              >
                <Icon aria-hidden="true" className="size-4 shrink-0" />
                <span className={cn("flex-1", collapsed && "sr-only")}>{label}</span>
                <Badge
                  variant="outline"
                  className={cn("text-muted-foreground", collapsed && "sr-only")}
                >
                  Soon
                </Badge>
              </span>
            </li>
          );
        }

        const active = isActive(pathname, href);
        const link = (
          <Link
            href={href}
            aria-current={active ? "page" : undefined}
            onClick={onNavigate}
            className={cn(
              itemClass,
              "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
              active &&
                "bg-primary text-primary-foreground shadow-2xs hover:bg-primary hover:text-primary-foreground",
              collapsed && "justify-center px-0",
            )}
          >
            <Icon aria-hidden="true" className="size-4 shrink-0" />
            <span className={cn(collapsed && "sr-only")}>{label}</span>
          </Link>
        );

        return (
          <li key={label}>
            {collapsed ? (
              <Tooltip>
                <TooltipTrigger asChild>{link}</TooltipTrigger>
                <TooltipContent side="right">{label}</TooltipContent>
              </Tooltip>
            ) : (
              link
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Desktop sidebar (md and up) that collapses to icons. */
export function SidebarNav() {
  const [collapsed, setCollapsed] = useState(false);

  return (
    <aside
      className={cn(
        "sticky top-0 hidden h-svh shrink-0 flex-col border-r bg-card md:flex",
        collapsed ? "w-16" : "w-60",
      )}
    >
      <div
        className={cn(
          "flex gap-2.5 border-b px-3 py-3",
          collapsed ? "flex-col items-center" : "items-center",
        )}
      >
        <BrandMark />
        <div className={cn("min-w-0 flex-1", collapsed && "sr-only")}>
          <div className="text-lead font-bold tracking-tight">{PRODUCT_NAME}</div>
          <div className="text-caption font-medium text-muted-foreground">{PRODUCT_TAGLINE}</div>
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-controls="sidebar-navigation"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((value) => !value)}
        >
          {collapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
          <span className="sr-only">{collapsed ? "Expand sidebar" : "Collapse sidebar"}</span>
        </Button>
      </div>
      <nav id="sidebar-navigation" aria-label="Main" className="p-3">
        <NavList collapsed={collapsed} />
      </nav>
    </aside>
  );
}

/** Mobile drawer (below md) opened from the top bar. */
export function MobileNav() {
  const [open, setOpen] = useState(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="size-touch md:hidden">
          <Menu aria-hidden="true" />
          <span className="sr-only">Open navigation</span>
        </Button>
      </SheetTrigger>
      <SheetContent side="left" className="w-60 gap-2 p-3">
        <SheetHeader className="flex-row items-center gap-2.5 px-1 py-2">
          <BrandMark />
          <SheetTitle className="text-lead font-bold tracking-tight">{PRODUCT_NAME}</SheetTitle>
        </SheetHeader>
        <nav aria-label="Main">
          <NavList onNavigate={() => setOpen(false)} />
        </nav>
      </SheetContent>
    </Sheet>
  );
}
