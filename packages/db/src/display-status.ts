import { and, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "./db.ts";
import { orders } from "./schema.ts";

type DbExecutor = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

const REFRESH_BATCH_SIZE = 500;

function col(table: string, column: string) {
  return sql`${sql.identifier(table)}.${sql.identifier(column)}`;
}

const O = (column: string) => col("orders", column);
const I = (column: string) => col("order_items", column);
const R = (column: string) => col("order_returns", column);
const P = (column: string) => col("order_packages", column);

/** Return rows that count as returned units for an order (ReturnlessRefund excluded). */
const countedReturnsFor = sql`${R("seller_account_id")} = ${O("seller_account_id")}
  and ${R("amazon_order_id")} = ${O("amazon_order_id")}
  and ${R("resolution")} is distinct from 'ReturnlessRefund'`;

/**
 * SQL expression computing the order's displayed status according to precedence:
 * 1. RETURNED: counted returned units reach known ordered quantity for every item.
 * 2. PARTIALLY_RETURNED: any other order with counted returns.
 * 3. DELIVERED: MERCHANT order whose every package has status DELIVERED.
 * 4. Otherwise Amazon's stored `fulfillment_status`.
 */
export const computeDisplayStatusSql = sql<string | null>`case
  when exists (select 1 from "order_returns" where ${countedReturnsFor}) then
    case
      when exists (select 1 from "order_items" where ${I("order_id")} = ${O("id")})
        and not exists (select 1 from "order_items" where ${I("order_id")} = ${O("id")}
          and (${I("quantity_ordered")} is null or coalesce((select sum(${R("quantity")})
            from "order_returns" where ${countedReturnsFor}
            and (${R("sku")} = ${I("sku")} or (${R("asin")} is not null and ${R("asin")} = ${I("asin")}))),
            0) < ${I("quantity_ordered")}))
        then 'RETURNED'
      else 'PARTIALLY_RETURNED'
    end
  when ${O("fulfilled_by")} = 'MERCHANT'
    and exists (select 1 from "order_packages" where ${P("order_id")} = ${O("id")})
    and not exists (select 1 from "order_packages" where ${P("order_id")} = ${O("id")}
      and ${P("status")} is distinct from 'DELIVERED') then 'DELIVERED'
  else ${O("fulfillment_status")} end`;

/**
 * Recomputes and persists `orders.display_status` for the given Amazon order IDs belonging to one
 * seller account. Call inside the same transaction after saving orders, items, packages, or returns.
 */
export async function refreshOrderDisplayStatus(
  executor: DbExecutor,
  sellerAccountId: string,
  amazonOrderIds: readonly string[],
): Promise<void> {
  const uniqueIds = [...new Set(amazonOrderIds.map((id) => id.trim()).filter(Boolean))];
  if (uniqueIds.length === 0) return;

  for (let i = 0; i < uniqueIds.length; i += REFRESH_BATCH_SIZE) {
    const batch = uniqueIds.slice(i, i + REFRESH_BATCH_SIZE);
    await executor
      .update(orders)
      .set({ displayStatus: computeDisplayStatusSql })
      .where(
        and(eq(orders.sellerAccountId, sellerAccountId), inArray(orders.amazonOrderId, batch)),
      );
  }
}
