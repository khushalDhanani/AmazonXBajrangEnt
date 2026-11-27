CREATE TABLE "fin_breakdown_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"fin_transaction_id" uuid NOT NULL,
	"parent_id" uuid,
	"breakdown_type" text NOT NULL,
	"path" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fin_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"transaction_id" text NOT NULL,
	"amazon_order_id" text,
	"transaction_type" text NOT NULL,
	"transaction_status" text,
	"description" text,
	"posted_date" timestamp with time zone NOT NULL,
	"total_amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"related_identifiers" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fin_transactions_seller_tx_uidx" UNIQUE("seller_account_id","transaction_id")
);
--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"amazon_order_item_id" text NOT NULL,
	"asin" text,
	"sku" text,
	"title" text,
	"quantity_ordered" integer,
	"quantity_fulfilled" integer,
	"quantity_unfulfilled" integer,
	"unit_price_minor" bigint,
	"proceeds_total_minor" bigint,
	"currency" char(3),
	"programs" text[],
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_items_order_item_uidx" UNIQUE("order_id","amazon_order_item_id")
);
--> statement-breakpoint
CREATE TABLE "order_packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"package_reference_id" text NOT NULL,
	"carrier" text,
	"tracking_number" text,
	"shipping_service" text,
	"status" text,
	"detailed_status" text,
	"package_created_time" timestamp with time zone,
	"ship_time" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_packages_order_ref_uidx" UNIQUE("order_id","package_reference_id")
);
--> statement-breakpoint
CREATE TABLE "order_proceeds_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"order_item_id" uuid,
	"type" text NOT NULL,
	"subtype" text,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_proceeds_lines_uidx" UNIQUE NULLS NOT DISTINCT("order_id","order_item_id","type","subtype")
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"amazon_order_id" text NOT NULL,
	"seller_order_id" text,
	"marketplace_id" text,
	"created_time" timestamp with time zone NOT NULL,
	"last_updated_time" timestamp with time zone NOT NULL,
	"fulfillment_status" text,
	"fulfilled_by" text,
	"service_level" text,
	"ship_by_latest" timestamp with time zone,
	"deliver_by_latest" timestamp with time zone,
	"programs" text[],
	"grand_total_minor" bigint,
	"currency" char(3),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_seller_amazon_order_uidx" UNIQUE("seller_account_id","amazon_order_id")
);
--> statement-breakpoint
CREATE TABLE "raw_payloads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"source" text NOT NULL,
	"external_id" text NOT NULL,
	"request_id" text,
	"payload" jsonb NOT NULL,
	"payload_hash" text NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "raw_payloads_dedup_uidx" UNIQUE("seller_account_id","source","external_id","payload_hash")
);
--> statement-breakpoint
CREATE TABLE "seller_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"marketplace_id" text DEFAULT 'A21TJRUUN4KGV' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_state" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"stream" text NOT NULL,
	"cursor_time" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_error" text,
	"lease_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sync_state_seller_stream_uidx" UNIQUE("seller_account_id","stream")
);
--> statement-breakpoint
CREATE TABLE "tax_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"report_type" text NOT NULL,
	"amazon_order_id" text NOT NULL,
	"sku" text NOT NULL,
	"asin" text,
	"hsn_code" text,
	"invoice_number" text NOT NULL,
	"invoice_date" timestamp with time zone,
	"taxable_value_minor" bigint,
	"cgst_minor" bigint,
	"sgst_minor" bigint,
	"utgst_minor" bigint,
	"igst_minor" bigint,
	"cess_minor" bigint,
	"tcs_cgst_minor" bigint,
	"tcs_sgst_minor" bigint,
	"tcs_utgst_minor" bigint,
	"tcs_igst_minor" bigint,
	"currency" char(3) NOT NULL,
	"extra" jsonb,
	"source_report_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_lines_dedup_uidx" UNIQUE("seller_account_id","report_type","amazon_order_id","sku","invoice_number")
);
--> statement-breakpoint
ALTER TABLE "fin_breakdown_lines" ADD CONSTRAINT "fin_breakdown_lines_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_breakdown_lines" ADD CONSTRAINT "fin_breakdown_lines_fin_transaction_id_fin_transactions_id_fk" FOREIGN KEY ("fin_transaction_id") REFERENCES "public"."fin_transactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_breakdown_lines" ADD CONSTRAINT "fin_breakdown_lines_parent_id_fin_breakdown_lines_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."fin_breakdown_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_transactions" ADD CONSTRAINT "fin_transactions_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_packages" ADD CONSTRAINT "order_packages_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_packages" ADD CONSTRAINT "order_packages_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_proceeds_lines" ADD CONSTRAINT "order_proceeds_lines_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_proceeds_lines" ADD CONSTRAINT "order_proceeds_lines_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_proceeds_lines" ADD CONSTRAINT "order_proceeds_lines_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raw_payloads" ADD CONSTRAINT "raw_payloads_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_state" ADD CONSTRAINT "sync_state_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_lines" ADD CONSTRAINT "tax_lines_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fin_breakdown_lines_seller_account_idx" ON "fin_breakdown_lines" USING btree ("seller_account_id");--> statement-breakpoint
CREATE INDEX "fin_breakdown_lines_tx_idx" ON "fin_breakdown_lines" USING btree ("fin_transaction_id");--> statement-breakpoint
CREATE INDEX "fin_transactions_seller_account_idx" ON "fin_transactions" USING btree ("seller_account_id");--> statement-breakpoint
CREATE INDEX "fin_transactions_seller_order_idx" ON "fin_transactions" USING btree ("seller_account_id","amazon_order_id");--> statement-breakpoint
CREATE INDEX "fin_transactions_seller_posted_date_idx" ON "fin_transactions" USING btree ("seller_account_id","posted_date");--> statement-breakpoint
CREATE INDEX "order_items_seller_account_idx" ON "order_items" USING btree ("seller_account_id");--> statement-breakpoint
CREATE INDEX "order_items_seller_sku_idx" ON "order_items" USING btree ("seller_account_id","sku");--> statement-breakpoint
CREATE INDEX "order_packages_seller_account_idx" ON "order_packages" USING btree ("seller_account_id");--> statement-breakpoint
CREATE INDEX "order_proceeds_lines_seller_account_idx" ON "order_proceeds_lines" USING btree ("seller_account_id");--> statement-breakpoint
CREATE INDEX "orders_seller_account_idx" ON "orders" USING btree ("seller_account_id");--> statement-breakpoint
CREATE INDEX "orders_seller_created_desc_idx" ON "orders" USING btree ("seller_account_id","created_time" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "orders_seller_fulfillment_status_idx" ON "orders" USING btree ("seller_account_id","fulfillment_status");--> statement-breakpoint
CREATE INDEX "orders_seller_last_updated_idx" ON "orders" USING btree ("seller_account_id","last_updated_time");--> statement-breakpoint
CREATE INDEX "raw_payloads_seller_account_idx" ON "raw_payloads" USING btree ("seller_account_id");--> statement-breakpoint
CREATE INDEX "sync_state_seller_account_idx" ON "sync_state" USING btree ("seller_account_id");--> statement-breakpoint
CREATE INDEX "tax_lines_seller_account_idx" ON "tax_lines" USING btree ("seller_account_id");