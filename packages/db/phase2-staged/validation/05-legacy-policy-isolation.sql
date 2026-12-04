-- =============================================================================
-- 05-legacy-policy-isolation.sql
-- Legacy Policy Isolation (Stage 1) -> Drain (Stage 3) -> Contract (Stage 4)
-- =============================================================================
-- Purpose:
--   P0 #6: Isolate all 46 legacy PUBLIC policies from migrations 0002 (25) and
--   0004 (21) to TO app_runtime BEFORE new runtime traffic (app_web, app_staff,
--   app_worker, app_auth) hits the database, so PERMISSIVE OR-composition cannot
--   leak raw-GUC access to the new roles.
--
--   Excludes the 3 policies from 0005 already targeted TO app_migrator:
--     - public.supplier_kyb_docs:        "supplier_kyb_docs_migrator_read"
--     - public.inventory_holds:          "inventory_holds_migrator_read"
--     - public.inventory_hold_schedules: "inventory_hold_schedules_migrator_read"
--
--   Then provides Stage 3 (drain app_runtime) and Stage 4 (drop all 49 legacy
--   policies + zero-legacy pg_policies assertion).
-- =============================================================================

-- =============================================================================
-- STAGE 1 (EXPAND): Isolate all 46 legacy PUBLIC policies -> TO app_runtime
-- =============================================================================
BEGIN;

-- Pre-isolation gate: verify app_web, app_staff, app_worker, app_auth, and
-- app_boss are NOT members of app_runtime (revoked in 01-bootstrap-and-runtime-config.sql)
DO $$
DECLARE
  v_inherited_cnt integer;
BEGIN
  SELECT count(*) INTO v_inherited_cnt
  FROM pg_catalog.pg_auth_members AS am
  JOIN pg_catalog.pg_roles AS r ON r.oid = am.roleid
  JOIN pg_catalog.pg_roles AS m ON m.oid = am.member
  WHERE r.rolname = 'app_runtime'
    AND m.rolname IN ('app_web', 'app_staff', 'app_worker', 'app_auth', 'app_boss');

  IF v_inherited_cnt <> 0 THEN
    RAISE EXCEPTION 'Pre-isolation gate failed: % new/boss roles are still members of app_runtime', v_inherited_cnt;
  END IF;
END
$$;

-- Migration 0002 (25 policies)
ALTER POLICY "bookings_staff_worker_all"                   ON public.bookings                 TO app_runtime;
ALTER POLICY "bookings_traveler_own"                       ON public.bookings                 TO app_runtime;
ALTER POLICY "bookings_supplier_own"                       ON public.bookings                 TO app_runtime;

ALTER POLICY "availability_staff_worker_all"               ON public.availability_schedules   TO app_runtime;
ALTER POLICY "availability_public_read"                    ON public.availability_schedules   TO app_runtime;
ALTER POLICY "availability_supplier_own"                   ON public.availability_schedules   TO app_runtime;

ALTER POLICY "inventory_holds_staff_worker_all"            ON public.inventory_holds          TO app_runtime;
ALTER POLICY "inventory_holds_traveler_read"               ON public.inventory_holds          TO app_runtime;
ALTER POLICY "inventory_holds_supplier_own"                ON public.inventory_holds          TO app_runtime;

ALTER POLICY "inventory_hold_schedules_staff_worker_all"   ON public.inventory_hold_schedules TO app_runtime;
ALTER POLICY "inventory_hold_schedules_supplier_own"       ON public.inventory_hold_schedules TO app_runtime;

ALTER POLICY "ledger_entries_staff_worker_all"             ON public.ledger_entries           TO app_runtime;
ALTER POLICY "ledger_entries_supplier_read"                ON public.ledger_entries           TO app_runtime;

ALTER POLICY "payments_staff_worker_all"                   ON public.payments                 TO app_runtime;
ALTER POLICY "payments_traveler_own"                       ON public.payments                 TO app_runtime;
ALTER POLICY "payments_supplier_read"                      ON public.payments                 TO app_runtime;

ALTER POLICY "refunds_staff_worker_all"                    ON public.refunds                  TO app_runtime;
ALTER POLICY "refunds_traveler_own"                        ON public.refunds                  TO app_runtime;

ALTER POLICY "disputes_staff_worker_all"                   ON public.disputes                 TO app_runtime;
ALTER POLICY "disputes_traveler_own"                       ON public.disputes                 TO app_runtime;
ALTER POLICY "disputes_supplier_read"                      ON public.disputes                 TO app_runtime;

ALTER POLICY "itinerary_orders_staff_worker_all"           ON public.itinerary_orders         TO app_runtime;
ALTER POLICY "itinerary_orders_traveler_own"               ON public.itinerary_orders         TO app_runtime;

ALTER POLICY "supplier_kyb_docs_staff_worker_all"          ON public.supplier_kyb_docs        TO app_runtime;
ALTER POLICY "supplier_kyb_docs_supplier_own"              ON public.supplier_kyb_docs        TO app_runtime;

-- Migration 0004 (21 policies)
ALTER POLICY "notifications_outbox_staff_worker_all"       ON public.notifications_outbox     TO app_runtime;
ALTER POLICY "notifications_outbox_traveler_select"        ON public.notifications_outbox     TO app_runtime;
ALTER POLICY "notifications_outbox_app_insert"             ON public.notifications_outbox     TO app_runtime;

ALTER POLICY "reviews_public_select"                       ON public.reviews                  TO app_runtime;
ALTER POLICY "reviews_staff_worker_all"                    ON public.reviews                  TO app_runtime;
ALTER POLICY "reviews_traveler_insert"                     ON public.reviews                  TO app_runtime;

ALTER POLICY "ai_threads_staff_worker_all"                 ON public.ai_threads               TO app_runtime;
ALTER POLICY "ai_threads_traveler_own"                     ON public.ai_threads               TO app_runtime;

ALTER POLICY "ai_messages_staff_worker_all"                ON public.ai_messages              TO app_runtime;
ALTER POLICY "ai_messages_traveler_own"                    ON public.ai_messages              TO app_runtime;

ALTER POLICY "ai_tool_audit_logs_staff_worker_all"         ON public.ai_tool_audit_logs       TO app_runtime;
ALTER POLICY "ai_tool_audit_logs_traveler_own"             ON public.ai_tool_audit_logs       TO app_runtime;
ALTER POLICY "ai_tool_audit_logs_anonymous_insert"         ON public.ai_tool_audit_logs       TO app_runtime;

ALTER POLICY "ai_escalations_staff_worker_all"             ON public.ai_escalations           TO app_runtime;
ALTER POLICY "ai_escalations_traveler_own"                 ON public.ai_escalations           TO app_runtime;
ALTER POLICY "ai_escalations_anonymous_insert"             ON public.ai_escalations           TO app_runtime;

ALTER POLICY "affiliates_staff_worker_all"                 ON public.affiliates               TO app_runtime;
ALTER POLICY "affiliates_owner_select"                     ON public.affiliates               TO app_runtime;

ALTER POLICY "affiliate_commissions_staff_worker_all"      ON public.affiliate_commissions   TO app_runtime;
ALTER POLICY "affiliate_commissions_owner_select"          ON public.affiliate_commissions   TO app_runtime;

ALTER POLICY "rate_limit_buckets_app_actors_all"           ON public.rate_limit_buckets       TO app_runtime;

-- Verify zero PUBLIC policies remain in public schema
DO $$
DECLARE
  v_public_cnt integer;
BEGIN
  SELECT count(*) INTO v_public_cnt
  FROM pg_catalog.pg_policies
  WHERE schemaname = 'public'
    AND 'public' = ANY(roles);

  IF v_public_cnt <> 0 THEN
    RAISE EXCEPTION 'Stage 1 isolation failed: % PUBLIC policies still exist in schema public', v_public_cnt;
  END IF;
END
$$;

COMMIT;

-- =============================================================================
-- STAGE 3 (DRAIN): Lock app_runtime login & verify zero active sessions
-- (In real cutover, Stage 2 new services deploy between Stage 1 and Stage 3.)
-- =============================================================================
BEGIN;
ALTER ROLE app_runtime NOLOGIN;
COMMIT;

-- Drain verification (must be 0 before executing Stage 4)
SELECT count(*) AS active_app_runtime_sessions
FROM pg_catalog.pg_stat_activity
WHERE datname = current_database()
  AND usename = 'app_runtime';

-- =============================================================================
-- STAGE 4 (CONTRACT): Drop all 49 legacy policies (46 raw-GUC + 3 0005 migrator)
-- =============================================================================
BEGIN;

-- Migration 0002 (25 policies)
DROP POLICY IF EXISTS "bookings_staff_worker_all"                 ON public.bookings;
DROP POLICY IF EXISTS "bookings_traveler_own"                     ON public.bookings;
DROP POLICY IF EXISTS "bookings_supplier_own"                     ON public.bookings;
DROP POLICY IF EXISTS "availability_staff_worker_all"             ON public.availability_schedules;
DROP POLICY IF EXISTS "availability_public_read"                  ON public.availability_schedules;
DROP POLICY IF EXISTS "availability_supplier_own"                 ON public.availability_schedules;
DROP POLICY IF EXISTS "inventory_holds_staff_worker_all"          ON public.inventory_holds;
DROP POLICY IF EXISTS "inventory_holds_traveler_read"             ON public.inventory_holds;
DROP POLICY IF EXISTS "inventory_holds_supplier_own"              ON public.inventory_holds;
DROP POLICY IF EXISTS "inventory_hold_schedules_staff_worker_all" ON public.inventory_hold_schedules;
DROP POLICY IF EXISTS "inventory_hold_schedules_supplier_own"     ON public.inventory_hold_schedules;
DROP POLICY IF EXISTS "ledger_entries_staff_worker_all"           ON public.ledger_entries;
DROP POLICY IF EXISTS "ledger_entries_supplier_read"              ON public.ledger_entries;
DROP POLICY IF EXISTS "payments_staff_worker_all"                 ON public.payments;
DROP POLICY IF EXISTS "payments_traveler_own"                     ON public.payments;
DROP POLICY IF EXISTS "payments_supplier_read"                    ON public.payments;
DROP POLICY IF EXISTS "refunds_staff_worker_all"                  ON public.refunds;
DROP POLICY IF EXISTS "refunds_traveler_own"                      ON public.refunds;
DROP POLICY IF EXISTS "disputes_staff_worker_all"                 ON public.disputes;
DROP POLICY IF EXISTS "disputes_traveler_own"                     ON public.disputes;
DROP POLICY IF EXISTS "disputes_supplier_read"                    ON public.disputes;
DROP POLICY IF EXISTS "itinerary_orders_staff_worker_all"         ON public.itinerary_orders;
DROP POLICY IF EXISTS "itinerary_orders_traveler_own"             ON public.itinerary_orders;
DROP POLICY IF EXISTS "supplier_kyb_docs_staff_worker_all"        ON public.supplier_kyb_docs;
DROP POLICY IF EXISTS "supplier_kyb_docs_supplier_own"            ON public.supplier_kyb_docs;

-- Migration 0004 (21 policies)
DROP POLICY IF EXISTS "notifications_outbox_staff_worker_all"     ON public.notifications_outbox;
DROP POLICY IF EXISTS "notifications_outbox_traveler_select"      ON public.notifications_outbox;
DROP POLICY IF EXISTS "notifications_outbox_app_insert"           ON public.notifications_outbox;
DROP POLICY IF EXISTS "reviews_public_select"                     ON public.reviews;
DROP POLICY IF EXISTS "reviews_staff_worker_all"                  ON public.reviews;
DROP POLICY IF EXISTS "reviews_traveler_insert"                   ON public.reviews;
DROP POLICY IF EXISTS "ai_threads_staff_worker_all"               ON public.ai_threads;
DROP POLICY IF EXISTS "ai_threads_traveler_own"                   ON public.ai_threads;
DROP POLICY IF EXISTS "ai_messages_staff_worker_all"              ON public.ai_messages;
DROP POLICY IF EXISTS "ai_messages_traveler_own"                  ON public.ai_messages;
DROP POLICY IF EXISTS "ai_tool_audit_logs_staff_worker_all"       ON public.ai_tool_audit_logs;
DROP POLICY IF EXISTS "ai_tool_audit_logs_traveler_own"           ON public.ai_tool_audit_logs;
DROP POLICY IF EXISTS "ai_tool_audit_logs_anonymous_insert"       ON public.ai_tool_audit_logs;
DROP POLICY IF EXISTS "ai_escalations_staff_worker_all"           ON public.ai_escalations;
DROP POLICY IF EXISTS "ai_escalations_traveler_own"               ON public.ai_escalations;
DROP POLICY IF EXISTS "ai_escalations_anonymous_insert"           ON public.ai_escalations;
DROP POLICY IF EXISTS "affiliates_staff_worker_all"               ON public.affiliates;
DROP POLICY IF EXISTS "affiliates_owner_select"                   ON public.affiliates;
DROP POLICY IF EXISTS "affiliate_commissions_staff_worker_all"    ON public.affiliate_commissions;
DROP POLICY IF EXISTS "affiliate_commissions_owner_select"        ON public.affiliate_commissions;
DROP POLICY IF EXISTS "rate_limit_buckets_app_actors_all"         ON public.rate_limit_buckets;

-- Migration 0005 (3 app_migrator policies)
DROP POLICY IF EXISTS "supplier_kyb_docs_migrator_read"           ON public.supplier_kyb_docs;
DROP POLICY IF EXISTS "inventory_holds_migrator_read"             ON public.inventory_holds;
DROP POLICY IF EXISTS "inventory_hold_schedules_migrator_read"    ON public.inventory_hold_schedules;

-- Zero-Legacy Assertion Gate
DO $$
DECLARE
  v_legacy_cnt integer;
BEGIN
  SELECT count(*) INTO v_legacy_cnt
  FROM pg_catalog.pg_policies
  WHERE schemaname = 'public'
    AND (
      'public' = ANY(roles)
      OR 'app_runtime' = ANY(roles)
      OR coalesce(qual, '') ~ 'app\.(actor_role|current_user_id|current_supplier_id)'
      OR coalesce(with_check, '') ~ 'app\.(actor_role|current_user_id|current_supplier_id)'
    );

  IF v_legacy_cnt <> 0 THEN
    RAISE EXCEPTION 'Stage 4 zero-legacy assertion failed: % legacy policies remain', v_legacy_cnt;
  END IF;
END
$$;

COMMIT;
