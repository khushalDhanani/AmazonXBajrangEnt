import type { ReactNode } from "react";
import { ApiHealthIndicator } from "@/components/api-health-indicator";
import { MobileNav, SidebarNav } from "@/components/navigation";
import { ThemeToggle } from "@/components/theme-toggle";

export function AppShell({ children }: { children: ReactNode }) {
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
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/95 px-gutter backdrop-blur md:px-page">
          <MobileNav />
          <div className="ml-auto flex items-center gap-3">
            <ApiHealthIndicator />
            <ThemeToggle />
          </div>
        </header>
        <main
          id="main-content"
          tabIndex={-1}
          className="min-w-0 flex-1 px-gutter py-section focus:outline-none md:px-page"
        >
          <div className="mx-auto flex max-w-7xl flex-col gap-section">{children}</div>
        </main>
      </div>
    </div>
  );
}
