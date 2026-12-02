"use client";

import type { SellerAccountRef } from "@amazonxbaj/db";
import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** Switches the active seller account in the server-signed session when multiple accounts exist. */
export function AccountSwitcher({
  accounts,
  activeAccountId,
}: {
  accounts: SellerAccountRef[];
  activeAccountId: string | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  if (accounts.length <= 1 || !activeAccountId) {
    return null;
  }

  async function handleChange(sellerAccountId: string) {
    if (sellerAccountId === activeAccountId) return;
    setBusy(true);
    try {
      const response = await fetch("/api/session/account", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sellerAccountId }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as { error?: string } | null;
        toast.error(data?.error ?? `Could not switch account (${response.status})`);
        return;
      }
      router.refresh();
    } catch {
      toast.error("Could not reach the server");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Select value={activeAccountId} onValueChange={handleChange} disabled={busy}>
      <SelectTrigger aria-label="Seller account" className="h-touch w-44 md:h-8">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {accounts.map((account) => (
          <SelectItem key={account.id} value={account.id}>
            {account.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Ends the current operator session and returns to /login. */
export function SignOutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function handleSignOut() {
    setBusy(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-touch min-w-touch gap-1.5 md:h-8"
      disabled={busy}
      onClick={handleSignOut}
    >
      <LogOut aria-hidden="true" className="size-4" />
      {/* Icon only on phones, to leave room for the page name; still named for screen readers. */}
      <span className="sr-only sm:not-sr-only">Sign out</span>
    </Button>
  );
}
