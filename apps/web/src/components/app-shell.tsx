import type { SellerAccountRef } from "@amazonxbaj/db";
import type { ReactNode } from "react";
import { ApiHealthIndicator } from "@/components/api-health-indicator";
import { MobileNav, MobilePageTitle, SidebarNav } from "@/components/navigation";
import { AccountSwitcher, SignOutButton } from "@/components/session-controls";
import { ThemeToggle } from "@/components/theme-toggle";

export function AppShell({
  children,
  accounts = [],
  activeAccountId = null,
}: {
  children: ReactNode;
  accounts?: SellerAccountRef[];
  activeAccountId?: string | null;
}) {
  return (
    <div className="flex min-h-svh">
      <a
        href="#main-content"
        className="sr-only rounded-md bg-primary px-4 py-2 text-body font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50"
      >
        Skip to content
      </a>
      <SidebarNav />
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Opaque, no backdrop blur: the content under it resizes on every sidebar frame. */}
        <header className="sticky top-0 z-30 flex min-h-topbar flex-wrap items-center gap-1 border-b bg-card px-3 py-1.5 sm:gap-2 lg:px-5">
          <MobileNav />
          <MobilePageTitle />
          <div className="ml-auto flex flex-wrap items-center gap-2 sm:gap-3">
            <ApiHealthIndicator />
            <ThemeToggle />
            <AccountSwitcher accounts={accounts} activeAccountId={activeAccountId} />
            <SignOutButton />
          </div>
        </header>
        <main
          id="main-content"
          tabIndex={-1}
          className="min-w-0 flex-1 p-3 focus:outline-none lg:p-5"
        >
          <div className="flex w-full flex-col gap-4">{children}</div>
        </main>
      </div>
    </div>
  );
}
