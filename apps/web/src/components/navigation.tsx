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
import { type KeyboardEvent, useId, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { SIDEBAR_COLLAPSED_ATTRIBUTE, SIDEBAR_STORAGE_KEY } from "@/lib/sidebar";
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

/** Sections of the sidebar; items not built yet come last in their section. */
const NAV_SECTIONS: readonly { label: string; items: readonly NavItem[] }[] = [
  {
    label: "Operations",
    items: [
      { label: "Dashboard", icon: LayoutDashboard, href: "/" },
      { label: "Orders", icon: Package, href: "/orders" },
      { label: "Returns to mark", icon: Undo2, href: "/returns-to-mark" },
      { label: "Shipping", icon: Truck },
    ],
  },
  {
    label: "Finance",
    items: [
      { label: "Finance", icon: Wallet, href: "/finance" },
      { label: "Monthly summary", icon: CalendarRange, href: "/finance-summary" },
      { label: "SKU Costs", icon: Boxes, href: "/sku-costs" },
      { label: "GST and Tax", icon: Landmark },
    ],
  },
  {
    label: "System",
    items: [
      { label: "Data quality", icon: ClipboardCheck, href: "/data-quality" },
      { label: "Sync health", icon: HeartPulse, href: "/sync-health" },
      { label: "Settings", icon: Settings },
    ],
  },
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
  "flex h-touch items-center gap-2.5 overflow-hidden rounded-lg px-4 text-body font-medium whitespace-nowrap transition-colors md:h-8 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

/** Text that fades out in the collapsed desktop sidebar, in step with its width transition. */
const fadeClass = "transition-opacity duration-200 ease-in-out sidebar-collapsed:opacity-0";

/** Arrow Up/Down, Home and End move focus between the links of a menu. */
function moveLinkFocus(event: KeyboardEvent<HTMLElement>) {
  const links = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>("a[href]")];
  const index = links.findIndex((link) => link === document.activeElement);
  const targets: Record<string, number> = {
    ArrowDown: index + 1,
    ArrowUp: index - 1,
    Home: 0,
    End: links.length - 1,
  };
  const target = targets[event.key];
  if (index === -1 || target === undefined) return;
  event.preventDefault();
  links[(target + links.length) % links.length]?.focus();
}

function NavList({
  collapsed,
  onNavigate,
}: {
  /** Set by the desktop sidebar only; the drawer leaves it undefined and never fades its text. */
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const headingId = useId();
  const fade = collapsed === undefined ? undefined : fadeClass;

  return (
    <div className="flex flex-col gap-4" onKeyDown={moveLinkFocus}>
      {NAV_SECTIONS.map((section, index) => (
        <div key={section.label} role="group" aria-labelledby={`${headingId}-${index}`}>
          <p
            id={`${headingId}-${index}`}
            className={cn(
              "overflow-hidden px-4 pb-1 text-caption font-semibold whitespace-nowrap text-muted-foreground",
              fade,
            )}
          >
            {section.label}
          </p>
          <ul className="flex flex-col gap-1">
            {section.items.map(({ label, icon: Icon, href }) => {
              if (!href) {
                return (
                  <li key={label}>
                    <span
                      aria-disabled="true"
                      className={cn(itemClass, "cursor-not-allowed text-muted-foreground")}
                    >
                      <Icon aria-hidden="true" className="size-4 shrink-0" />
                      <span className={cn("flex-1", fade)}>{label}</span>
                      <Badge variant="outline" className={cn("text-muted-foreground", fade)}>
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
                  )}
                >
                  <Icon aria-hidden="true" className="size-4 shrink-0" />
                  <span className={fade}>{label}</span>
                </Link>
              );

              return (
                <li key={label}>
                  {/* Always wrapped, so toggling keeps the same link element and its label fades. */}
                  <Tooltip>
                    <TooltipTrigger asChild>{link}</TooltipTrigger>
                    {collapsed ? <TooltipContent side="right">{label}</TooltipContent> : null}
                  </Tooltip>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

// The collapsed state lives on <html> (set before first paint by SIDEBAR_INIT_SCRIPT), so CSS
// styles it without a flash; React subscribes to it for ARIA and tooltips.
const collapsedListeners = new Set<() => void>();

function subscribeCollapsed(listener: () => void) {
  collapsedListeners.add(listener);
  return () => {
    collapsedListeners.delete(listener);
  };
}

function readCollapsed() {
  return document.documentElement.hasAttribute(SIDEBAR_COLLAPSED_ATTRIBUTE);
}

function applyCollapsed(collapsed: boolean) {
  document.documentElement.toggleAttribute(SIDEBAR_COLLAPSED_ATTRIBUTE, collapsed);
  collapsedListeners.forEach((listener) => listener());
}

function readSavedCollapsed() {
  try {
    return localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
  } catch {
    return false; // Storage blocked: start expanded.
  }
}

function saveCollapsed(collapsed: boolean) {
  try {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? "1" : "0");
  } catch {
    // Storage blocked: the state still applies until the next page load.
  }
}

/** Desktop sidebar (md and up) that collapses to icons. */
export function SidebarNav() {
  const collapsed = useSyncExternalStore(subscribeCollapsed, readCollapsed, () => false);

  // In development, Strict Mode's remount clears the attribute the head script set on <html>;
  // re-apply it before paint. No-op in production.
  useLayoutEffect(() => {
    const saved = readSavedCollapsed();
    if (saved !== readCollapsed()) applyCollapsed(saved);
  }, []);

  // The in-flow spacer and the fixed panel run the same width transition, so the content beside
  // the spacer resizes in step with the panel.
  const widthClass =
    "w-sidebar transition-[width] duration-200 ease-in-out sidebar-collapsed:w-sidebar-icon";

  return (
    <div className={cn("hidden shrink-0 md:block", widthClass)}>
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex flex-col overflow-hidden border-r bg-card",
          widthClass,
        )}
      >
        {/* The toggle keeps its place from the right edge; in the 72px rail it is centred over
          the icons. The brand shrinks to nothing and fades. */}
        <div className="flex items-center border-b py-3 pr-5 pl-3">
          <div
            className={cn(
              "flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden whitespace-nowrap",
              fadeClass,
            )}
          >
            <BrandMark />
            <div className="min-w-0">
              <div className="text-body font-bold tracking-tight">{PRODUCT_NAME}</div>
              <div className="text-caption font-medium text-muted-foreground">
                {PRODUCT_TAGLINE}
              </div>
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0"
            aria-controls="sidebar-navigation"
            aria-expanded={!collapsed}
            onClick={() => {
              applyCollapsed(!collapsed);
              saveCollapsed(!collapsed);
            }}
          >
            {/* Chosen by CSS, so the right icon shows before hydration too. */}
            <PanelLeftClose aria-hidden="true" className="sidebar-collapsed:hidden" />
            <PanelLeftOpen aria-hidden="true" className="hidden sidebar-collapsed:block" />
            <span className="sr-only">{collapsed ? "Expand sidebar" : "Collapse sidebar"}</span>
          </Button>
        </div>
        <nav
          id="sidebar-navigation"
          aria-label="Main"
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-3"
        >
          <NavList collapsed={collapsed} />
        </nav>
      </aside>
    </div>
  );
}

/** The current page's name in the phone top bar, where the sidebar and its active item are hidden. */
export function MobilePageTitle() {
  const pathname = usePathname();
  const label =
    NAV_SECTIONS.flatMap((section) => section.items).find(
      (item) => item.href && isActive(pathname, item.href),
    )?.label ?? PRODUCT_NAME;

  return <p className="min-w-0 flex-1 truncate text-body font-semibold md:hidden">{label}</p>;
}

/** Mobile drawer (below md) opened from the top bar. */
export function MobileNav() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const [shownPathname, setShownPathname] = useState(pathname);
  // Any route change (link, back or forward button) closes the drawer.
  if (pathname !== shownPathname) {
    setShownPathname(pathname);
    setOpen(false);
  }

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
