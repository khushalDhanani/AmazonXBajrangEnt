import { z } from "zod";

/**
 * Finances API v2024-06-19 listTransactions response, typed with the documented fields only
 * (developer-docs.amazon/sp-api/reference/listtransactions). Every object is passthrough, so
 * undocumented fields Amazon sends (for example contextType "AddressContext") are kept, not dropped.
 * Amounts are numbers (BigDecimal); convert them with toMinorUnits, never with float arithmetic.
 */
export const financeCurrencySchema = z
  .object({ currencyCode: z.string().optional(), currencyAmount: z.number().optional() })
  .passthrough();

export interface FinanceBreakdown {
  breakdownType?: string;
  breakdownAmount?: z.infer<typeof financeCurrencySchema>;
  breakdowns?: FinanceBreakdown[];
  [key: string]: unknown;
}

export const financeBreakdownSchema: z.ZodType<FinanceBreakdown> = z.lazy(() =>
  z
    .object({
      breakdownType: z.string().optional(),
      breakdownAmount: financeCurrencySchema.optional(),
      breakdowns: z.array(financeBreakdownSchema).optional(),
    })
    .passthrough(),
);

const contextSchema = z.object({ contextType: z.string() }).passthrough();

export const financeItemSchema = z
  .object({
    description: z.string().optional(),
    relatedIdentifiers: z
      .array(
        z
          .object({
            itemRelatedIdentifierName: z.string().optional(),
            itemRelatedIdentifierValue: z.string().optional(),
          })
          .passthrough(),
      )
      .optional(),
    totalAmount: financeCurrencySchema.optional(),
    breakdowns: z.array(financeBreakdownSchema).optional(),
    contexts: z.array(contextSchema).optional(),
  })
  .passthrough();

export const financeTransactionSchema = z
  .object({
    sellingPartnerMetadata: z.object({}).passthrough().optional(),
    relatedIdentifiers: z
      .array(
        z
          .object({
            relatedIdentifierName: z.string().optional(),
            relatedIdentifierValue: z.string().optional(),
          })
          .passthrough(),
      )
      .optional(),
    transactionType: z.string().optional(),
    transactionId: z.string().optional(),
    transactionStatus: z.string().optional(),
    description: z.string().optional(),
    postedDate: z.string().optional(),
    totalAmount: financeCurrencySchema.optional(),
    marketplaceDetails: z.object({}).passthrough().optional(),
    items: z.array(financeItemSchema).optional(),
    contexts: z.array(contextSchema).optional(),
    breakdowns: z.array(financeBreakdownSchema).optional(),
  })
  .passthrough();

export type FinanceTransaction = z.infer<typeof financeTransactionSchema>;

export const listTransactionsResponseSchema = z
  .object({
    payload: z
      .object({
        nextToken: z.string().nullable().optional(),
        transactions: z.array(financeTransactionSchema).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();
