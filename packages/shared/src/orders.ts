export type FulfillmentStatus =
  | "PENDING_AVAILABILITY"
  | "PENDING"
  | "UNSHIPPED"
  | "PARTIALLY_SHIPPED"
  | "SHIPPED"
  | "CANCELLED"
  | "UNFULFILLABLE";

export type PackageStatusCode =
  "PENDING" | "IN_TRANSIT" | "SHIPPED" | "DELIVERED" | "CANCELLED" | "UNDELIVERABLE";

export interface Money {
  amount: string;
  currencyCode: string;
}

export interface SalesChannel {
  channelName?: string;
  marketplaceId?: string;
  marketplaceName?: string;
}

export interface OrderAlias {
  aliasId?: string;
  aliasType?: string;
}

export interface TimeWindow {
  earliestDateTime?: string;
  latestDateTime?: string;
}

export type ShipByWindow = TimeWindow;

export interface OrderFulfillment {
  fulfillmentStatus?: FulfillmentStatus;
  fulfilledBy?: string;
  fulfillmentServiceLevel?: string;
  shipByWindow?: TimeWindow;
  deliverByWindow?: TimeWindow;
}

export interface OrderItemPrice {
  unitPrice?: Money;
}

export interface OrderItemProduct {
  asin?: string;
  title?: string;
  sellerSku?: string;
  price?: OrderItemPrice;
}

export interface OrderItemFulfillment {
  quantityFulfilled?: number;
  quantityUnfulfilled?: number;
}

export interface ProceedsBreakdown {
  type?: string;
  subtype?: string;
  monetaryAmount?: Money;
  breakdowns?: ProceedsBreakdown[];
}

export interface OrderItemProceeds {
  proceedsTotal?: Money;
  breakdowns?: ProceedsBreakdown[];
}

export interface OrderProceeds {
  grandTotal?: Money;
  breakdowns?: ProceedsBreakdown[];
}

export interface OrderItem {
  orderItemId: string;
  quantityOrdered?: number;
  product?: OrderItemProduct;
  fulfillment?: OrderItemFulfillment;
  proceeds?: OrderItemProceeds;
  programs?: string[];
}

export interface OrderPackageStatus {
  status?: PackageStatusCode;
  detailedStatus?: string;
}

export interface OrderPackage {
  packageReferenceId: string;
  carrier?: string;
  trackingNumber?: string;
  shippingService?: string;
  createdTime?: string;
  shipTime?: string;
  packageStatus?: OrderPackageStatus;
}

export interface Order {
  orderId: string;
  orderAliases?: OrderAlias[];
  createdTime: string;
  lastUpdatedTime: string;
  salesChannel: SalesChannel;
  orderItems: OrderItem[];
  fulfillment?: OrderFulfillment;
  proceeds?: OrderProceeds;
  packages?: OrderPackage[];
  programs?: string[];
}

export interface SearchOrdersPagination {
  nextToken?: string;
}

export interface SearchOrdersResponse {
  orders: Order[];
  pagination?: SearchOrdersPagination;
  requestId?: string;
}

/** The raw_payloads source for Orders API v2026-01-01 payloads (written by the worker). */
export const ORDERS_RAW_PAYLOAD_SOURCE = "orders_v2026_01_01";
