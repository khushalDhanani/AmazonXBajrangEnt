CREATE TABLE "order_returns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"fulfillment_type" text NOT NULL,
	"amazon_order_id" text NOT NULL,
	"sku" text NOT NULL,
	"asin" text,
	"return_event_id" text NOT NULL,
	"return_date" timestamp with time zone,
	"quantity" integer,
	"reason" text,
	"status" text,
	"rma_id" text,
	"refund_amount_minor" bigint,
	"currency" char(3),
	"report_type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_returns_event_uidx" UNIQUE("seller_account_id","fulfillment_type","amazon_order_id","sku","return_event_id")
);
--> statement-breakpoint
ALTER TABLE "order_returns" ADD CONSTRAINT "order_returns_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_returns_seller_account_idx" ON "order_returns" USING btree ("seller_account_id");--> statement-breakpoint
CREATE INDEX "order_returns_seller_order_idx" ON "order_returns" USING btree ("seller_account_id","amazon_order_id");