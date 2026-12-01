CREATE TABLE "fin_balances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_account_id" uuid NOT NULL,
	"marketplace_id" text NOT NULL,
	"account_type" text NOT NULL,
	"snapshot_date" date NOT NULL,
	"path" text NOT NULL,
	"balance_type" text NOT NULL,
	"depth" integer NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"last_updated_time" text,
	"fetched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "fin_balances_snapshot_uidx" UNIQUE("seller_account_id","marketplace_id","account_type","snapshot_date","path")
);
--> statement-breakpoint
ALTER TABLE "fin_balances" ADD CONSTRAINT "fin_balances_seller_account_id_seller_accounts_id_fk" FOREIGN KEY ("seller_account_id") REFERENCES "public"."seller_accounts"("id") ON DELETE cascade ON UPDATE no action;