import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { getDb } from "@/server/db";
import { requirePageSession, safeResolveSellerAccounts } from "@/server/session";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await requirePageSession();
  const { accounts, activeAccount } = await safeResolveSellerAccounts(getDb(), session);
  return (
    <AppShell accounts={accounts} activeAccountId={activeAccount?.id ?? null}>
      {children}
    </AppShell>
  );
}
