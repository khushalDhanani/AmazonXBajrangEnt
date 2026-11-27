export type HealthStatus = "ok" | "down";

export interface HealthResponse {
  status: "ok";
}

export type {
  FulfillmentStatus,
  Money,
  Order,
  OrderAlias,
  OrderFulfillment,
  OrderItem,
  OrderItemFulfillment,
  OrderItemPrice,
  OrderItemProceeds,
  OrderItemProduct,
  OrderPackage,
  OrderPackageStatus,
  OrderProceeds,
  PackageStatusCode,
  ProceedsBreakdown,
  SalesChannel,
  SearchOrdersPagination,
  SearchOrdersResponse,
  ShipByWindow,
  TimeWindow,
} from "./orders.js";
