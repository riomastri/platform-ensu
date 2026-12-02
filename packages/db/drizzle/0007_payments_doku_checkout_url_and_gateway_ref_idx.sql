ALTER TABLE "payments" ADD COLUMN "checkout_url" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "checkout_expires_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_doku_gateway_reference_unique_idx" ON "payments" USING btree ("gateway_reference") WHERE "payments"."provider" = 'doku' AND "payments"."gateway_reference" IS NOT NULL;