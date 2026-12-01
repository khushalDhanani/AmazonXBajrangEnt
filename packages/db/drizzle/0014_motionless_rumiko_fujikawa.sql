CREATE TABLE "fin_summaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"marketplace_id" text NOT NULL,
	"account_type" text NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"net_proceeds_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "fin_summaries_period_uidx" UNIQUE("seller_account_id","marketplace_id","account_type","period_start")
);
--> statement-breakpoint
CREATE TABLE "fin_summary_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"summary_id" uuid NOT NULL,
	"path" text NOT NULL,
	"breakdown_type" text NOT NULL,
	"depth" integer NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	CONSTRAINT "fin_summary_lines_path_uidx" UNIQUE("summary_id","path")
);
--> statement-breakpoint
ALTER TABLE "fin_summaries" ADD CONSTRAINT "fin_summaries_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fin_summary_lines" ADD CONSTRAINT "fin_summary_lines_summary_id_fin_summaries_id_fk" FOREIGN KEY ("summary_id") REFERENCES "public"."fin_summaries"("id") ON DELETE cascade ON UPDATE no action;