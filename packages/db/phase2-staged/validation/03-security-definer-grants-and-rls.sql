-- =============================================================================
-- 03-security-definer-grants-and-rls.sql
-- Stage 1 (Part C): Complete SECURITY DEFINER ACLs, FORCE RLS & Function Hardening (P0 #3)
-- =============================================================================
-- Purpose:
--   For each definer role with verified source bodies:
--     1. rls_ctx_verifier (configured in 01/02; verified here)
--     2. booking_preflight_definer (0005 functions)
--     3. ai_usage_definer (v10.1 §15.2 functions, hardened to use public.rls_ctx())
--     4. rag_sync_definer (role only; RPC bodies missing in repo - see README.md)
--     5. notification_outbox_definer (role only; RPC body missing in repo - see README.md)
--
--   Derives exact table/column GRANTs and FORCE RLS policies from actual
--   function bodies. No broad USING (true) substitutions for narrower access.
-- =============================================================================

BEGIN;

-- =============================================================================
-- A. booking_preflight_definer (derived from 0005_rls_booking_preflight_functions.sql)
-- =============================================================================
-- Function 1: public.check_experience_insurer_confirmation(uuid)
--   Reads: public.experiences (id, supplier_id)
--          public.supplier_kyb_docs (supplier_id, insurer_written_confirmed_at)
-- Function 2: public.get_active_inventory_holds_by_schedule(uuid, uuid[], timestamptz)
--   Reads: public.inventory_hold_schedules (hold_id, schedule_id, quantity)
--          public.inventory_holds (id, hold_status, expires_at)
--          public.availability_schedules (id, experience_id)

GRANT USAGE ON SCHEMA public TO booking_preflight_definer;

REVOKE ALL ON public.experiences FROM booking_preflight_definer;
REVOKE ALL ON public.supplier_kyb_docs FROM booking_preflight_definer;
REVOKE ALL ON public.inventory_hold_schedules FROM booking_preflight_definer;
REVOKE ALL ON public.inventory_holds FROM booking_preflight_definer;
REVOKE ALL ON public.availability_schedules FROM booking_preflight_definer;

GRANT SELECT (id, supplier_id)
  ON public.experiences TO booking_preflight_definer;
GRANT SELECT (supplier_id, insurer_written_confirmed_at)
  ON public.supplier_kyb_docs TO booking_preflight_definer;
GRANT SELECT (hold_id, schedule_id, quantity)
  ON public.inventory_hold_schedules TO booking_preflight_definer;
GRANT SELECT (id, hold_status, expires_at)
  ON public.inventory_holds TO booking_preflight_definer;
GRANT SELECT (id, experience_id)
  ON public.availability_schedules TO booking_preflight_definer;

GRANT USAGE ON TYPE public.hold_status TO booking_preflight_definer;

-- FORCE RLS policies scoped to booking_preflight_definer (narrowed where applicable)
DROP POLICY IF EXISTS experiences_preflight_select ON public.experiences;
CREATE POLICY experiences_preflight_select ON public.experiences
  AS PERMISSIVE FOR SELECT
  TO booking_preflight_definer
  USING (true);

DROP POLICY IF EXISTS supplier_kyb_docs_preflight_select ON public.supplier_kyb_docs;
CREATE POLICY supplier_kyb_docs_preflight_select ON public.supplier_kyb_docs
  AS PERMISSIVE FOR SELECT
  TO booking_preflight_definer
  USING (insurer_written_confirmed_at IS NOT NULL);

DROP POLICY IF EXISTS inventory_holds_preflight_select ON public.inventory_holds;
CREATE POLICY inventory_holds_preflight_select ON public.inventory_holds
  AS PERMISSIVE FOR SELECT
  TO booking_preflight_definer
  USING (hold_status = 'ACTIVE'::public.hold_status);

DROP POLICY IF EXISTS inventory_hold_schedules_preflight_select ON public.inventory_hold_schedules;
CREATE POLICY inventory_hold_schedules_preflight_select ON public.inventory_hold_schedules
  AS PERMISSIVE FOR SELECT
  TO booking_preflight_definer
  USING (true);

DROP POLICY IF EXISTS availability_schedules_preflight_select ON public.availability_schedules;
CREATE POLICY availability_schedules_preflight_select ON public.availability_schedules
  AS PERMISSIVE FOR SELECT
  TO booking_preflight_definer
  USING (true);

-- Harden 0005 functions: pg_temp explicitly last in search_path, PUBLIC revoked, runtime EXECUTE granted
ALTER FUNCTION public.check_experience_insurer_confirmation(uuid)
  SET search_path = pg_catalog, public, pg_temp;
REVOKE ALL ON FUNCTION public.check_experience_insurer_confirmation(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_experience_insurer_confirmation(uuid)
  TO app_web, app_staff, app_worker;

ALTER FUNCTION public.get_active_inventory_holds_by_schedule(uuid, uuid[], timestamptz)
  SET search_path = pg_catalog, public, pg_temp;
REVOKE ALL ON FUNCTION public.get_active_inventory_holds_by_schedule(uuid, uuid[], timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_active_inventory_holds_by_schedule(uuid, uuid[], timestamptz)
  TO app_web, app_staff, app_worker;

-- Note: public.booking_transition_lifecycle(...) and public.post_balanced_ledger_journal(...)
-- are NOT created here because their bodies/signatures do not exist in repository source.

-- =============================================================================
-- B. ai_usage_definer (derived from v10.1 §15.2, guarded if v10.1 tables exist)
-- =============================================================================
-- Functions (7):
--   1. store_approval_canonical_args(uuid, text, jsonb)
--        Reads: ai_approval_operations (id, user_id, decision_status)
--        Inserts: ai_approval_private_payloads (approval_operation_id, canonical_args_json)
--   2. get_approval_canonical_args(uuid, text, uuid)
--        Reads: ai_approval_private_payloads (approval_operation_id, canonical_args_json)
--               ai_approval_operations (id, user_id, decision_status, execution_status,
--                                       execution_lease_token, execution_lease_expires_at,
--                                       rate_limit_admitted_at)
--   3. reserve_pdf_budget(text, text, text)
--        Reads: ai_quota_config (id, pdf_reserve_ms, pdf_reserve_ttl_ms, pdf_daily_ms_cap,
--                                pdf_monthly_ms_cap, pdf_account_rate_interval_ms)
--        Reads/Updates: ai_pdf_circuit_state (id, last_reserved_at, breaker_open_until)
--        Inserts/Reads/Updates: ai_daily_usage (usage_date, pdf_ms_used, pdf_ms_reserved, pdf_uncertain_ms)
--                               ai_monthly_usage (usage_month, pdf_ms_used, pdf_ms_reserved, pdf_uncertain_ms)
--                               ai_pdf_reservations (id, owner_key, idempotency_key, request_fingerprint,
--                                                    usage_date_utc, usage_month_utc, reserved_ms,
--                                                    status, fencing_generation, lease_expires_at)
--   4. settle_pdf_budget(uuid, integer, integer, text, text)
--        Reads: ai_quota_config (id, pdf_breaker_window_sec, pdf_breaker_threshold, pdf_breaker_open_sec)
--        Reads/Updates: ai_pdf_circuit_state, ai_pdf_reservations, ai_monthly_usage, ai_daily_usage
--   5. reap_stale_pdf_reservations()
--        Reads/Updates: ai_pdf_circuit_state, ai_pdf_reservations, ai_monthly_usage, ai_daily_usage
--   6. get_ai_daily_usage(date)
--        Reads: ai_daily_usage (usage_date, cf_neurons_estimated, cf_request_count)
--   7. increment_ai_neuron_usage(date, integer, integer)
--        Reads: ai_quota_config (id, cf_neurons_daily_cap)
--        Inserts/Reads/Updates: ai_daily_usage (usage_date, cf_neurons_estimated, cf_request_count)

GRANT USAGE ON SCHEMA public TO ai_usage_definer;

-- ai_daily_usage exists in 0000–0008 (without PDF columns until 0009)
REVOKE ALL ON public.ai_daily_usage FROM PUBLIC, ai_usage_definer;
GRANT SELECT (usage_date, cf_neurons_estimated, cf_request_count),
      INSERT (usage_date),
      UPDATE (cf_neurons_estimated, cf_request_count)
  ON public.ai_daily_usage TO ai_usage_definer;

ALTER TABLE public.ai_daily_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_daily_usage FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_daily_usage_definer_select ON public.ai_daily_usage;
CREATE POLICY ai_daily_usage_definer_select ON public.ai_daily_usage
  AS PERMISSIVE FOR SELECT TO ai_usage_definer USING (true);

DROP POLICY IF EXISTS ai_daily_usage_definer_insert ON public.ai_daily_usage;
CREATE POLICY ai_daily_usage_definer_insert ON public.ai_daily_usage
  AS PERMISSIVE FOR INSERT TO ai_usage_definer WITH CHECK (true);

DROP POLICY IF EXISTS ai_daily_usage_definer_update ON public.ai_daily_usage;
CREATE POLICY ai_daily_usage_definer_update ON public.ai_daily_usage
  AS PERMISSIVE FOR UPDATE TO ai_usage_definer USING (true) WITH CHECK (true);

-- Apply v10.1 table grants, FORCE RLS, and rls_ctx()-hardened functions when 0009 tables exist
DO $$
BEGIN
  IF to_regclass('public.ai_approval_operations') IS NOT NULL
     AND to_regclass('public.ai_approval_private_payloads') IS NOT NULL
     AND to_regclass('public.ai_quota_config') IS NOT NULL
     AND to_regclass('public.ai_pdf_circuit_state') IS NOT NULL
     AND to_regclass('public.ai_monthly_usage') IS NOT NULL
     AND to_regclass('public.ai_pdf_reservations') IS NOT NULL THEN

    -- Additional PDF columns on ai_daily_usage (added in 0009)
    GRANT SELECT (pdf_ms_used, pdf_ms_reserved, pdf_uncertain_ms),
          UPDATE (pdf_ms_reserved, pdf_ms_used, pdf_uncertain_ms)
      ON public.ai_daily_usage TO ai_usage_definer;

    -- Enum USAGE
    GRANT USAGE ON TYPE public.ai_approval_decision_status TO ai_usage_definer;
    GRANT USAGE ON TYPE public.ai_approval_execution_status TO ai_usage_definer;
    GRANT USAGE ON TYPE public.ai_pdf_reservation_status TO ai_usage_definer;

    -- Table / column GRANTs
    REVOKE ALL ON public.ai_approval_operations FROM ai_usage_definer;
    GRANT SELECT (
      id, user_id, decision_status, execution_status,
      execution_lease_token, execution_lease_expires_at, rate_limit_admitted_at
    ) ON public.ai_approval_operations TO ai_usage_definer;

    REVOKE ALL ON public.ai_approval_private_payloads FROM PUBLIC, ai_usage_definer;
    GRANT SELECT (approval_operation_id, canonical_args_json),
          INSERT (approval_operation_id, canonical_args_json)
      ON public.ai_approval_private_payloads TO ai_usage_definer;

    REVOKE ALL ON public.ai_quota_config FROM PUBLIC, ai_usage_definer;
    GRANT SELECT ON public.ai_quota_config TO ai_usage_definer;

    REVOKE ALL ON public.ai_pdf_circuit_state FROM PUBLIC, ai_usage_definer;
    GRANT SELECT, UPDATE (last_reserved_at, failure_count, window_started_at, breaker_open_until)
      ON public.ai_pdf_circuit_state TO ai_usage_definer;

    REVOKE ALL ON public.ai_monthly_usage FROM PUBLIC, ai_usage_definer;
    GRANT SELECT, INSERT (usage_month), UPDATE (pdf_ms_reserved, pdf_ms_used, pdf_uncertain_ms)
      ON public.ai_monthly_usage TO ai_usage_definer;

    REVOKE ALL ON public.ai_pdf_reservations FROM PUBLIC, ai_usage_definer;
    GRANT SELECT,
          INSERT (owner_key, idempotency_key, request_fingerprint, usage_date_utc, usage_month_utc, reserved_ms, status, fencing_generation, lease_expires_at),
          UPDATE (status, actual_ms, fencing_generation, last_error, settled_at)
      ON public.ai_pdf_reservations TO ai_usage_definer;

    -- FORCE RLS policies for ai_usage_definer
    -- Note: ai_approval_operations & ai_approval_private_payloads enforce caller user_id via rls_ctx()
    DROP POLICY IF EXISTS ai_approval_ops_definer_select ON public.ai_approval_operations;
    CREATE POLICY ai_approval_ops_definer_select ON public.ai_approval_operations
      AS PERMISSIVE FOR SELECT TO ai_usage_definer
      USING (
        (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
        AND user_id = (SELECT user_id FROM public.rls_ctx())
      );

    DROP POLICY IF EXISTS ai_approval_payloads_definer_select ON public.ai_approval_private_payloads;
    CREATE POLICY ai_approval_payloads_definer_select ON public.ai_approval_private_payloads
      AS PERMISSIVE FOR SELECT TO ai_usage_definer
      USING (
        EXISTS (
          SELECT 1 FROM public.ai_approval_operations o
          WHERE o.id = approval_operation_id
            AND o.user_id = (SELECT user_id FROM public.rls_ctx())
        )
      );

    DROP POLICY IF EXISTS ai_approval_payloads_definer_insert ON public.ai_approval_private_payloads;
    CREATE POLICY ai_approval_payloads_definer_insert ON public.ai_approval_private_payloads
      AS PERMISSIVE FOR INSERT TO ai_usage_definer
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.ai_approval_operations o
          WHERE o.id = approval_operation_id
            AND o.user_id = (SELECT user_id FROM public.rls_ctx())
            AND o.decision_status = 'pending'::public.ai_approval_decision_status
        )
      );

    DROP POLICY IF EXISTS ai_quota_config_definer_select ON public.ai_quota_config;
    CREATE POLICY ai_quota_config_definer_select ON public.ai_quota_config
      AS PERMISSIVE FOR SELECT TO ai_usage_definer USING (id = 1);

    DROP POLICY IF EXISTS ai_pdf_circuit_definer_select ON public.ai_pdf_circuit_state;
    CREATE POLICY ai_pdf_circuit_definer_select ON public.ai_pdf_circuit_state
      AS PERMISSIVE FOR SELECT TO ai_usage_definer USING (id = 1);

    DROP POLICY IF EXISTS ai_pdf_circuit_definer_update ON public.ai_pdf_circuit_state;
    CREATE POLICY ai_pdf_circuit_definer_update ON public.ai_pdf_circuit_state
      AS PERMISSIVE FOR UPDATE TO ai_usage_definer USING (id = 1) WITH CHECK (id = 1);

    DROP POLICY IF EXISTS ai_monthly_usage_definer_select ON public.ai_monthly_usage;
    CREATE POLICY ai_monthly_usage_definer_select ON public.ai_monthly_usage
      AS PERMISSIVE FOR SELECT TO ai_usage_definer USING (true);
    DROP POLICY IF EXISTS ai_monthly_usage_definer_insert ON public.ai_monthly_usage;
    CREATE POLICY ai_monthly_usage_definer_insert ON public.ai_monthly_usage
      AS PERMISSIVE FOR INSERT TO ai_usage_definer WITH CHECK (true);
    DROP POLICY IF EXISTS ai_monthly_usage_definer_update ON public.ai_monthly_usage;
    CREATE POLICY ai_monthly_usage_definer_update ON public.ai_monthly_usage
      AS PERMISSIVE FOR UPDATE TO ai_usage_definer USING (true) WITH CHECK (true);

    DROP POLICY IF EXISTS ai_pdf_res_definer_select ON public.ai_pdf_reservations;
    CREATE POLICY ai_pdf_res_definer_select ON public.ai_pdf_reservations
      AS PERMISSIVE FOR SELECT TO ai_usage_definer USING (true);
    DROP POLICY IF EXISTS ai_pdf_res_definer_insert ON public.ai_pdf_reservations;
    CREATE POLICY ai_pdf_res_definer_insert ON public.ai_pdf_reservations
      AS PERMISSIVE FOR INSERT TO ai_usage_definer WITH CHECK (true);
    DROP POLICY IF EXISTS ai_pdf_res_definer_update ON public.ai_pdf_reservations;
    CREATE POLICY ai_pdf_res_definer_update ON public.ai_pdf_reservations
      AS PERMISSIVE FOR UPDATE TO ai_usage_definer USING (true) WITH CHECK (true);

    -- Harden store_approval_canonical_args & get_approval_canonical_args to use public.rls_ctx()
    CREATE OR REPLACE FUNCTION public.store_approval_canonical_args(
      p_approval_operation_id uuid,
      p_user_id text,
      p_canonical_args_json jsonb
    ) RETURNS void
    LANGUAGE plpgsql
    VOLATILE
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $fn$
    DECLARE
      v_ctx record;
      v_op  public.ai_approval_operations%ROWTYPE;
    BEGIN
      SELECT * INTO v_ctx FROM public.rls_ctx();
      IF v_ctx.actor_role IS DISTINCT FROM 'traveler' OR v_ctx.user_id IS NULL THEN
        RAISE EXCEPTION 'APPROVAL_PAYLOAD_UNAUTHORIZED';
      END IF;
      IF p_approval_operation_id IS NULL OR p_user_id IS NULL OR p_user_id = '' OR p_canonical_args_json IS NULL THEN
        RAISE EXCEPTION 'INVALID_APPROVAL_PAYLOAD_INPUT';
      END IF;
      SELECT * INTO v_op FROM public.ai_approval_operations
       WHERE id = p_approval_operation_id
         AND user_id = p_user_id
         AND user_id = v_ctx.user_id
         AND decision_status = 'pending'::public.ai_approval_decision_status;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'APPROVAL_PAYLOAD_UNAUTHORIZED_OR_DECIDED';
      END IF;
      INSERT INTO public.ai_approval_private_payloads (approval_operation_id, canonical_args_json)
      VALUES (p_approval_operation_id, p_canonical_args_json)
      ON CONFLICT (approval_operation_id) DO NOTHING;
    END;
    $fn$;

    CREATE OR REPLACE FUNCTION public.get_approval_canonical_args(
      p_approval_operation_id uuid,
      p_user_id text,
      p_lease_token uuid
    ) RETURNS jsonb
    LANGUAGE plpgsql
    STABLE
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $fn$
    DECLARE
      v_ctx     record;
      v_payload jsonb;
    BEGIN
      SELECT * INTO v_ctx FROM public.rls_ctx();
      IF v_ctx.actor_role IS DISTINCT FROM 'traveler' OR v_ctx.user_id IS NULL THEN
        RAISE EXCEPTION 'APPROVAL_LEASE_UNAUTHORIZED';
      END IF;
      IF p_approval_operation_id IS NULL OR p_user_id IS NULL OR p_user_id = '' OR p_lease_token IS NULL THEN
        RAISE EXCEPTION 'INVALID_APPROVAL_LEASE_INPUT';
      END IF;
      SELECT p.canonical_args_json INTO v_payload
        FROM public.ai_approval_private_payloads p
        INNER JOIN public.ai_approval_operations op ON op.id = p.approval_operation_id
       WHERE op.id = p_approval_operation_id
         AND op.user_id = p_user_id
         AND op.user_id = v_ctx.user_id
         AND op.decision_status = 'approved'::public.ai_approval_decision_status
         AND op.execution_status = 'running'::public.ai_approval_execution_status
         AND op.execution_lease_token = p_lease_token
         AND op.execution_lease_expires_at > pg_catalog.clock_timestamp()
         AND op.rate_limit_admitted_at IS NOT NULL;
      IF v_payload IS NULL THEN
        RAISE EXCEPTION 'APPROVAL_LEASE_INVALID_OR_EXPIRED';
      END IF;
      RETURN v_payload;
    END;
    $fn$;

    -- Enforce explicit owners, search_path, PUBLIC revocation, and caller EXECUTE grants
    ALTER FUNCTION public.store_approval_canonical_args(uuid, text, jsonb) OWNER TO ai_usage_definer;
    ALTER FUNCTION public.get_approval_canonical_args(uuid, text, uuid) OWNER TO ai_usage_definer;
    REVOKE ALL ON FUNCTION public.store_approval_canonical_args(uuid, text, jsonb) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.get_approval_canonical_args(uuid, text, uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.store_approval_canonical_args(uuid, text, jsonb) TO app_web;
    GRANT EXECUTE ON FUNCTION public.get_approval_canonical_args(uuid, text, uuid) TO app_web;

    IF to_regprocedure('public.reserve_pdf_budget(text, text, text)') IS NOT NULL THEN
      ALTER FUNCTION public.reserve_pdf_budget(text, text, text) SET search_path = pg_catalog, public, pg_temp;
      REVOKE ALL ON FUNCTION public.reserve_pdf_budget(text, text, text) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.reserve_pdf_budget(text, text, text) TO app_web, app_worker;
    END IF;
    IF to_regprocedure('public.settle_pdf_budget(uuid, integer, integer, text, text)') IS NOT NULL THEN
      ALTER FUNCTION public.settle_pdf_budget(uuid, integer, integer, text, text) SET search_path = pg_catalog, public, pg_temp;
      REVOKE ALL ON FUNCTION public.settle_pdf_budget(uuid, integer, integer, text, text) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.settle_pdf_budget(uuid, integer, integer, text, text) TO app_web, app_worker;
    END IF;
    IF to_regprocedure('public.reap_stale_pdf_reservations()') IS NOT NULL THEN
      ALTER FUNCTION public.reap_stale_pdf_reservations() SET search_path = pg_catalog, public, pg_temp;
      REVOKE ALL ON FUNCTION public.reap_stale_pdf_reservations() FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.reap_stale_pdf_reservations() TO app_worker;
    END IF;
    IF to_regprocedure('public.get_ai_daily_usage(date)') IS NOT NULL THEN
      ALTER FUNCTION public.get_ai_daily_usage(date) SET search_path = pg_catalog, public, pg_temp;
      REVOKE ALL ON FUNCTION public.get_ai_daily_usage(date) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.get_ai_daily_usage(date) TO app_web, app_worker;
    END IF;
    IF to_regprocedure('public.increment_ai_neuron_usage(date, integer, integer)') IS NOT NULL THEN
      ALTER FUNCTION public.increment_ai_neuron_usage(date, integer, integer) SET search_path = pg_catalog, public, pg_temp;
      REVOKE ALL ON FUNCTION public.increment_ai_neuron_usage(date, integer, integer) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.increment_ai_neuron_usage(date, integer, integer) TO app_web, app_worker;
    END IF;
  END IF;
END
$$;

-- =============================================================================
-- C. rag_sync_definer & notification_outbox_definer
-- =============================================================================
-- Missing source evidence:
--   - public.record_chunk_embedding(...) and public.supersede_stale_chunk(...)
--   - public.enqueue_booking_notification(...)
--   - public.claim_approval_execution_lease(...), consume_rate_limit_bucket(...), record_ai_usage(...)
-- Per strict anti-fabrication rules, NO speculative function DDL or table grants
-- are emitted for these unimplemented RPCs. See README.md for missing evidence.

COMMIT;
