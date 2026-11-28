CREATE TABLE "fba_report_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"report_run_id" uuid,
	"report_type" text NOT NULL,
	"row_hash" char(64) NOT NULL,
	"row" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fba_report_rows_seller_type_hash_uidx" UNIQUE("seller_account_id","report_type","row_hash")
);
--> statement-breakpoint
CREATE TABLE "raw_report_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"report_run_id" uuid NOT NULL,
	"report_type" text NOT NULL,
	"document_id" text NOT NULL,
	"compression" text,
	"charset" text NOT NULL,
	"byte_size" integer NOT NULL,
	"sha256" char(64) NOT NULL,
	"content" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "raw_report_files_run_uidx" UNIQUE("report_run_id")
);
--> statement-breakpoint
CREATE TABLE "report_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"report_type" text NOT NULL,
	"amazon_report_id" text,
	"window_start" timestamp with time zone NOT NULL,
	"window_end" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"document_id" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"error" text,
	"rows_parsed" integer,
	"rows_upserted" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "returns_mfn" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"report_run_id" uuid,
	"order_id" text NOT NULL,
	"order_item_id" text NOT NULL,
	"return_request_date" timestamp with time zone NOT NULL,
	"order_date" timestamp with time zone,
	"return_request_status" text,
	"amazon_rma_id" text,
	"merchant_rma_id" text,
	"label_type" text,
	"label_cost_minor" bigint,
	"currency_code" char(3),
	"return_carrier" text,
	"tracking_id" text,
	"label_to_be_paid_by" text,
	"a_to_z_claim" text,
	"is_prime" text,
	"asin" text,
	"merchant_sku" text,
	"item_name" text,
	"return_quantity" integer,
	"return_reason" text,
	"in_policy" text,
	"return_type" text,
	"resolution" text,
	"invoice_number" text,
	"return_delivery_date" timestamp with time zone,
	"order_amount_minor" bigint,
	"order_quantity" integer,
	"safet_action_reason" text,
	"safet_claim_id" text,
	"safet_claim_state" text,
	"safet_claim_creation_time" timestamp with time zone,
	"safet_claim_reimbursement_amount_minor" bigint,
	"refunded_amount_minor" bigint,
	"category" text,
	"extra" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "returns_mfn_seller_item_request_uidx" UNIQUE("seller_account_id","order_id","order_item_id","return_request_date")
);
--> statement-breakpoint
ALTER TABLE "fba_report_rows" ADD CONSTRAINT "fba_report_rows_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fba_report_rows" ADD CONSTRAINT "fba_report_rows_report_run_id_report_runs_id_fk" FOREIGN KEY ("report_run_id") REFERENCES "public"."report_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raw_report_files" ADD CONSTRAINT "raw_report_files_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raw_report_files" ADD CONSTRAINT "raw_report_files_report_run_id_report_runs_id_fk" FOREIGN KEY ("report_run_id") REFERENCES "public"."report_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_runs" ADD CONSTRAINT "report_runs_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "returns_mfn" ADD CONSTRAINT "returns_mfn_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "returns_mfn" ADD CONSTRAINT "returns_mfn_report_run_id_report_runs_id_fk" FOREIGN KEY ("report_run_id") REFERENCES "public"."report_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_runs_seller_type_window_idx" ON "report_runs" USING btree ("seller_account_id","report_type","window_start");--> statement-breakpoint
CREATE INDEX "returns_mfn_seller_order_idx" ON "returns_mfn" USING btree ("seller_account_id","order_id");--> statement-breakpoint
-- Distinct values of the free-text MFN return fields, so new Amazon values are easy to spot.
CREATE VIEW "returns_mfn_distinct_values" AS
SELECT "seller_account_id", 'return_type' AS "field", "return_type" AS "value", count(*) AS "rows" FROM "returns_mfn" GROUP BY 1, 3
UNION ALL SELECT "seller_account_id", 'return_reason', "return_reason", count(*) FROM "returns_mfn" GROUP BY 1, 3
UNION ALL SELECT "seller_account_id", 'in_policy', "in_policy", count(*) FROM "returns_mfn" GROUP BY 1, 3
UNION ALL SELECT "seller_account_id", 'resolution', "resolution", count(*) FROM "returns_mfn" GROUP BY 1, 3
UNION ALL SELECT "seller_account_id", 'return_request_status', "return_request_status", count(*) FROM "returns_mfn" GROUP BY 1, 3
UNION ALL SELECT "seller_account_id", 'a_to_z_claim', "a_to_z_claim", count(*) FROM "returns_mfn" GROUP BY 1, 3
UNION ALL SELECT "seller_account_id", 'safet_claim_state', "safet_claim_state", count(*) FROM "returns_mfn" GROUP BY 1, 3;
