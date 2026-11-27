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
        <header className="sticky top-0 z-30 flex min-h-12 flex-wrap items-center gap-2 border-b bg-card/95 px-3 py-1.5 backdrop-blur-xs lg:px-5">
          <MobileNav />
          <div className="ml-auto flex items-center gap-3">
            <ApiHealthIndicator />
            <ThemeToggle />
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
