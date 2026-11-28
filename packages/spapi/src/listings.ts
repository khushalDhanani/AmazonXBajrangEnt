import { z } from "zod";

/**
 * Listings Items API v2021-08-01 searchListingsItems response with `includedData=summaries`
 * (developer-docs.amazon/sp-api/reference/searchlistingsitems), typed with the documented fields
 * only. Objects are passthrough so undocumented fields are kept in the raw payload, and optional
 * fields are `.nullish()`: a missing value stays missing, never a default.
 */
export const listingItemSummarySchema = z
  .object({
    marketplaceId: z.string(),
    asin: z.string().nullish(),
    productType: z.string().nullish(),
    conditionType: z.string().nullish(),
    status: z.array(z.string()).nullish(),
    fnSku: z.string().nullish(),
    itemName: z.string().nullish(),
    createdDate: z.string().nullish(),
    lastUpdatedDate: z.string().nullish(),
  })
  .passthrough();

export const listingItemSchema = z
  .object({
    sku: z.string(),
    summaries: z.array(listingItemSummarySchema).nullish(),
  })
  .passthrough();

export type ListingItem = z.infer<typeof listingItemSchema>;

export const searchListingsItemsResponseSchema = z
  .object({
    numberOfResults: z.number(),
    pagination: z
      .object({ nextToken: z.string().nullish(), previousToken: z.string().nullish() })
      .passthrough()
      .nullish(),
    items: z.array(listingItemSchema),
  })
  .passthrough();

/**
 * Catalog Items API v2022-04-01 getCatalogItem response with `includedData=summaries`
 * (developer-docs.amazon/sp-api/reference/getcatalogitem). The title is `summaries[].itemName`.
 */
export const catalogItemSchema = z
  .object({
    asin: z.string(),
    summaries: z
      .array(z.object({ marketplaceId: z.string(), itemName: z.string().nullish() }).passthrough())
      .nullish(),
  })
  .passthrough();

export type CatalogItem = z.infer<typeof catalogItemSchema>;
