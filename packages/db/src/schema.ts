import { sql } from "drizzle-orm";
import {
  bigint,
  char,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

export type SyncStream = "orders" | "finances" | "reports" | "returns" | "listings";
export type ReturnFulfillmentType = "MFN" | "FBA";
export type TaxReportType = "B2B" | "B2C";

export const sellerAccounts = pgTable("seller_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  marketplaceId: text("marketplace_id").notNull().default("A21TJRUUN4KGV"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const syncState = pgTable(
  "sync_state",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sellerAccountId: uuid("seller_account_id")
      .notNull()
      .references(() => sellerAccounts.id, { onDelete: "cascade" }),
    stream: text("stream").$type<SyncStream>().notNull(),
    cursorTime: timestamp("cursor_time", { withTimezone: true, mode: "date" }),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true, mode: "date" }),
    lastError: text("last_error"),
    leaseUntil: timestamp("lease_until", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("sync_state_seller_account_idx").on(t.sellerAccountId),
    unique("sync_state_seller_stream_uidx").on(t.sellerAccountId, t.stream),
  ],
);

export const rawPayloads = pgTable(
  "raw_payloads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sellerAccountId: uuid("seller_account_id")
      .notNull()
      .references(() => sellerAccounts.id, { onDelete: "cascade" }),
    source: text("source").notNull(),
    externalId: text("external_id").notNull(),
    requestId: text("request_id"),
    payload: jsonb("payload").$type<unknown>().notNull(),
    payloadHash: text("payload_hash").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("raw_payloads_seller_account_idx").on(t.sellerAccountId),
    unique("raw_payloads_dedup_uidx").on(t.sellerAccountId, t.source, t.externalId, t.payloadHash),
  ],
);

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sellerAccountId: uuid("seller_account_id")
      .notNull()
      .references(() => sellerAccounts.id, { onDelete: "cascade" }),
    amazonOrderId: text("amazon_order_id").notNull(),
    sellerOrderId: text("seller_order_id"),
    marketplaceId: text("marketplace_id"),
    createdTime: timestamp("created_time", { withTimezone: true, mode: "date" }).notNull(),
    lastUpdatedTime: timestamp("last_updated_time", { withTimezone: true, mode: "date" }).notNull(),
    fulfillmentStatus: text("fulfillment_status"),
    displayStatus: text("display_status"),
    fulfilledBy: text("fulfilled_by"),
    serviceLevel: text("service_level"),
    shipByLatest: timestamp("ship_by_latest", { withTimezone: true, mode: "date" }),
    deliverByLatest: timestamp("deliver_by_latest", { withTimezone: true, mode: "date" }),
    programs: text("programs").array(),
    grandTotalMinor: bigint("grand_total_minor", { mode: "bigint" }),
    currency: char("currency", { length: 3 }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("orders_seller_account_idx").on(t.sellerAccountId),
    index("orders_seller_created_desc_idx").on(t.sellerAccountId, t.createdTime.desc()),
    index("orders_seller_fulfillment_status_idx").on(t.sellerAccountId, t.fulfillmentStatus),
    index("orders_seller_display_status_idx").on(t.sellerAccountId, t.displayStatus),
    index("orders_seller_last_updated_idx").on(t.sellerAccountId, t.lastUpdatedTime),
    index("orders_amazon_order_id_trgm_idx").using("gin", t.amazonOrderId.op("gin_trgm_ops")),
    index("orders_seller_order_id_trgm_idx").using("gin", t.sellerOrderId.op("gin_trgm_ops")),
    unique("orders_seller_amazon_order_uidx").on(t.sellerAccountId, t.amazonOrderId),
  ],
);

export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sellerAccountId: uuid("seller_account_id")
      .notNull()
      .references(() => sellerAccounts.id, { onDelete: "cascade" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    amazonOrderItemId: text("amazon_order_item_id").notNull(),
    asin: text("asin"),
    sku: text("sku"),
    title: text("title"),
    quantityOrdered: integer("quantity_ordered"),
    quantityFulfilled: integer("quantity_fulfilled"),
    quantityUnfulfilled: integer("quantity_unfulfilled"),
    unitPriceMinor: bigint("unit_price_minor", { mode: "bigint" }),
    proceedsTotalMinor: bigint("proceeds_total_minor", { mode: "bigint" }),
    currency: char("currency", { length: 3 }),
    programs: text("programs").array(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("order_items_seller_account_idx").on(t.sellerAccountId),
    index("order_items_seller_sku_idx").on(t.sellerAccountId, t.sku),
    index("order_items_sku_trgm_idx").using("gin", t.sku.op("gin_trgm_ops")),
    index("order_items_asin_trgm_idx").using("gin", t.asin.op("gin_trgm_ops")),
    unique("order_items_order_item_uidx").on(t.orderId, t.amazonOrderItemId),
  ],
);

export const orderProceedsLines = pgTable(
  "order_proceeds_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sellerAccountId: uuid("seller_account_id")
      .notNull()
      .references(() => sellerAccounts.id, { onDelete: "cascade" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    orderItemId: uuid("order_item_id").references(() => orderItems.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    subtype: text("subtype"),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("order_proceeds_lines_seller_account_idx").on(t.sellerAccountId),
    unique("order_proceeds_lines_uidx")
      .on(t.orderId, t.orderItemId, t.type, t.subtype)
      .nullsNotDistinct(),
  ],
);

export const orderPackages = pgTable(
  "order_packages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sellerAccountId: uuid("seller_account_id")
      .notNull()
      .references(() => sellerAccounts.id, { onDelete: "cascade" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    packageReferenceId: text("package_reference_id").notNull(),
    carrier: text("carrier"),
    trackingNumber: text("tracking_number"),
    shippingService: text("shipping_service"),
    status: text("status"),
    detailedStatus: text("detailed_status"),
    packageCreatedTime: timestamp("package_created_time", { withTimezone: true, mode: "date" }),
    shipTime: timestamp("ship_time", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("order_packages_seller_account_idx").on(t.sellerAccountId),
    unique("order_packages_order_ref_uidx").on(t.orderId, t.packageReferenceId),
  ],
);

export const finTransactions = pgTable(
  "fin_transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sellerAccountId: uuid("seller_account_id")
      .notNull()
      .references(() => sellerAccounts.id, { onDelete: "cascade" }),
    transactionId: text("transaction_id").notNull(),
    amazonOrderId: text("amazon_order_id"),
    transactionType: text("transaction_type").notNull(),
    transactionStatus: text("transaction_status"),
    description: text("description"),
    postedDate: timestamp("posted_date", { withTimezone: true, mode: "date" }).notNull(),
    totalAmountMinor: bigint("total_amount_minor", { mode: "bigint" }).notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    relatedIdentifiers: jsonb("related_identifiers").$type<unknown>(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("fin_transactions_seller_account_idx").on(t.sellerAccountId),
    index("fin_transactions_seller_order_idx").on(t.sellerAccountId, t.amazonOrderId),
    index("fin_transactions_seller_posted_date_idx").on(t.sellerAccountId, t.postedDate),
    unique("fin_transactions_seller_tx_uidx").on(t.sellerAccountId, t.transactionId),
  ],
);

export const finBreakdownLines = pgTable(
  "fin_breakdown_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sellerAccountId: uuid("seller_account_id")
      .notNull()
      .references(() => sellerAccounts.id, { onDelete: "cascade" }),
    finTransactionId: uuid("fin_transaction_id")
      .notNull()
      .references(() => finTransactions.id, { onDelete: "cascade" }),
    parentId: uuid("parent_id").references((): AnyPgColumn => finBreakdownLines.id, {
      onDelete: "cascade",
    }),
    breakdownType: text("breakdown_type").notNull(),
    path: text("path").notNull(),
    // ProductContext of the transaction item this line belongs to (items/<index>/...); null for
    // summary lines and when Amazon returns no SKU/ASIN.
    sku: text("sku"),
    asin: text("asin"),
    amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("fin_breakdown_lines_seller_account_idx").on(t.sellerAccountId),
    index("fin_breakdown_lines_tx_idx").on(t.finTransactionId),
  ],
);

export const taxLines = pgTable(
  "tax_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sellerAccountId: uuid("seller_account_id")
      .notNull()
      .references(() => sellerAccounts.id, { onDelete: "cascade" }),
    reportType: text("report_type").$type<TaxReportType>().notNull(),
    amazonOrderId: text("amazon_order_id").notNull(),
    sku: text("sku").notNull(),
    asin: text("asin"),
    hsnCode: text("hsn_code"),
    invoiceNumber: text("invoice_number").notNull(),
    invoiceDate: timestamp("invoice_date", { withTimezone: true, mode: "date" }),
    taxableValueMinor: bigint("taxable_value_minor", { mode: "bigint" }),
    cgstMinor: bigint("cgst_minor", { mode: "bigint" }),
    sgstMinor: bigint("sgst_minor", { mode: "bigint" }),
    utgstMinor: bigint("utgst_minor", { mode: "bigint" }),
    igstMinor: bigint("igst_minor", { mode: "bigint" }),
    cessMinor: bigint("cess_minor", { mode: "bigint" }),
    tcsCgstMinor: bigint("tcs_cgst_minor", { mode: "bigint" }),
    tcsSgstMinor: bigint("tcs_sgst_minor", { mode: "bigint" }),
    tcsUtgstMinor: bigint("tcs_utgst_minor", { mode: "bigint" }),
    tcsIgstMinor: bigint("tcs_igst_minor", { mode: "bigint" }),
    currency: char("currency", { length: 3 }).notNull(),
    extra: jsonb("extra").$type<unknown>(),
    sourceReportId: text("source_report_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("tax_lines_seller_account_idx").on(t.sellerAccountId),
    unique("tax_lines_dedup_uidx").on(
      t.sellerAccountId,
      t.reportType,
      t.amazonOrderId,
      t.sku,
      t.invoiceNumber,
    ),
  ],
);

/**
 * Customer returns from the Reports API returns reports. Joined to orders on
 * (seller_account_id, amazon_order_id) and sku; there is no foreign key because a return can
 * arrive before its order is synced. One row per return event, so repeat returns of the same
 * order line add up instead of overwriting each other.
 */
export const orderReturns = pgTable(
  "order_returns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sellerAccountId: uuid("seller_account_id")
      .notNull()
      .references(() => sellerAccounts.id, { onDelete: "cascade" }),
    fulfillmentType: text("fulfillment_type").$type<ReturnFulfillmentType>().notNull(),
    amazonOrderId: text("amazon_order_id").notNull(),
    sku: text("sku").notNull(),
    asin: text("asin"),
    /** MFN: Amazon RMA ID. FBA: license-plate-number, else the return date as sent. */
    returnEventId: text("return_event_id").notNull(),
    returnDate: timestamp("return_date", { withTimezone: true, mode: "date" }),
    quantity: integer("quantity"),
    reason: text("reason"),
    status: text("status"),
    /** MFN "Resolution" (e.g. StandardRefund, ReturnlessRefund); null for FBA. */
    resolution: text("resolution"),
    rmaId: text("rma_id"),
    refundAmountMinor: bigint("refund_amount_minor", { mode: "bigint" }),
    currency: char("currency", { length: 3 }),
    reportType: text("report_type").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("order_returns_seller_account_idx").on(t.sellerAccountId),
    index("order_returns_seller_order_idx").on(t.sellerAccountId, t.amazonOrderId),
    unique("order_returns_event_uidx").on(
      t.sellerAccountId,
      t.fulfillmentType,
      t.amazonOrderId,
      t.sku,
      t.returnEventId,
    ),
  ],
);

/**
 * The seller's own costs per SKU (entered in the dashboard, never from Amazon). Null means
 * "not entered", which is different from zero.
 */
export const skuCosts = pgTable(
  "sku_costs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sellerAccountId: uuid("seller_account_id")
      .notNull()
      .references(() => sellerAccounts.id, { onDelete: "cascade" }),
    sku: text("sku").notNull(),
    cogsMinor: bigint("cogs_minor", { mode: "bigint" }),
    packagingMinor: bigint("packaging_minor", { mode: "bigint" }),
    // GST rate in basis points (1800 = 18%) and whether COGS/packing already include it.
    gstRateBp: integer("gst_rate_bp"),
    gstMode: text("gst_mode"),
    currency: char("currency", { length: 3 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    unique("sku_costs_seller_sku_uidx").on(t.sellerAccountId, t.sku),
    check("sku_costs_gst_rate_bp_check", sql`${t.gstRateBp} >= 0 AND ${t.gstRateBp} <= 10000`),
    check("sku_costs_gst_mode_check", sql`${t.gstMode} IN ('inclusive', 'exclusive')`),
  ],
);

/**
 * The seller's own mark for a returned order: whether its COGS and packing were recovered or
 * lost. Absent means "not marked", and profit is not derived for that order.
 */
export const orderCostTreatments = pgTable(
  "order_cost_treatments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sellerAccountId: uuid("seller_account_id")
      .notNull()
      .references(() => sellerAccounts.id, { onDelete: "cascade" }),
    amazonOrderId: text("amazon_order_id").notNull(),
    treatment: text("treatment").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    unique("order_cost_treatments_seller_order_uidx").on(t.sellerAccountId, t.amazonOrderId),
    check("order_cost_treatments_treatment_check", sql`${t.treatment} IN ('recovered', 'lost')`),
  ],
);

/**
 * The seller's mark for one returned order item: whether the returned units' COGS and packing
 * were recovered or lost. `returnedQuantity` is the seller's count of returned units, used only
 * when the returns reports give none; null means "use the reports". An item without a row falls
 * back to the order-level mark in `order_cost_treatments`.
 */
export const orderItemCostTreatments = pgTable(
  "order_item_cost_treatments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sellerAccountId: uuid("seller_account_id")
      .notNull()
      .references(() => sellerAccounts.id, { onDelete: "cascade" }),
    amazonOrderId: text("amazon_order_id").notNull(),
    amazonOrderItemId: text("amazon_order_item_id").notNull(),
    treatment: text("treatment").notNull(),
    returnedQuantity: integer("returned_quantity"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    unique("order_item_cost_treatments_seller_item_uidx").on(
      t.sellerAccountId,
      t.amazonOrderId,
      t.amazonOrderItemId,
    ),
    check(
      "order_item_cost_treatments_treatment_check",
      sql`${t.treatment} IN ('recovered', 'lost')`,
    ),
    check(
      "order_item_cost_treatments_returned_quantity_check",
      sql`${t.returnedQuantity} IS NULL OR ${t.returnedQuantity} >= 0`,
    ),
  ],
);

/**
 * History of the seller's per-SKU costs. Each save adds a version effective from that moment;
 * an order uses the version in force at its purchase date, and orders bought before the first
 * version use the first version. `sku_costs` keeps the current value.
 */
export const skuCostVersions = pgTable(
  "sku_cost_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sellerAccountId: uuid("seller_account_id")
      .notNull()
      .references(() => sellerAccounts.id, { onDelete: "cascade" }),
    sku: text("sku").notNull(),
    cogsMinor: bigint("cogs_minor", { mode: "bigint" }),
    packagingMinor: bigint("packaging_minor", { mode: "bigint" }),
    gstRateBp: integer("gst_rate_bp"),
    gstMode: text("gst_mode"),
    currency: char("currency", { length: 3 }).notNull(),
    effectiveFrom: timestamp("effective_from", { withTimezone: true, mode: "date" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("sku_cost_versions_seller_sku_effective_idx").on(
      t.sellerAccountId,
      t.sku,
      t.effectiveFrom,
    ),
    check(
      "sku_cost_versions_gst_rate_bp_check",
      sql`${t.gstRateBp} >= 0 AND ${t.gstRateBp} <= 10000`,
    ),
    check("sku_cost_versions_gst_mode_check", sql`${t.gstMode} IN ('inclusive', 'exclusive')`),
  ],
);

/**
 * Seller listings from Listings Items API v2021-08-01 searchListingsItems (`summaries`), one row
 * per SKU and marketplace. Nullable fields are null when Amazon returned no value. `lastSeenAt`
 * is the start of the latest sync run that returned this SKU; a row whose `lastSeenAt` is older
 * than the stream's `sync_state.cursor_time` was not in the latest full listing results.
 */
export const listingItems = pgTable(
  "listing_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sellerAccountId: uuid("seller_account_id")
      .notNull()
      .references(() => sellerAccounts.id, { onDelete: "cascade" }),
    marketplaceId: text("marketplace_id").notNull(),
    sku: text("sku").notNull(),
    asin: text("asin"),
    itemName: text("item_name"),
    statuses: jsonb("statuses").$type<string[]>(),
    productType: text("product_type"),
    conditionType: text("condition_type"),
    listingCreatedAt: timestamp("listing_created_at", { withTimezone: true, mode: "date" }),
    listingUpdatedAt: timestamp("listing_updated_at", { withTimezone: true, mode: "date" }),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true, mode: "date" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    unique("listing_items_seller_marketplace_sku_uidx").on(
      t.sellerAccountId,
      t.marketplaceId,
      t.sku,
    ),
  ],
);

/** Catalog Items API v2022-04-01 getCatalogItem (`summaries`) per ASIN and marketplace. */
export const catalogItems = pgTable(
  "catalog_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    marketplaceId: text("marketplace_id").notNull(),
    asin: text("asin").notNull(),
    /** summaries[].itemName for the marketplace; null when Amazon returned none. */
    itemName: text("item_name"),
    /** Result of the last getCatalogItem call: ok, not_found (404) or error. */
    fetchStatus: text("fetch_status"),
    /** For fetch_status "error": the HTTP status or error type only (no response text). */
    fetchError: text("fetch_error"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true, mode: "date" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [unique("catalog_items_marketplace_asin_uidx").on(t.marketplaceId, t.asin)],
);

/**
 * Dead-letter table for orders that failed to save during orders sync so one poison order never
 * blocks cursor advancement. Payloads are PII-redacted before storage.
 */
export const orderSyncFailures = pgTable(
  "order_sync_failures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sellerAccountId: uuid("seller_account_id")
      .notNull()
      .references(() => sellerAccounts.id, { onDelete: "cascade" }),
    amazonOrderId: text("amazon_order_id").notNull(),
    orderLastUpdatedTime: timestamp("order_last_updated_time", {
      withTimezone: true,
      mode: "date",
    }),
    errorMessage: text("error_message").notNull(),
    payload: jsonb("payload").$type<unknown>().notNull(),
    failureCount: integer("failure_count").notNull().default(1),
    firstFailedAt: timestamp("first_failed_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    lastFailedAt: timestamp("last_failed_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    quarantinedAt: timestamp("quarantined_at", { withTimezone: true, mode: "date" }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("order_sync_failures_seller_account_idx").on(t.sellerAccountId),
    unique("order_sync_failures_seller_order_uidx").on(t.sellerAccountId, t.amazonOrderId),
  ],
);

/**
 * Web sign-in sessions. The session cookie carries the row's ID; a session is valid only while
 * its row exists, has not expired and has not been revoked (logout revokes it).
 */
export const webSessions = pgTable(
  "web_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    username: text("username").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("web_sessions_expires_at_idx").on(t.expiresAt)],
);
