import type { Order, ProceedsBreakdown, SearchOrdersResponse } from "@amazonxbaj/shared";
import { z } from "zod";

export const fulfillmentStatusSchema = z.enum([
  "PENDING_AVAILABILITY",
  "PENDING",
  "UNSHIPPED",
  "PARTIALLY_SHIPPED",
  "SHIPPED",
  "CANCELLED",
  "UNFULFILLABLE",
]);

export const packageStatusCodeSchema = z.enum([
  "PENDING",
  "IN_TRANSIT",
  "SHIPPED",
  "DELIVERED",
  "CANCELLED",
  "UNDELIVERABLE",
]);

export const moneySchema = z
  .object({
    amount: z.string(),
    currencyCode: z.string(),
  })
  .passthrough();

export const salesChannelSchema = z
  .object({
    channelName: z.string().optional(),
    marketplaceId: z.string().optional(),
    marketplaceName: z.string().optional(),
  })
  .passthrough();

const timeWindowSchema = z
  .object({
    earliestDateTime: z.string().optional(),
    latestDateTime: z.string().optional(),
  })
  .passthrough();

export const orderFulfillmentSchema = z
  .object({
    fulfillmentStatus: fulfillmentStatusSchema.optional(),
    fulfilledBy: z.string().optional(),
    fulfillmentServiceLevel: z.string().optional(),
    shipByWindow: timeWindowSchema.optional(),
    deliverByWindow: timeWindowSchema.optional(),
  })
  .passthrough();

export const proceedsBreakdownSchema: z.ZodType<ProceedsBreakdown> = z.lazy(() =>
  z
    .object({
      type: z.string().optional(),
      subtype: z.string().optional(),
      monetaryAmount: moneySchema.optional(),
      breakdowns: z.array(proceedsBreakdownSchema).optional(),
    })
    .passthrough(),
);

export const orderItemSchema = z
  .object({
    orderItemId: z.string().min(1),
    quantityOrdered: z.number().optional(),
    product: z
      .object({
        asin: z.string().optional(),
        title: z.string().optional(),
        sellerSku: z.string().optional(),
        price: z
          .object({
            unitPrice: moneySchema.optional(),
          })
          .passthrough()
          .optional(),
      })
      .passthrough()
      .optional(),
    fulfillment: z
      .object({
        quantityFulfilled: z.number().optional(),
        quantityUnfulfilled: z.number().optional(),
      })
      .passthrough()
      .optional(),
    proceeds: z
      .object({
        proceedsTotal: moneySchema.optional(),
        breakdowns: z.array(proceedsBreakdownSchema).optional(),
      })
      .passthrough()
      .optional(),
    programs: z.array(z.string()).optional(),
  })
  .passthrough();

export const orderPackageSchema = z
  .object({
    packageReferenceId: z.string().min(1),
    carrier: z.string().optional(),
    trackingNumber: z.string().optional(),
    shippingService: z.string().optional(),
    createdTime: z.string().optional(),
    shipTime: z.string().optional(),
    packageStatus: z
      .object({
        status: packageStatusCodeSchema.optional(),
        detailedStatus: z.string().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export const orderSchema: z.ZodType<Order> = z
  .object({
    orderId: z.string().min(1),
    orderAliases: z
      .array(
        z
          .object({
            aliasId: z.string().optional(),
            aliasType: z.string().optional(),
          })
          .passthrough(),
      )
      .optional(),
    createdTime: z.string().min(1),
    lastUpdatedTime: z.string().min(1),
    salesChannel: salesChannelSchema,
    orderItems: z.array(orderItemSchema),
    fulfillment: orderFulfillmentSchema.optional(),
    proceeds: z
      .object({
        grandTotal: moneySchema.optional(),
        breakdowns: z.array(proceedsBreakdownSchema).optional(),
      })
      .passthrough()
      .optional(),
    packages: z.array(orderPackageSchema).optional(),
    programs: z.array(z.string()).optional(),
  })
  .passthrough();

export const searchOrdersResponseSchema: z.ZodType<SearchOrdersResponse> = z
  .object({
    orders: z.array(orderSchema),
    pagination: z
      .object({
        nextToken: z.string().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

/** The searchOrders page without its orders; each order is validated on its own. */
export const searchOrdersEnvelopeSchema = z
  .object({
    orders: z.array(z.unknown()),
    pagination: z
      .object({
        nextToken: z.string().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export const getOrderApiResponseSchema = z.union([
  z
    .object({
      order: orderSchema,
    })
    .passthrough(),
  orderSchema,
]);
