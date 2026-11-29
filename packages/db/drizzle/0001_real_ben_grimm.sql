CREATE EXTENSION IF NOT EXISTS postgis;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE TYPE "public"."admin_type" AS ENUM('kabupaten', 'kota');--> statement-breakpoint
CREATE TYPE "public"."affiliate_entity_type" AS ENUM('individual_id', 'corporate_id', 'foreign_partner');--> statement-breakpoint
CREATE TYPE "public"."affiliate_segment" AS ENUM('hospitality_qr', 'creator_blogger', 'b2b_agent', 'alumni_referral');--> statement-breakpoint
CREATE TYPE "public"."affiliate_status" AS ENUM('pending_kyc', 'active', 'suspended');--> statement-breakpoint
CREATE TYPE "public"."ai_escalation_category" AS ENUM('CUSTOM_COMPLEX', 'SAFETY', 'DISPUTE', 'PAYMENT_HELP');--> statement-breakpoint
CREATE TYPE "public"."ai_escalation_status" AS ENUM('OPEN', 'IN_PROGRESS', 'RESOLVED');--> statement-breakpoint
CREATE TYPE "public"."ai_locale" AS ENUM('id', 'en');--> statement-breakpoint
CREATE TYPE "public"."ai_message_role" AS ENUM('user', 'assistant', 'tool');--> statement-breakpoint
CREATE TYPE "public"."ai_source_type" AS ENUM('destination', 'experience', 'itinerary_product', 'safety_policy');--> statement-breakpoint
CREATE TYPE "public"."booking_status" AS ENUM('DRAFT', 'BOOKING_REQUESTED', 'SUPPLIER_REVIEW', 'SUPPLIER_CONFIRMED', 'AWAITING_PAYMENT', 'PAYMENT_COMPLETED', 'BOOKING_CONFIRMED', 'EXPERIENCE_COMPLETED', 'EXPIRED', 'REJECTED_BY_SUPPLIER', 'CANCELLED_BY_TRAVELER', 'CANCELLED_BY_PROVIDER', 'CANCELLED_SAFETY_OFFICIAL', 'CLOSED');--> statement-breakpoint
CREATE TYPE "public"."capacity_basis" AS ENUM('PAX', 'UNIT', 'SESSION');--> statement-breakpoint
CREATE TYPE "public"."completion_source" AS ENUM('supplier_portal', 'admin_cs_fallback');--> statement-breakpoint
CREATE TYPE "public"."credit_restoration_action" AS ENUM('NONE', 'RESTORE_UNREDEEMED', 'FORFEITED');--> statement-breakpoint
CREATE TYPE "public"."dispute_status" AS ENUM('OPEN', 'INVESTIGATING', 'RESOLVED_TRAVELER', 'RESOLVED_SUPPLIER', 'CLOSED');--> statement-breakpoint
CREATE TYPE "public"."dispute_type" AS ENUM('24H_COMPLAINT', 'SAFETY', 'FRAUD', 'CHARGEBACK');--> statement-breakpoint
CREATE TYPE "public"."experience_category" AS ENUM('guided-experience', 'signature-package', 'private-transfer', 'speedboat-charter', 'nature-adventure');--> statement-breakpoint
CREATE TYPE "public"."experience_status" AS ENUM('pending_review', 'active', 'paused');--> statement-breakpoint
CREATE TYPE "public"."hold_status" AS ENUM('ACTIVE', 'COMMITTED', 'RELEASED');--> statement-breakpoint
CREATE TYPE "public"."hub_type" AS ENUM('airport', 'ferry_port', 'harbor', 'land_hub');--> statement-breakpoint
CREATE TYPE "public"."inventory_mode" AS ENUM('PER_PAX', 'PER_UNIT', 'PER_SLOT');--> statement-breakpoint
CREATE TYPE "public"."itinerary_credit_status" AS ENUM('UNREDEEMED', 'RESERVED', 'REDEEMED');--> statement-breakpoint
CREATE TYPE "public"."itinerary_order_status" AS ENUM('PENDING_PAYMENT', 'PAID', 'PDF_READY', 'PDF_FAILED', 'REFUNDED');--> statement-breakpoint
CREATE TYPE "public"."kyb_status" AS ENUM('PENDING', 'APPROVED', 'SUSPENDED');--> statement-breakpoint
CREATE TYPE "public"."ledger_account_code" AS ENUM('CASH_DOKU_CLEARING', 'CASH_WISE_BANK', 'PLATFORM_COMMISSION_REV', 'PLATFORM_1P_GROSS_REV', 'ITINERARY_DIGITAL_REV', 'SUPPLIER_PAYABLE', 'MENTAWAI_COMMUNITY_PAYABLE', 'TRAVELER_REFUND_PAYABLE', 'MDR_EXPENSE', 'PDF_CREDIT_DISCOUNT_EXPENSE', 'WISE_RETURN_FEE_EXPENSE', 'CHARGEBACK_RECEIVABLE');--> statement-breakpoint
CREATE TYPE "public"."ledger_direction" AS ENUM('DEBIT', 'CREDIT');--> statement-breakpoint
CREATE TYPE "public"."notification_channel" AS ENUM('email', 'whatsapp');--> statement-breakpoint
CREATE TYPE "public"."notification_status" AS ENUM('PENDING', 'SENT', 'FALLBACK_EMAIL', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."operator_tier" AS ENUM('1P', '3P');--> statement-breakpoint
CREATE TYPE "public"."payment_provider" AS ENUM('doku', 'wise', 'midtrans_port');--> statement-breakpoint
CREATE TYPE "public"."payment_reconciliation_status" AS ENUM('PENDING', 'MATCHED', 'MANUAL_REVIEW', 'REJECTED');--> statement-breakpoint
CREATE TYPE "public"."refund_reason_type" AS ENUM('TRAVELER_CANCEL', 'PROVIDER_CANCEL', 'PROVIDER_NOSHOW', 'SAFETY_OFFICIAL', 'EXPIRED_LATE_PAYMENT');--> statement-breakpoint
CREATE TYPE "public"."refund_status" AS ENUM('PENDING', 'APPROVED', 'EXECUTED', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."review_status" AS ENUM('NOT_ELIGIBLE', 'REVIEW_ELIGIBLE', 'REVIEW_SUBMITTED');--> statement-breakpoint
CREATE TYPE "public"."settlement_status" AS ENUM('UNPAID', 'HELD', 'DISPUTE_HOLD', 'READY_FOR_RELEASE', 'SETTLEMENT_RELEASED', 'REFUND_PENDING', 'REFUNDED', 'CHARGEBACK_OPEN');--> statement-breakpoint
CREATE TYPE "public"."split_settlement_status" AS ENUM('NOT_APPLICABLE', 'PENDING_CONFIG', 'APPLIED', 'FALLBACK_DEFAULT_ACCOUNT', 'RECONCILED');--> statement-breakpoint
CREATE TYPE "public"."tax_withholding_type" AS ENUM('PPH21_NON_EMP', 'PPH23_CORP', 'PPH26_FOREIGN', 'EXEMPT');--> statement-breakpoint
CREATE TYPE "public"."verification_method" AS ENUM('voucher_code', 'traveler_otp', 'recorded_acknowledgement', 'admin_evidence');--> statement-breakpoint
CREATE TABLE "invitation" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"email" text NOT NULL,
	"role" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"inviter_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organization" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"logo" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"metadata" text,
	CONSTRAINT "organization_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "provinces" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"country_code" char(2) DEFAULT 'ID' NOT NULL,
	"slug" text NOT NULL,
	"name_id" text NOT NULL,
	"name_en" text NOT NULL,
	"expansion_wave" smallint NOT NULL,
	"is_bookable" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provinces_slug_unique" UNIQUE("slug"),
	CONSTRAINT "provinces_expansion_wave_check" CHECK ("provinces"."expansion_wave" BETWEEN 1 AND 4)
);
--> statement-breakpoint
CREATE TABLE "regions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"province_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name_id" text NOT NULL,
	"name_en" text NOT NULL,
	"admin_type" "admin_type" NOT NULL,
	"expansion_wave" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "regions_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "transit_hubs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"province_id" uuid NOT NULL,
	"hub_type" "hub_type" NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"geom" geography(Point, 4326) NOT NULL,
	"weather_zone_id" text NOT NULL,
	"requires_h_minus_1" boolean DEFAULT false NOT NULL,
	CONSTRAINT "transit_hubs_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "supplier_kyb_docs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"supplier_id" uuid NOT NULL,
	"doc_type" text NOT NULL,
	"r2_private_key" text NOT NULL,
	"insurance_policy_ref" text,
	"insurer_written_confirmed_at" timestamp with time zone,
	"verified_by_admin_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" text NOT NULL,
	"display_name" text NOT NULL,
	"kyb_status" "kyb_status" DEFAULT 'PENDING' NOT NULL,
	"is_active" boolean DEFAULT false NOT NULL,
	"is_urgent_approved" boolean DEFAULT false NOT NULL,
	"bank_account_settlement_id" text NOT NULL,
	"doku_sub_account_profile_id" text,
	"pks_signed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppliers_organization_id_unique" UNIQUE("organization_id")
);
--> statement-breakpoint
CREATE TABLE "experiences" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"supplier_id" uuid NOT NULL,
	"region_id" uuid NOT NULL,
	"transit_hub_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"category" "experience_category" NOT NULL,
	"title_id" text NOT NULL,
	"title_en" text NOT NULL,
	"summary_id" text NOT NULL,
	"summary_en" text NOT NULL,
	"operator_tier" "operator_tier" NOT NULL,
	"base_currency" char(3) DEFAULT 'IDR' NOT NULL,
	"base_price_idr" bigint NOT NULL,
	"inventory_mode" "inventory_mode" NOT NULL,
	"capacity_basis" "capacity_basis" NOT NULL,
	"max_pax_per_unit" integer,
	"minimum_advance_hours" integer NOT NULL,
	"supports_urgent_sla" boolean DEFAULT false NOT NULL,
	"urgent_booking_window_hours" integer,
	"is_high_risk" boolean DEFAULT false NOT NULL,
	"is_frozen_safety" boolean DEFAULT false NOT NULL,
	"default_activity_end_time_wib" time NOT NULL,
	"community_share_pct" numeric(5, 2),
	"custom_cancel_policy_json" jsonb,
	"policy_version" integer DEFAULT 1 NOT NULL,
	"status" "experience_status" DEFAULT 'pending_review' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "experiences_slug_unique" UNIQUE("slug"),
	CONSTRAINT "experiences_capacity_basis_check" CHECK ((("experiences"."inventory_mode" = 'PER_PAX' AND "experiences"."capacity_basis" = 'PAX') OR ("experiences"."inventory_mode" = 'PER_UNIT' AND "experiences"."capacity_basis" = 'UNIT') OR ("experiences"."inventory_mode" = 'PER_SLOT' AND "experiences"."capacity_basis" IN ('PAX', 'SESSION')))),
	CONSTRAINT "experiences_urgent_sla_check" CHECK ((("experiences"."supports_urgent_sla" = false AND "experiences"."urgent_booking_window_hours" IS NULL) OR ("experiences"."supports_urgent_sla" = true AND "experiences"."urgent_booking_window_hours" IS NOT NULL AND "experiences"."urgent_booking_window_hours" > "experiences"."minimum_advance_hours")))
);
--> statement-breakpoint
CREATE TABLE "availability_schedules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"experience_id" uuid NOT NULL,
	"service_date" date NOT NULL,
	"slot_label" text DEFAULT 'default' NOT NULL,
	"capacity_basis" "capacity_basis" NOT NULL,
	"total_capacity" integer NOT NULL,
	"committed_capacity" integer DEFAULT 0 NOT NULL,
	"is_blackout" boolean DEFAULT false NOT NULL,
	"scheduled_start_at" timestamp with time zone NOT NULL,
	"scheduled_end_at" timestamp with time zone NOT NULL,
	CONSTRAINT "availability_schedules_exp_date_slot_uidx" UNIQUE("experience_id","service_date","slot_label"),
	CONSTRAINT "availability_schedules_committed_non_neg" CHECK ("availability_schedules"."committed_capacity" >= 0),
	CONSTRAINT "availability_schedules_total_non_neg" CHECK ("availability_schedules"."total_capacity" >= 0)
);
--> statement-breakpoint
CREATE TABLE "inventory_hold_schedules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"hold_id" uuid NOT NULL,
	"schedule_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	CONSTRAINT "inventory_hold_schedules_hold_schedule_uidx" UNIQUE("hold_id","schedule_id"),
	CONSTRAINT "inventory_hold_schedules_qty_pos" CHECK ("inventory_hold_schedules"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "inventory_holds" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"booking_id" uuid NOT NULL,
	"hold_status" "hold_status" DEFAULT 'ACTIVE' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"released_at" timestamp with time zone,
	CONSTRAINT "inventory_holds_booking_id_unique" UNIQUE("booking_id")
);
--> statement-breakpoint
CREATE TABLE "booking_status_audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"booking_id" uuid NOT NULL,
	"actor_user_id" text,
	"actor_role" text NOT NULL,
	"from_state" text NOT NULL,
	"to_state" text NOT NULL,
	"completion_source" "completion_source",
	"verification_method" "verification_method",
	"evidence_reference" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_audit_completed_evidence_check" CHECK (("booking_status_audit_logs"."to_state" <> 'EXPERIENCE_COMPLETED' OR ("booking_status_audit_logs"."completion_source" IS NOT NULL AND "booking_status_audit_logs"."verification_method" IS NOT NULL AND "booking_status_audit_logs"."evidence_reference" IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "bookings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"booking_code" text NOT NULL,
	"user_id" text NOT NULL,
	"experience_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"service_start_date" date NOT NULL,
	"service_end_date" date NOT NULL,
	"scheduled_end_at" timestamp with time zone NOT NULL,
	"operator_tier" "operator_tier" NOT NULL,
	"booked_pax_count" integer NOT NULL,
	"booked_unit_count" integer DEFAULT 1 NOT NULL,
	"unit_price_idr" bigint NOT NULL,
	"gross_total_idr" bigint NOT NULL,
	"pdf_credit_applied_idr" bigint DEFAULT 0 NOT NULL,
	"net_payable_idr" bigint NOT NULL,
	"commission_rate_bps" integer NOT NULL,
	"platform_commission_idr" bigint NOT NULL,
	"supplier_net_idr" bigint NOT NULL,
	"community_share_pct" numeric(5, 2),
	"community_share_idr" bigint DEFAULT 0 NOT NULL,
	"assumed_mdr_ceiling_idr" bigint DEFAULT 0 NOT NULL,
	"affiliate_commission_idr" bigint DEFAULT 0 NOT NULL,
	"cancel_policy_snapshot_json" jsonb NOT NULL,
	"product_policy_version" integer NOT NULL,
	"booking_status" "booking_status" DEFAULT 'DRAFT' NOT NULL,
	"settlement_status" "settlement_status" DEFAULT 'UNPAID' NOT NULL,
	"review_status" "review_status" DEFAULT 'NOT_ELIGIBLE' NOT NULL,
	"web_voucher_code" text,
	"web_voucher_token" text,
	"experience_completed_at" timestamp with time zone,
	"complaint_window_starts_at" timestamp with time zone,
	"complaint_window_ends_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bookings_booking_code_unique" UNIQUE("booking_code"),
	CONSTRAINT "bookings_web_voucher_code_unique" UNIQUE("web_voucher_code"),
	CONSTRAINT "bookings_web_voucher_token_unique" UNIQUE("web_voucher_token")
);
--> statement-breakpoint
CREATE TABLE "reviews" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"booking_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"experience_id" uuid NOT NULL,
	"rating" smallint NOT NULL,
	"comment" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reviews_booking_id_unique" UNIQUE("booking_id"),
	CONSTRAINT "reviews_rating_check" CHECK ("reviews"."rating" BETWEEN 1 AND 5)
);
--> statement-breakpoint
CREATE TABLE "payment_fee_configs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"method_code" text NOT NULL,
	"display_name" text NOT NULL,
	"is_enabled_on_checkout" boolean DEFAULT true NOT NULL,
	"is_rate_confirmed" boolean DEFAULT false NOT NULL,
	"mdr_pct_bps" integer NOT NULL,
	"fixed_fee_idr" bigint NOT NULL,
	"vat_on_fee_bps" integer DEFAULT 1100 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_fee_configs_method_code_unique" UNIQUE("method_code")
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"booking_id" uuid,
	"itinerary_order_id" uuid,
	"provider" "payment_provider" NOT NULL,
	"payment_channel" text NOT NULL,
	"gateway_reference" text,
	"idempotency_key" text NOT NULL,
	"doku_request_id" text,
	"split_settlement_status" "split_settlement_status" DEFAULT 'NOT_APPLICABLE' NOT NULL,
	"wise_ref_code" text,
	"wise_quote_expires_at" timestamp with time zone,
	"expected_idr" bigint NOT NULL,
	"actual_received_idr" bigint,
	"payment_reconciliation_status" "payment_reconciliation_status" DEFAULT 'PENDING' NOT NULL,
	"payment_status" text NOT NULL,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "payments_doku_request_id_unique" UNIQUE("doku_request_id"),
	CONSTRAINT "payments_wise_ref_code_unique" UNIQUE("wise_ref_code"),
	CONSTRAINT "payments_target_xor_check" CHECK ((("payments"."booking_id" IS NOT NULL) <> ("payments"."itinerary_order_id" IS NOT NULL)))
);
--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"journal_id" uuid NOT NULL,
	"booking_id" uuid,
	"itinerary_order_id" uuid,
	"supplier_id" uuid,
	"account_code" "ledger_account_code" NOT NULL,
	"direction" "ledger_direction" NOT NULL,
	"amount_idr" bigint NOT NULL,
	"reversal_of_entry_id" uuid,
	"idempotency_key" text NOT NULL,
	"tax_withholding_type" "tax_withholding_type" DEFAULT 'EXEMPT' NOT NULL,
	"tax_withholding_idr" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_entries_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "ledger_entries_amount_pos" CHECK ("ledger_entries"."amount_idr" > 0)
);
--> statement-breakpoint
CREATE TABLE "disputes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"booking_id" uuid NOT NULL,
	"dispute_type" "dispute_type" NOT NULL,
	"opened_by_user_id" text NOT NULL,
	"status" "dispute_status" DEFAULT 'OPEN' NOT NULL,
	"evidence_json" jsonb NOT NULL,
	"resolution_notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "refunds" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"booking_id" uuid,
	"itinerary_order_id" uuid,
	"payment_id" uuid NOT NULL,
	"reason_type" "refund_reason_type" NOT NULL,
	"refund_basis_idr" bigint NOT NULL,
	"refund_amount_idr" bigint NOT NULL,
	"credit_restoration_action" "credit_restoration_action" DEFAULT 'NONE' NOT NULL,
	"mdr_absorbed_by_platform_idr" bigint DEFAULT 0 NOT NULL,
	"wise_return_fee_idr" bigint DEFAULT 0 NOT NULL,
	"status" "refund_status" DEFAULT 'PENDING' NOT NULL,
	"verified_by_cs_id" text,
	"approved_by_admin_id" text,
	"executed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "itinerary_orders" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" text NOT NULL,
	"itinerary_product_id" uuid NOT NULL,
	"order_status" "itinerary_order_status" DEFAULT 'PENDING_PAYMENT' NOT NULL,
	"credit_status" "itinerary_credit_status" DEFAULT 'UNREDEEMED' NOT NULL,
	"credited_to_booking_id" uuid,
	"pdf_r2_key" text,
	"pdf_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "itinerary_orders_credited_to_booking_id_unique" UNIQUE("credited_to_booking_id")
);
--> statement-breakpoint
CREATE TABLE "itinerary_products" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"slug" text NOT NULL,
	"title_id" text NOT NULL,
	"title_en" text NOT NULL,
	"summary_id" text NOT NULL,
	"summary_en" text NOT NULL,
	"price_idr" bigint NOT NULL,
	"min_booking_threshold_idr" bigint DEFAULT 2500000 NOT NULL,
	"pdf_template_version" integer DEFAULT 1 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "itinerary_products_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "notifications_outbox" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"booking_id" uuid,
	"recipient_user_id" text,
	"channel" "notification_channel" NOT NULL,
	"template_code" text NOT NULL,
	"payload_json" jsonb NOT NULL,
	"status" "notification_status" DEFAULT 'PENDING' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "rate_limit_buckets" (
	"bucket_key" text PRIMARY KEY NOT NULL,
	"window_started_at" timestamp with time zone NOT NULL,
	"request_count" integer DEFAULT 0 NOT NULL,
	"blocked_until" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "affiliate_commissions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"affiliate_id" uuid NOT NULL,
	"booking_id" uuid,
	"itinerary_order_id" uuid,
	"net_gbv_idr" bigint NOT NULL,
	"commission_rate_pct" numeric(5, 2) NOT NULL,
	"gross_commission_idr" bigint NOT NULL,
	"withholding_tax_type" "tax_withholding_type" NOT NULL,
	"withholding_tax_idr" bigint NOT NULL,
	"net_payout_idr" bigint NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"eligible_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "affiliate_commissions_booking_id_unique" UNIQUE("booking_id")
);
--> statement-breakpoint
CREATE TABLE "affiliates" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" text NOT NULL,
	"affiliate_code" text NOT NULL,
	"segment" "affiliate_segment" NOT NULL,
	"entity_type" "affiliate_entity_type" NOT NULL,
	"tax_id_number_enc" text,
	"has_npwp" boolean DEFAULT false NOT NULL,
	"has_tax_treaty_doc" boolean DEFAULT false NOT NULL,
	"payout_channel" text NOT NULL,
	"payout_account_enc" text NOT NULL,
	"status" "affiliate_status" DEFAULT 'pending_kyc' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "affiliates_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "affiliates_affiliate_code_unique" UNIQUE("affiliate_code")
);
--> statement-breakpoint
CREATE TABLE "ai_daily_usage" (
	"usage_date" date PRIMARY KEY NOT NULL,
	"cf_neurons_estimated" integer DEFAULT 0 NOT NULL,
	"cf_request_count" integer DEFAULT 0 NOT NULL,
	"alibaba_failover_count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_escalations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"thread_id" uuid NOT NULL,
	"user_id" text,
	"category" "ai_escalation_category" NOT NULL,
	"summary_scrubbed" text NOT NULL,
	"status" "ai_escalation_status" DEFAULT 'OPEN' NOT NULL,
	"assigned_cs_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ai_knowledge_chunks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"locale" "ai_locale" NOT NULL,
	"source_type" "ai_source_type" NOT NULL,
	"source_id" uuid NOT NULL,
	"title" text NOT NULL,
	"content_text" text NOT NULL,
	"embedding" vector(1024) NOT NULL,
	"fts_tsv" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(content_text, ''))) STORED NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_messages" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"thread_id" uuid NOT NULL,
	"role" "ai_message_role" NOT NULL,
	"content_scrubbed" text NOT NULL,
	"model_provider" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_threads" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" text,
	"visitor_session_hash" text,
	"locale" "ai_locale" DEFAULT 'id' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_tool_audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"thread_id" uuid NOT NULL,
	"tool_name" text NOT NULL,
	"args_scrubbed_json" jsonb NOT NULL,
	"approval_required" boolean DEFAULT false NOT NULL,
	"approval_resolved_by_user_id" text,
	"execution_status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "session" ADD COLUMN "active_organization_id" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "role" text DEFAULT 'traveler' NOT NULL;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_inviter_id_user_id_fk" FOREIGN KEY ("inviter_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member" ADD CONSTRAINT "member_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member" ADD CONSTRAINT "member_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "regions" ADD CONSTRAINT "regions_province_id_provinces_id_fk" FOREIGN KEY ("province_id") REFERENCES "public"."provinces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transit_hubs" ADD CONSTRAINT "transit_hubs_province_id_provinces_id_fk" FOREIGN KEY ("province_id") REFERENCES "public"."provinces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_kyb_docs" ADD CONSTRAINT "supplier_kyb_docs_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_kyb_docs" ADD CONSTRAINT "supplier_kyb_docs_verified_by_admin_id_user_id_fk" FOREIGN KEY ("verified_by_admin_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiences" ADD CONSTRAINT "experiences_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiences" ADD CONSTRAINT "experiences_region_id_regions_id_fk" FOREIGN KEY ("region_id") REFERENCES "public"."regions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiences" ADD CONSTRAINT "experiences_transit_hub_id_transit_hubs_id_fk" FOREIGN KEY ("transit_hub_id") REFERENCES "public"."transit_hubs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "availability_schedules" ADD CONSTRAINT "availability_schedules_experience_id_experiences_id_fk" FOREIGN KEY ("experience_id") REFERENCES "public"."experiences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_hold_schedules" ADD CONSTRAINT "inventory_hold_schedules_hold_id_inventory_holds_id_fk" FOREIGN KEY ("hold_id") REFERENCES "public"."inventory_holds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_hold_schedules" ADD CONSTRAINT "inventory_hold_schedules_schedule_id_availability_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."availability_schedules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_holds" ADD CONSTRAINT "inventory_holds_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_status_audit_logs" ADD CONSTRAINT "booking_status_audit_logs_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_status_audit_logs" ADD CONSTRAINT "booking_status_audit_logs_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_experience_id_experiences_id_fk" FOREIGN KEY ("experience_id") REFERENCES "public"."experiences"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_experience_id_experiences_id_fk" FOREIGN KEY ("experience_id") REFERENCES "public"."experiences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_itinerary_order_id_itinerary_orders_id_fk" FOREIGN KEY ("itinerary_order_id") REFERENCES "public"."itinerary_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_itinerary_order_id_itinerary_orders_id_fk" FOREIGN KEY ("itinerary_order_id") REFERENCES "public"."itinerary_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_reversal_of_entry_id_ledger_entries_id_fk" FOREIGN KEY ("reversal_of_entry_id") REFERENCES "public"."ledger_entries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_opened_by_user_id_user_id_fk" FOREIGN KEY ("opened_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_itinerary_order_id_itinerary_orders_id_fk" FOREIGN KEY ("itinerary_order_id") REFERENCES "public"."itinerary_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_verified_by_cs_id_user_id_fk" FOREIGN KEY ("verified_by_cs_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_approved_by_admin_id_user_id_fk" FOREIGN KEY ("approved_by_admin_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "itinerary_orders" ADD CONSTRAINT "itinerary_orders_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "itinerary_orders" ADD CONSTRAINT "itinerary_orders_itinerary_product_id_itinerary_products_id_fk" FOREIGN KEY ("itinerary_product_id") REFERENCES "public"."itinerary_products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "itinerary_orders" ADD CONSTRAINT "itinerary_orders_credited_to_booking_id_bookings_id_fk" FOREIGN KEY ("credited_to_booking_id") REFERENCES "public"."bookings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications_outbox" ADD CONSTRAINT "notifications_outbox_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications_outbox" ADD CONSTRAINT "notifications_outbox_recipient_user_id_user_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "affiliate_commissions" ADD CONSTRAINT "affiliate_commissions_affiliate_id_affiliates_id_fk" FOREIGN KEY ("affiliate_id") REFERENCES "public"."affiliates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "affiliate_commissions" ADD CONSTRAINT "affiliate_commissions_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "affiliate_commissions" ADD CONSTRAINT "affiliate_commissions_itinerary_order_id_itinerary_orders_id_fk" FOREIGN KEY ("itinerary_order_id") REFERENCES "public"."itinerary_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "affiliates" ADD CONSTRAINT "affiliates_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_escalations" ADD CONSTRAINT "ai_escalations_thread_id_ai_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."ai_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_escalations" ADD CONSTRAINT "ai_escalations_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_escalations" ADD CONSTRAINT "ai_escalations_assigned_cs_id_user_id_fk" FOREIGN KEY ("assigned_cs_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_messages" ADD CONSTRAINT "ai_messages_thread_id_ai_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."ai_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_threads" ADD CONSTRAINT "ai_threads_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_tool_audit_logs" ADD CONSTRAINT "ai_tool_audit_logs_thread_id_ai_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."ai_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_tool_audit_logs" ADD CONSTRAINT "ai_tool_audit_logs_approval_resolved_by_user_id_user_id_fk" FOREIGN KEY ("approval_resolved_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invitation_organizationId_idx" ON "invitation" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "invitation_email_idx" ON "invitation" USING btree ("email");--> statement-breakpoint
CREATE INDEX "member_organizationId_idx" ON "member" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "member_userId_idx" ON "member" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "organization_slug_uidx" ON "organization" USING btree ("slug");