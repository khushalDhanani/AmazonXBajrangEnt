CREATE TABLE "order_cost_treatments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"amazon_order_id" text NOT NULL,
	"treatment" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_cost_treatments_seller_order_uidx" UNIQUE("seller_account_id","amazon_order_id"),
	CONSTRAINT "order_cost_treatments_treatment_check" CHECK ("order_cost_treatments"."treatment" IN ('recovered', 'lost'))
);
--> statement-breakpoint
ALTER TABLE "fin_breakdown_lines" ADD COLUMN "sku" text;--> statement-breakpoint
ALTER TABLE "fin_breakdown_lines" ADD COLUMN "asin" text;--> statement-breakpoint
ALTER TABLE "sku_costs" ADD COLUMN "gst_rate_bp" integer;--> statement-breakpoint
ALTER TABLE "sku_costs" ADD COLUMN "gst_mode" text;--> statement-breakpoint
ALTER TABLE "order_cost_treatments" ADD CONSTRAINT "order_cost_treatments_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sku_costs" ADD CONSTRAINT "sku_costs_gst_rate_bp_check" CHECK ("sku_costs"."gst_rate_bp" >= 0 AND "sku_costs"."gst_rate_bp" <= 10000);--> statement-breakpoint
ALTER TABLE "sku_costs" ADD CONSTRAINT "sku_costs_gst_mode_check" CHECK ("sku_costs"."gst_mode" IN ('inclusive', 'exclusive'));--> statement-breakpoint
-- Backfill sku/asin on existing item lines from the latest stored Finances raw payload's
-- items[<index>] ProductContext. Lines without a ProductContext SKU/ASIN stay null.
WITH "ctx" AS (
	SELECT DISTINCT ON (l."id") l."id", c ->> 'sku' AS "sku", c ->> 'asin' AS "asin"
	FROM "fin_breakdown_lines" AS l
	JOIN "fin_transactions" AS t ON t."id" = l."fin_transaction_id"
	JOIN "raw_payloads" AS r
		ON r."seller_account_id" = t."seller_account_id"
		AND r."source" = 'finances_v2024_06_19'
		AND r."external_id" = t."transaction_id"
	CROSS JOIN LATERAL jsonb_array_elements(
		COALESCE(r."payload" -> 'items' -> (split_part(l."path", '/', 2)::int) -> 'contexts', '[]'::jsonb)
	) AS c
	WHERE l."path" ~ '^items/[0-9]+/' AND c ->> 'contextType' = 'ProductContext'
	ORDER BY l."id", r."fetched_at" DESC
)
UPDATE "fin_breakdown_lines" AS l
SET "sku" = NULLIF(btrim("ctx"."sku"), ''), "asin" = NULLIF(btrim("ctx"."asin"), '')
FROM "ctx"
WHERE l."id" = "ctx"."id";
