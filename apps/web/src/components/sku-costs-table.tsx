"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { parseInrInput } from "@/lib/inr-input";
import { formatText } from "@/lib/format";

export interface SkuCostRowView {
  sellerAccountId: string;
  sellerAccountName: string;
  sku: string;
  asin: string | null;
  title: string | null;
  cogsInput: string;
  packagingInput: string;
  updatedAtLabel: string | null;
}

interface RowDraft {
  cogs: string;
  packaging: string;
  saving: boolean;
  error: string | null;
}

export async function postSkuCost(payload: {
  sellerAccountId?: string;
  sku: string;
  cogs: string | null;
  packaging: string | null;
  gstRate?: string | null;
  gstMode?: "inclusive" | "exclusive" | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const response = await fetch("/api/sku-costs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await response.json().catch(() => null)) as { error?: string } | null;
  if (!response.ok) {
    return { ok: false, error: data?.error ?? `Request failed (${response.status})` };
  }
  return { ok: true };
}

export function SkuCostsTable({
  rows,
  accounts,
}: {
  rows: SkuCostRowView[];
  accounts: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [drafts, setDrafts] = useState<Record<string, RowDraft>>({});
  const [newSku, setNewSku] = useState("");
  const [newCogs, setNewCogs] = useState("");
  const [newPackaging, setNewPackaging] = useState("");
  const [newAccountId, setNewAccountId] = useState(accounts[0]?.id ?? "");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const keyFor = (row: Pick<SkuCostRowView, "sellerAccountId" | "sku">) =>
    `${row.sellerAccountId}\0${row.sku}`;

  function getDraft(row: SkuCostRowView): RowDraft {
    return (
      drafts[keyFor(row)] ?? {
        cogs: row.cogsInput,
        packaging: row.packagingInput,
        saving: false,
        error: null,
      }
    );
  }

  function setRowDraft(key: string, patch: Partial<RowDraft>, base: RowDraft) {
    setDrafts((prev) => ({
      ...prev,
      [key]: { ...base, ...prev[key], ...patch },
    }));
  }

  async function saveRow(row: SkuCostRowView) {
    const key = keyFor(row);
    const draft = getDraft(row);

    const parsedCogs = parseInrInput(draft.cogs, "COGS");
    if (!parsedCogs.ok) {
      setRowDraft(key, { error: parsedCogs.error }, draft);
      return;
    }
    const parsedPackaging = parseInrInput(draft.packaging, "Packaging cost");
    if (!parsedPackaging.ok) {
      setRowDraft(key, { error: parsedPackaging.error }, draft);
      return;
    }

    setRowDraft(key, { saving: true, error: null }, draft);
    const result = await postSkuCost({
      sellerAccountId: row.sellerAccountId,
      sku: row.sku,
      cogs: draft.cogs.trim() === "" ? null : draft.cogs.trim(),
      packaging: draft.packaging.trim() === "" ? null : draft.packaging.trim(),
    });

    if (!result.ok) {
      setRowDraft(key, { saving: false, error: result.error }, draft);
      return;
    }

    setRowDraft(key, { saving: false, error: null }, draft);
    toast.success(`Saved costs for ${row.sku}`);
    router.refresh();
  }

  async function handleAddSku(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const sku = newSku.trim();
    if (!sku) {
      setAddError("SKU is required");
      return;
    }
    const parsedCogs = parseInrInput(newCogs, "COGS");
    if (!parsedCogs.ok) {
      setAddError(parsedCogs.error);
      return;
    }
    const parsedPackaging = parseInrInput(newPackaging, "Packaging cost");
    if (!parsedPackaging.ok) {
      setAddError(parsedPackaging.error);
      return;
    }

    setAdding(true);
    setAddError(null);
    const result = await postSkuCost({
      sellerAccountId: newAccountId || accounts[0]?.id,
      sku,
      cogs: newCogs.trim() === "" ? null : newCogs.trim(),
      packaging: newPackaging.trim() === "" ? null : newPackaging.trim(),
    });
    setAdding(false);

    if (!result.ok) {
      setAddError(result.error);
      return;
    }

    setNewSku("");
    setNewCogs("");
    setNewPackaging("");
    toast.success(`Saved costs for ${sku}`);
    router.refresh();
  }

  const showAccountColumn = accounts.length > 1;

  return (
    <div className="space-y-4">
      <Card size="sm">
        <CardHeader>
          <CardTitle className="text-lead">Add or update SKU cost</CardTitle>
          <CardDescription>
            Enter unit COGS and packaging in INR. Leave blank for &ldquo;not entered&rdquo;; enter{" "}
            <span className="font-mono">0</span> for zero cost.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(e) => void handleAddSku(e)} className="flex flex-wrap items-end gap-2.5">
            {showAccountColumn ? (
              <div className="grid gap-1">
                <label htmlFor="add-sku-account" className="text-caption font-medium">
                  Account
                </label>
                <select
                  id="add-sku-account"
                  value={newAccountId}
                  onChange={(e) => setNewAccountId(e.target.value)}
                  className="h-touch rounded-lg border border-input bg-card px-2.5 text-body md:h-8"
                >
                  {accounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
            <div className="grid min-w-44 flex-1 gap-1">
              <label htmlFor="add-sku-code" className="text-caption font-medium">
                SKU
              </label>
              <Input
                id="add-sku-code"
                value={newSku}
                onChange={(e) => setNewSku(e.target.value)}
                placeholder="e.g. KURTI-RD-L"
                className="h-touch font-mono md:h-8"
              />
            </div>
            <div className="grid w-36 gap-1">
              <label htmlFor="add-sku-cogs" className="text-caption font-medium">
                COGS (₹)
              </label>
              <Input
                id="add-sku-cogs"
                inputMode="decimal"
                value={newCogs}
                onChange={(e) => setNewCogs(e.target.value)}
                placeholder="Not entered"
                className="h-touch md:h-8"
              />
            </div>
            <div className="grid w-36 gap-1">
              <label htmlFor="add-sku-packaging" className="text-caption font-medium">
                Packaging (₹)
              </label>
              <Input
                id="add-sku-packaging"
                inputMode="decimal"
                value={newPackaging}
                onChange={(e) => setNewPackaging(e.target.value)}
                placeholder="Not entered"
                className="h-touch md:h-8"
              />
            </div>
            <Button
              type="submit"
              disabled={adding || accounts.length === 0}
              className="h-touch md:h-8"
            >
              {adding ? "Saving…" : "Save SKU cost"}
            </Button>
          </form>
          {addError ? (
            <p role="alert" className="mt-2 text-caption text-status-danger-fg">
              {addError}
            </p>
          ) : null}
        </CardContent>
      </Card>

      {rows.length === 0 ? (
        <EmptyState
          title="No SKUs synced yet"
          description="SKUs appear here automatically once orders are synced, or you can add one above."
        />
      ) : (
        <Table containerClassName="max-h-[calc(100svh-18rem)] min-h-48 overflow-auto rounded-xl border bg-card shadow-xs">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {showAccountColumn ? (
                <TableHead className="sticky top-0 z-10 bg-card">Account</TableHead>
              ) : null}
              <TableHead className="sticky top-0 z-10 bg-card">SKU</TableHead>
              <TableHead className="sticky top-0 z-10 bg-card">Product</TableHead>
              <TableHead className="sticky top-0 z-10 bg-card">COGS (₹)</TableHead>
              <TableHead className="sticky top-0 z-10 bg-card">Packaging (₹)</TableHead>
              <TableHead className="sticky top-0 z-10 bg-card">Last updated</TableHead>
              <TableHead className="sticky top-0 z-10 bg-card text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const key = keyFor(row);
              const draft = getDraft(row);
              return (
                <TableRow key={key}>
                  {showAccountColumn ? <TableCell>{row.sellerAccountName}</TableCell> : null}
                  <TableCell className="font-mono text-caption font-semibold">{row.sku}</TableCell>
                  <TableCell className="max-w-72 truncate" title={row.title ?? undefined}>
                    {formatText(row.title)}
                  </TableCell>
                  <TableCell className="min-w-32">
                    <Input
                      aria-label={`COGS for ${row.sku}`}
                      inputMode="decimal"
                      value={draft.cogs}
                      onChange={(e) =>
                        setRowDraft(key, { cogs: e.target.value, error: null }, draft)
                      }
                      placeholder="Not entered"
                      className="h-touch w-28 md:h-8"
                    />
                  </TableCell>
                  <TableCell className="min-w-32">
                    <Input
                      aria-label={`Packaging for ${row.sku}`}
                      inputMode="decimal"
                      value={draft.packaging}
                      onChange={(e) =>
                        setRowDraft(key, { packaging: e.target.value, error: null }, draft)
                      }
                      placeholder="Not entered"
                      className="h-touch w-28 md:h-8"
                    />
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {row.updatedAtLabel ?? "Not entered"}
                    {draft.error ? (
                      <p role="alert" className="mt-1 text-caption text-status-danger-fg">
                        {draft.error}
                      </p>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={draft.saving}
                      onClick={() => void saveRow(row)}
                      className="h-touch md:h-8"
                    >
                      {draft.saving ? "Saving…" : "Save"}
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
