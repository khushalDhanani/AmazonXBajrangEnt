# Order Detail UX Audit (`ORDER_DETAIL_UX_AUDIT.md`)

**Target URL:** `http://127.0.0.1:3001/orders/53d10486-614a-4f10-9ad8-d86cee9105a9`  
**Audit Date:** 2026-12-10  
**Scope:** Existing architecture, data/financial flow, UX audit, and proposed redesign plan. No application code was modified in this audit phase.

---

## 1. Current Architecture

The order-detail page is a **Next.js 16 App Router Server Component** (`apps/web/src/app/(app)/orders/[orderId]/page.tsx`) that authenticates the user session, resolves the active seller account, and reads synchronized PostgreSQL data via `@amazonxbaj/db`.

- **Route:** `/orders/[orderId]` (`apps/web/src/app/(app)/orders/[orderId]/page.tsx`)
- **Rendering Strategy:**
  - `loadOrder(orderId)` (wrapped in React `cache()`) runs first so invalid UUIDs or missing/unauthorized orders immediately return HTTP 404 via `notFound()`.
  - `OrderHeader` renders immediately with order metadata and packages.
  - `FinanceSections` is wrapped in `<Suspense fallback={<FinanceSkeleton />}>` so the heavier `loadFinance(order)` query streams in after the header.
- **Boundary Rules:** All Amazon SP-API data is synced offline by `apps/worker`; the web UI reads strictly from PostgreSQL.

---

## 2. Existing Component Hierarchy

```text
OrderDetailPage (apps/web/src/app/(app)/orders/[orderId]/page.tsx)
├── Top Bar: Back to /orders Link + RefreshButton
├── OrderHeader (components/order-detail/order-header.tsx)
│   └── StatusBadge, Badge (programs)
└── Suspense (fallback: FinanceSkeleton)
    └── FinanceSections
        ├── OrderKpiStrip (components/order-detail/order-kpi-strip.tsx)
        ├── ProfitCard (components/order-detail/profit-card.tsx)
        │   └── Section -> buildProfitWaterfall()
        ├── Section ("Items and costs")
        │   ├── ItemsCostsTable (components/order-detail/items-costs-table.tsx)
        │   │   ├── ItemReturnMark (components/order-detail/item-return-mark.tsx)
        │   │   └── ItemCostForm (components/order-detail/item-cost-form.tsx)
        │   └── ReturnTreatment (components/order-detail/return-treatment.tsx) [when isReturned]
        ├── ShipmentSection (components/order-detail/shipment-section.tsx) [when packages > 0]
        └── DetailsGroup (components/order-detail/details-group.tsx) [collapsed <details>]
            ├── Order metadata <dl> + empty-state summary
            ├── FinanceLedger (components/order-detail/finance-ledger.tsx)
            │   └── Tabs (By item / By transaction) + Reconciliation alerts
            ├── ProceedsTable (Orders API proceedsLines)
            ├── ReturnsTable (orderReturns)
            └── RawPayloadToggle (components/order-detail/raw-payload-toggle.tsx)
```

---

## 3. API & Data Flow

### Server-Side Data Loading (Initial & Refresh)

1. `getOrderDetail(db, orderId, sellerAccountId)` (`packages/db/src/order-queries.ts:449`):
   - Queries `orders`, `orderItems`, `orderProceedsLines`, `orderPackages`, `orderReturns`, and `rawPayloads` (metadata only: `fetchedAt`).
2. `getOrderFinanceDetail(db, sellerAccountId, amazonOrderId, items, fulfillmentStatus)` (`packages/db/src/finance-summary.ts:1239`):
   - Queries `finTransactions` + `finBreakdownLines`, `skuCosts` (current), `skuCostVersions` (historical at order purchase time), `orderCostTreatments`, `orderItemCostTreatments`, and `orderReturns`.
   - Computes `summary` (`summarizeOrderFinances`), `reconciliations` (`reconcileTransaction`), `profit` (`computeOrderProfit`), and `supersededTransactionIds`.

### Client-Side Endpoints

- `POST /api/sku-costs`: Called by `ItemCostForm` (`postSkuCost`) to save per-SKU `cogsMinor`, `packagingMinor`, `gstRateBp`, `gstMode`, and optional `effectiveFrom` date, followed by `router.refresh()`.
- `POST /api/order-cost-treatment`: Called by `ItemReturnMark` and `ReturnTreatment` (`apps/web/src/app/api/order-cost-treatment/route.ts`) to save `recovered` / `lost` / `null` treatment and optional `returnedQuantity`, followed by `router.refresh()`.
- `GET /api/orders/[orderId]/raw-payload`: Called lazily by `RawPayloadToggle` (`apps/web/src/app/api/orders/[orderId]/raw-payload/route.ts`) only when the user opens the raw JSON `<details>` disclosure.

---

## 4. Financial Calculation Flow

| Figure                            | Source                           | Calculation / Rule                                                                            |
| --------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------- |
| **Customer paid**                 | API-provided (Finances)          | `productChargesMinor + taxMinor` (`waterfall.ts:36`)                                          |
| **Amazon fees**                   | API-provided (Finances)          | Sum of fee breakdown lines (`summary.amazonFeesMinor`)                                        |
| **Promotions**                    | API-provided (Finances)          | `summary.promoRebatesMinor` (shown when non-null)                                             |
| **TCS**                           | API-provided (Finances)          | `summary.tcsMinor` (deducted by Amazon in settlement)                                         |
| **Other order-level charges**     | API-provided (Finances)          | `summary.otherChargesMinor` (shown when non-null)                                             |
| **Amazon settlement**             | API-provided (Finances)          | `summary.netSettlementMinor` (labelled `deferred` when `summary.status === "deferred"`)       |
| **Unreconciled**                  | Internally calculated            | `netSettlementMinor - sumKnown(steps)` when non-zero (`waterfall.ts:78-87`)                   |
| **COGS / Packing / GST on costs** | Seller-input (`skuCostVersions`) | Historical cost version active at `order.createdTime`, adjusted by return treatment           |
| **Net GST payable**               | Internally calculated            | Output GST minus input GST on costs (`profit.netGstPayableMinor`; negative = carried forward) |
| **TCS added back (claimable)**    | Internally calculated            | `-profit.tcsMinor` added back because TCS is claimable against tax liability                  |
| **Profit / Estimated profit**     | Internally calculated            | `profit.totalProfitMinor` (released) or `profit.estimatedProfitMinor` (deferred settlement)   |

---

## 5. Loading, Error & Empty States

- **Loading:** `Suspense` wraps `FinanceSections` with `FinanceSkeleton` (two `Skeleton` blocks). There is no route-level `loading.tsx`.
- **Error:** Invalid UUID or missing order triggers `notFound()` (404). Inline forms (`ItemCostForm`, `ItemReturnMark`, `ReturnTreatment`, `RawPayloadToggle`) handle HTTP/network errors with inline `role="alert"` messages or `sonner` toasts. There is no route-level `error.tsx`.
- **Empty States:**
  - No Finances transactions: `ProfitCard` distinguishes cancelled orders (`not_applicable`) from 48-hour sync lag (`Pending`).
  - No items: `ItemsCostsTable` renders `"No items stored for this order."`
  - No packages: `ShipmentSection` is omitted.
  - Secondary empty states: `DetailsGroup` summarizes missing returns/proceeds/packages/transactions/raw payload in a single muted line.

---

## 6. Reusable UI Components & Design Tokens

- **UI Primitives (`apps/web/src/components/ui/`):** `Badge` (with `success`, `warning`, `danger`, `info`, `neutral` tones), `Button`, `Card`, `Table`, `Tabs`, `Dialog`, `Sheet`, `DropdownMenu`, `Select`, `Input`, `Separator`, `Skeleton`, `Tooltip`, `Toaster` (`sonner`).
- **Design Tokens (`apps/web/src/app/globals.css`):**
  - Typography: `--font-sans` (Geist), `--font-mono` (Geist Mono), semantic sizes (`text-title`, `text-lead`, `text-body`, `text-caption`).
  - Surfaces & Borders: `bg-background`, `bg-card`, `bg-muted`, `border`, `shadow-xs`.
  - Status Tokens: `status-success-*`, `status-warning-*`, `status-danger-*`, `status-info-*`, `status-neutral-*`.
  - Spacing: `p-gutter`, `space-y-gutter`, `gap-section`, `h-touch` (44px mobile touch target).

---

## 7. UX Audit Findings

1. **Information Hierarchy:**
   - The page stacks sections vertically without an explicit **Attention / Action Banner** at the top when an order needs seller action (e.g., missing SKU costs, unmarked return treatment, SKU/ASIN mismatch, or approaching `Ship by` SLA).
   - Key operational questions ("What is happening?", "Does it require attention?") are split across header badges, table notes, and collapsed sections.
2. **Financial Presentation:**
   - `ProfitCard` mixes Amazon's settlement math and the seller's internal cost/tax math in one flat list, making it harder to separate "What Amazon pays me" from "My product/tax costs" and "My actual net profit".
   - `OrderKpiStrip` shows `Seller costs` (`COGS + packing + input GST`) without clarifying whether `Net GST payable` is included or showing profit margin % alongside the rupee figure.
3. **Unnecessary Technical Information:**
   - Package UUIDs (`4ad12c69-e5c7-4437-1f69-d0fa434e96ff`) are prominently displayed in `ShipmentSection` instead of prioritizing Carrier, Tracking Number, and Delivery/Shipped status.
   - Technical terms like `MERCHANT`, `AMAZON_EASY_SHIP`, and `PICKED_UP` appear raw without human-friendly labels.
4. **Typography & Spacing:**
   - Some `<dl>` metadata lists lack consistent visual grouping, and profit/settlement subtotals can be emphasized more clearly.
5. **Table Readability:**
   - `ItemsCostsTable` has 10 columns, which forces horizontal scrolling on smaller viewports and makes the `Edit costs` action and per-SKU profit harder to scan alongside product titles.
6. **Missing Seller Actions:**
   - No quick copy-to-clipboard action for Order ID or Tracking Number.
   - No direct "Needs attention" callout linking to missing cost inputs or return marking.
7. **Shipment Information:**
   - `ShipmentSection` does not visually highlight the delivery milestone (`Ship by` / `Deliver by` vs `Shipped at`) or carrier tracking clearly.
8. **Responsive Design:**
   - Wide tables (`ItemsCostsTable`, `ReturnsTable`) rely on horizontal scroll on mobile/tablet; card-based fallbacks or compact column groupings would improve mobile ergonomics.
9. **Accessibility:**
   - Disclosure `<details>` elements (`DetailsGroup`, `FinanceLedger`, `RawPayloadToggle`) and inline `ItemCostForm` triggers should maintain clear `aria-expanded`, `aria-controls`, heading levels (`h1` -> `h2` -> `h3`), and 44px touch targets (`h-touch` on mobile).

---

## 8. Proposed Component Architecture & Page Layout

### Proposed Layout (Top to Bottom)

1. **Top Utility Bar:** Back to Orders link + Order ID quick copy + `RefreshButton`.
2. **Operations Header (`OrderHeader`):** Order ID, human-readable status badges, fulfillment channel/program tags, and key SLA dates (`Purchased`, `Ship by`, `Deliver by`).
3. **Attention Banner (`OrderAttentionBanner`, conditional):** Appears only when action is needed (missing SKU costs, unmarked return, SKU/ASIN mismatch, or unreconciled finance lines) with jump links/actions.
4. **Executive Financial Strip (`OrderKpiStrip`):** 4-card summary (`Customer paid`, `Amazon settlement`, `Total costs`, `Estimated profit` + margin %).
5. **Two-Column Operational Grid (Desktop `lg:grid-cols-12`, stacked on mobile):**
   - **Left/Primary (`lg:col-span-7`):** `ProfitCard` (grouped into _Amazon Settlement_ and _Seller Costs & Net Profit_ sub-sections).
   - **Right/Secondary (`lg:col-span-5`):** `ShipmentSection` (carrier, tracking with copy, service, status timeline/milestones).
6. **Items & Costs (`ItemsCostsTable` + `ReturnTreatment`):** Cleaner column hierarchy, inline `ItemCostForm` drawer/panel, and clear cost-missing highlights.
7. **Secondary Details (`DetailsGroup`):** Collapsed by default; houses `FinanceLedger`, `ProceedsTable`, `ReturnsTable`, and `RawPayloadToggle`.

### Files Planned for Modification in Subsequent Phases

- `apps/web/src/app/(app)/orders/[orderId]/page.tsx`
- `apps/web/src/components/order-detail/order-header.tsx`
- `apps/web/src/components/order-detail/order-attention-banner.tsx` _(new)_
- `apps/web/src/components/order-detail/order-kpi-strip.tsx`
- `apps/web/src/components/order-detail/profit-card.tsx`
- `apps/web/src/components/order-detail/shipment-section.tsx`
- `apps/web/src/components/order-detail/items-costs-table.tsx`
- `apps/web/src/components/order-detail/item-cost-form.tsx`
- `apps/web/src/components/order-detail/details-group.tsx`
- `apps/web/src/components/order-detail/finance-ledger.tsx`
- `apps/web/src/components/order-detail/README.md`
