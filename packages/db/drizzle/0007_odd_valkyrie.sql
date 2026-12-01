CREATE TABLE "order_sync_failures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"amazon_order_id" text NOT NULL,
	"order_last_updated_time" timestamp with time zone,
	"error_message" text NOT NULL,
	"payload" jsonb NOT NULL,
	"failure_count" integer DEFAULT 1 NOT NULL,
	"first_failed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_failed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"quarantined_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_sync_failures_seller_order_uidx" UNIQUE("seller_account_id","amazon_order_id")
);
--> statement-breakpoint
ALTER TABLE "order_sync_failures" ADD CONSTRAINT "order_sync_failures_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_sync_failures_seller_account_idx" ON "order_sync_failures" USING btree ("seller_account_id");