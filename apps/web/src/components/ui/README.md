# src/components/ui

## Overview

shadcn-style primitives (Radix UI + `class-variance-authority`) styled only with the tokens in `src/app/globals.css`.

## Interface

- `badge.tsx`: `Badge`, `badgeVariants`: status tones `success`, `warning`, `danger`, `info`, `neutral`, plus shadcn variants `default`, `secondary`, `destructive`, `outline`, `ghost`, `link` (`badge.tsx:11-20`).
- `button.tsx`: `Button`, `buttonVariants`.
- `card.tsx`: `Card`, `CardHeader`, `CardFooter`, `CardTitle`, `CardAction`, `CardDescription`, `CardContent`.
- `table.tsx`: `Table`, `TableHeader`, `TableBody`, `TableFooter`, `TableHead`, `TableRow`, `TableCell`, `TableCaption`.
- `tabs.tsx`: `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent`, `tabsListVariants`.
- `dialog.tsx`: `Dialog`, `DialogClose`, `DialogContent`, `DialogDescription`, `DialogFooter`, `DialogHeader`, `DialogOverlay`, `DialogPortal`, `DialogTitle`, `DialogTrigger`.
- `sheet.tsx`: `Sheet`, `SheetTrigger`, `SheetClose`, `SheetContent`, `SheetHeader`, `SheetFooter`, `SheetTitle`, `SheetDescription`.
- `dropdown-menu.tsx`: `DropdownMenu`, `DropdownMenuPortal`, `DropdownMenuTrigger`, `DropdownMenuContent`, `DropdownMenuGroup`, `DropdownMenuLabel`, `DropdownMenuItem`, `DropdownMenuCheckboxItem`, `DropdownMenuRadioGroup`, `DropdownMenuRadioItem`, `DropdownMenuSeparator`, `DropdownMenuShortcut`, `DropdownMenuSub`, `DropdownMenuSubTrigger`, `DropdownMenuSubContent`.
- `select.tsx`: `Select`, `SelectContent`, `SelectGroup`, `SelectItem`, `SelectLabel`, `SelectScrollDownButton`, `SelectScrollUpButton`, `SelectSeparator`, `SelectTrigger`, `SelectValue`.
- `tooltip.tsx` (`Tooltip`, `TooltipContent`, `TooltipProvider`, `TooltipTrigger`).
- `input.tsx:Input`, `separator.tsx:Separator`, `skeleton.tsx:Skeleton`, `sonner.tsx:Toaster`.

## Invariants

- No hardcoded colours. The five status tones use `status-*` tokens; the shadcn variants use theme tokens such as `secondary` and `destructive` (`badge.tsx:badgeVariants`). Status badges use only the five tones (AGENTS.md).
- Only token type sizes; sole exception is the mobile `text-base` on `input.tsx` (prevents iOS focus zoom), per AGENTS.md.

## Side Effects

- None.

## Verification

- Run: `pnpm --filter @amazonxbaj/web test`
