import { z } from "zod";

/**
 * Finances API v2024-06-19 listTransactions response, typed with the documented fields only
 * (developer-docs.amazon/sp-api/reference/listtransactions). Every object is passthrough, so
 * undocumented fields Amazon sends (for example contextType "AddressContext") are kept, not dropped.
 * Real Amazon responses send explicit `null` for optional strings, arrays, and nested breakdowns, so
 * optional properties use `.nullish()`. Amounts are numbers (BigDecimal); convert them with
 * toMinorUnits, never with float arithmetic.
 */
export const financeCurrencySchema = z
  .object({
    currencyCode: z.string().nullish(),
    currencyAmount: z.number().nullish(),
  })
  .passthrough();

export interface FinanceBreakdown {
  breakdownType?: string | null;
  breakdownAmount?: z.infer<typeof financeCurrencySchema> | null;
  breakdowns?: FinanceBreakdown[] | null;
  [key: string]: unknown;
}

export const financeBreakdownSchema: z.ZodType<FinanceBreakdown> = z.lazy(() =>
  z
    .object({
      breakdownType: z.string().nullish(),
      breakdownAmount: financeCurrencySchema.nullish(),
      breakdowns: z.array(financeBreakdownSchema).nullish(),
    })
    .passthrough(),
);

const contextSchema = z.object({ contextType: z.string() }).passthrough();

export const financeItemSchema = z
  .object({
    description: z.string().nullish(),
    relatedIdentifiers: z
      .array(
        z
          .object({
            itemRelatedIdentifierName: z.string().nullish(),
            itemRelatedIdentifierValue: z.string().nullish(),
          })
          .passthrough(),
      )
      .nullish(),
    totalAmount: financeCurrencySchema.nullish(),
    breakdowns: z.array(financeBreakdownSchema).nullish(),
    contexts: z.array(contextSchema).nullish(),
  })
  .passthrough();

export const financeTransactionSchema = z
  .object({
    sellingPartnerMetadata: z.object({}).passthrough().nullish(),
    relatedIdentifiers: z
      .array(
        z
          .object({
            relatedIdentifierName: z.string().nullish(),
            relatedIdentifierValue: z.string().nullish(),
          })
          .passthrough(),
      )
      .nullish(),
    transactionType: z.string().nullish(),
    transactionId: z.string().nullish(),
    transactionStatus: z.string().nullish(),
    description: z.string().nullish(),
    postedDate: z.string().nullish(),
    totalAmount: financeCurrencySchema.nullish(),
    marketplaceDetails: z.object({}).passthrough().nullish(),
    items: z.array(financeItemSchema).nullish(),
    contexts: z.array(contextSchema).nullish(),
    breakdowns: z.array(financeBreakdownSchema).nullish(),
  })
  .passthrough();

export type FinanceTransaction = z.infer<typeof financeTransactionSchema>;

export const listTransactionsResponseSchema = z
  .object({
    payload: z
      .object({
        nextToken: z.string().nullish(),
        transactions: z.array(financeTransactionSchema).nullish(),
      })
      .passthrough()
      .nullish(),
  })
  .passthrough();

/**
 * Finances API v2024-06-19 listSummary response (developer-docs.amazon/sp-api/reference/listsummary).
 * The live India response (1 Dec 2026) wraps the summaries in `payload` and puts each amount in
 * `breakdownAmount`, unlike the docs example; this schema follows the live shape.
 */
export const financialSummarySchema = z
  .object({
    partnerMetadata: z.object({ accountType: z.string(), marketplaceId: z.string() }).passthrough(),
    periodStart: z.string(),
    periodEnd: z.string(),
    netProceeds: financeCurrencySchema,
    breakdowns: z.array(financeBreakdownSchema).nullish(),
  })
  .passthrough();

export type FinancialSummary = z.infer<typeof financialSummarySchema>;

export const listSummaryResponseSchema = z
  .object({
    payload: z
      .object({
        nextToken: z.string().nullish(),
        summaries: z.array(financialSummarySchema).nullish(),
      })
      .passthrough(),
  })
  .passthrough();
