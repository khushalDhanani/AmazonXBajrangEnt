CREATE EXTENSION IF NOT EXISTS "pg_trgm";--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "display_status" text;--> statement-breakpoint
CREATE INDEX "order_items_sku_trgm_idx" ON "order_items" USING gin ("sku" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "order_items_asin_trgm_idx" ON "order_items" USING gin ("asin" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "orders_seller_display_status_idx" ON "orders" USING btree ("seller_account_id","display_status");--> statement-breakpoint
CREATE INDEX "orders_amazon_order_id_trgm_idx" ON "orders" USING gin ("amazon_order_id" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "orders_seller_order_id_trgm_idx" ON "orders" USING gin ("seller_order_id" gin_trgm_ops);--> statement-breakpoint
UPDATE "orders" SET "display_status" = CASE
  WHEN EXISTS (
    SELECT 1 FROM "order_returns"
    WHERE "order_returns"."seller_account_id" = "orders"."seller_account_id"
      AND "order_returns"."amazon_order_id" = "orders"."amazon_order_id"
      AND "order_returns"."resolution" IS DISTINCT FROM 'ReturnlessRefund'
  ) THEN
    CASE
      WHEN EXISTS (SELECT 1 FROM "order_items" WHERE "order_items"."order_id" = "orders"."id")
        AND NOT EXISTS (
          SELECT 1 FROM "order_items"
          WHERE "order_items"."order_id" = "orders"."id"
            AND (
              "order_items"."quantity_ordered" IS NULL
              OR COALESCE((
                SELECT SUM("order_returns"."quantity")
                FROM "order_returns"
                WHERE "order_returns"."seller_account_id" = "orders"."seller_account_id"
                  AND "order_returns"."amazon_order_id" = "orders"."amazon_order_id"
                  AND "order_returns"."resolution" IS DISTINCT FROM 'ReturnlessRefund'
                  AND (
                    "order_returns"."sku" = "order_items"."sku"
                    OR ("order_returns"."asin" IS NOT NULL AND "order_returns"."asin" = "order_items"."asin")
                  )
              ), 0) < "order_items"."quantity_ordered"
            )
        )
        THEN 'RETURNED'
      ELSE 'PARTIALLY_RETURNED'
    END
  WHEN "orders"."fulfilled_by" = 'MERCHANT'
    AND EXISTS (SELECT 1 FROM "order_packages" WHERE "order_packages"."order_id" = "orders"."id")
    AND NOT EXISTS (
      SELECT 1 FROM "order_packages"
      WHERE "order_packages"."order_id" = "orders"."id"
        AND "order_packages"."status" IS DISTINCT FROM 'DELIVERED'
    ) THEN 'DELIVERED'
  ELSE "orders"."fulfillment_status"
END;