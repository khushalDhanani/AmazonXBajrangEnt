CREATE TABLE "sku_costs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"cogs_minor" bigint,
	"packaging_minor" bigint,
	"currency" char(3) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sku_costs_seller_sku_uidx" UNIQUE("seller_account_id","sku")
);
--> statement-breakpoint
ALTER TABLE "sku_costs" ADD CONSTRAINT "sku_costs_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;