CREATE TABLE "order_item_cost_treatments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"amazon_order_id" text NOT NULL,
	"amazon_order_item_id" text NOT NULL,
	"treatment" text NOT NULL,
	"returned_quantity" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_item_cost_treatments_seller_item_uidx" UNIQUE("seller_account_id","amazon_order_id","amazon_order_item_id"),
	CONSTRAINT "order_item_cost_treatments_treatment_check" CHECK ("order_item_cost_treatments"."treatment" IN ('recovered', 'lost')),
	CONSTRAINT "order_item_cost_treatments_returned_quantity_check" CHECK ("order_item_cost_treatments"."returned_quantity" IS NULL OR "order_item_cost_treatments"."returned_quantity" >= 0)
);
--> statement-breakpoint
CREATE TABLE "sku_cost_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"cogs_minor" bigint,
	"packaging_minor" bigint,
	"gst_rate_bp" integer,
	"gst_mode" text,
	"currency" char(3) NOT NULL,
	"effective_from" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sku_cost_versions_gst_rate_bp_check" CHECK ("sku_cost_versions"."gst_rate_bp" >= 0 AND "sku_cost_versions"."gst_rate_bp" <= 10000),
	CONSTRAINT "sku_cost_versions_gst_mode_check" CHECK ("sku_cost_versions"."gst_mode" IN ('inclusive', 'exclusive'))
);
--> statement-breakpoint
ALTER TABLE "order_item_cost_treatments" ADD CONSTRAINT "order_item_cost_treatments_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sku_cost_versions" ADD CONSTRAINT "sku_cost_versions_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sku_cost_versions_seller_sku_effective_idx" ON "sku_cost_versions" USING btree ("seller_account_id","sku","effective_from");--> statement-breakpoint
-- Existing costs become each SKU's first version. Orders bought before the first version use it,
-- so every order keeps the profit it shows today.
INSERT INTO "sku_cost_versions" ("seller_account_id", "sku", "cogs_minor", "packaging_minor", "gst_rate_bp", "gst_mode", "currency", "effective_from")
SELECT "seller_account_id", "sku", "cogs_minor", "packaging_minor", "gst_rate_bp", "gst_mode", "currency", "updated_at" FROM "sku_costs";
