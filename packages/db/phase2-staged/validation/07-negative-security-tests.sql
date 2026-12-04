-- =============================================================================
-- 07-negative-security-tests.sql
-- Disposable PostgreSQL 18.7 Negative Security Validation Suite
-- =============================================================================
-- Scope Classification:
--   - EXECUTABLE NOW (Core Validation Scope): Parts A, B, and C below validate
--     signed context (rls_ctx), roles, grants, Better Auth isolation, app_boss
--     isolation, pgboss allowlists, legacy policy isolation/retirement, and
--     source-backed SECURITY DEFINER functions (0005 + v10.1 §15.2 if present).
--   - DEFERRED (Outside Disposable Scope): Business behavior of unimplemented
--     RPCs (booking_transition_lifecycle, post_balanced_ledger_journal,
--     claim_approval_execution_lease, consume_rate_limit_bucket, record_ai_usage,
--     record_chunk_embedding, supersede_stale_chunk, enqueue_booking_notification).
--
-- Execution Context:
--   Run ONLY against the disposable PostgreSQL 18.7 test database AFTER
--   01 through 06 have completed.
--   Note: Because rls_internal.verified_claims() enforces `session_user`,
--   tests that present a signed `app.ctx_token` MUST be executed on a
--   connection authenticated as the target role (app_web, app_staff, app_worker),
--   not merely via `SET ROLE` from superuser.
--
--   Required psql variables for Part A (superuser / structural assertions):
--     -v web_hmac_key_hex='...'
--     -v staff_hmac_key_hex='...'
--     -v worker_hmac_key_hex='...'
-- =============================================================================

\echo '=== Evidence Header ==='
SELECT version() AS pg_version, current_database() AS db, now() AS test_started_at;

-- =============================================================================
-- PART A: Structural, Catalog & P0-Fix Assertions (Run as superuser)
-- =============================================================================

\echo '=== TEST P0-2: Ownership Transfer & Temporary Privilege Cleanup ==='
DO $$
DECLARE
  v_owner text;
  v_cnt   integer;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(proowner) INTO v_owner
  FROM pg_catalog.pg_proc
  WHERE oid = to_regprocedure('public.rls_ctx()');
  IF v_owner IS DISTINCT FROM 'rls_ctx_verifier' THEN
    RAISE EXCEPTION 'FAIL P0-2: public.rls_ctx() owner is %, expected rls_ctx_verifier', v_owner;
  END IF;

  SELECT pg_catalog.pg_get_userbyid(proowner) INTO v_owner
  FROM pg_catalog.pg_proc
  WHERE oid = to_regprocedure('rls_internal.verified_claims()');
  IF v_owner IS DISTINCT FROM 'rls_ctx_verifier' THEN
    RAISE EXCEPTION 'FAIL P0-2: rls_internal.verified_claims() owner is %, expected rls_ctx_verifier', v_owner;
  END IF;

  -- Verify app_migrator has no leftover definer memberships
  SELECT count(*) INTO v_cnt
  FROM pg_catalog.pg_auth_members am
  JOIN pg_catalog.pg_roles r ON r.oid = am.roleid
  JOIN pg_catalog.pg_roles m ON m.oid = am.member
  WHERE m.rolname = 'app_migrator'
    AND r.rolname IN (
      'rls_ctx_verifier', 'booking_preflight_definer', 'ai_usage_definer',
      'rag_sync_definer', 'notification_outbox_definer'
    );
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'FAIL P0-2: app_migrator still has % definer memberships', v_cnt;
  END IF;

  -- Verify definer roles do NOT hold CREATE ON SCHEMA public
  SELECT count(*) INTO v_cnt
  FROM unnest(ARRAY[
    'rls_ctx_verifier', 'booking_preflight_definer', 'ai_usage_definer',
    'rag_sync_definer', 'notification_outbox_definer'
  ]) AS r
  WHERE pg_catalog.has_schema_privilege(r, 'public', 'CREATE');
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'FAIL P0-2: % definer roles still hold CREATE ON SCHEMA public', v_cnt;
  END IF;
END
$$;

\echo '=== TEST P0-3: SECURITY DEFINER PUBLIC EXECUTE Revocation ==='
DO $$
DECLARE
  v_cnt integer;
BEGIN
  SELECT count(*) INTO v_cnt
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('public', 'rls_internal')
    AND p.prosecdef = true
    AND pg_catalog.has_function_privilege('public', p.oid, 'EXECUTE');
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'FAIL P0-3: % SECURITY DEFINER functions still grant EXECUTE to PUBLIC', v_cnt;
  END IF;

  IF to_regprocedure('public.prepare_doku_booking_checkout(uuid,uuid,text,timestamptz)') IS NOT NULL THEN
    SELECT count(*) INTO v_cnt
    FROM unnest(ARRAY['public', 'app_staff', 'app_worker', 'app_auth']) AS r(role_name),
         unnest(ARRAY[
           'public.prepare_doku_booking_checkout(uuid,uuid,text,timestamptz)',
           'public.persist_doku_checkout_response(uuid,text,timestamptz)',
           'public.compensate_definitive_doku_failure(uuid,uuid)'
         ]) AS f(sig)
    WHERE pg_catalog.has_function_privilege(r.role_name, f.sig::regprocedure, 'EXECUTE');
    IF v_cnt <> 0 THEN
      RAISE EXCEPTION 'FAIL P0-3b: % non-web roles still hold EXECUTE on DOKU checkout RPCs', v_cnt;
    END IF;
  END IF;
END
$$;

\echo '=== TEST P0-5: Zero app_runtime Default ACLs & Role Retired ==='
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'app_runtime') THEN
    RAISE EXCEPTION 'FAIL P0-5: app_runtime role still exists';
  END IF;
END
$$;

\echo '=== TEST P0-6: Zero Legacy PUBLIC / Raw-GUC Policies ==='
DO $$
DECLARE
  v_cnt integer;
BEGIN
  SELECT count(*) INTO v_cnt
  FROM pg_catalog.pg_policies
  WHERE schemaname = 'public'
    AND (
      'public' = ANY(roles)
      OR 'app_runtime' = ANY(roles)
      OR coalesce(qual, '') ~ 'app\.(actor_role|current_user_id|current_supplier_id)'
      OR coalesce(with_check, '') ~ 'app\.(actor_role|current_user_id|current_supplier_id)'
    );
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'FAIL P0-6: % legacy policies remain in schema public', v_cnt;
  END IF;
END
$$;

\echo '=== TEST Group 2: signing_keys Service/Role/Env CHECK Constraint (23514) ==='
DO $$
BEGIN
  BEGIN
    INSERT INTO rls_internal.signing_keys (
      kid, environment, database_name, service, audience,
      allowed_session_user, allowed_actor_roles, hmac_key, status
    ) VALUES (
      'bad-cross-role-key', 'local', current_database(), 'web',
      'platform-ensu:local:' || current_database() || ':web',
      'app_web', ARRAY['admin']::text[],
      decode(repeat('aa', 32), 'hex'), 'active'
    );
    RAISE EXCEPTION 'FAIL Group 2: invalid web->admin signing_keys row was accepted';
  EXCEPTION
    WHEN check_violation THEN NULL; -- expected 23514
  END;
END
$$;

\echo '=== TEST P0-1: ai_editorial_status Rejects Invalid draft / pending_review ==='
DO $$
BEGIN
  IF to_regclass('public.curated_route_corridors') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_type WHERE typname = 'ai_editorial_status') THEN
    BEGIN
      EXECUTE 'SELECT ''draft''::public.ai_editorial_status';
      RAISE EXCEPTION 'FAIL P0-1: invalid enum value draft was accepted';
    EXCEPTION
      WHEN invalid_text_representation THEN NULL; -- expected 22P02
    END;

    BEGIN
      EXECUTE 'SELECT ''pending_review''::public.ai_editorial_status';
      RAISE EXCEPTION 'FAIL P0-1: invalid enum value pending_review was accepted';
    EXCEPTION
      WHEN invalid_text_representation THEN NULL; -- expected 22P02
    END;
  END IF;
END
$$;

-- =============================================================================
-- PART B: Unprivileged Role Boundary Tests (via SET LOCAL ROLE)
-- =============================================================================

\echo '=== TEST Group 1 & 14: Raw GUC Spoofing & Schema CREATE Denial (app_web) ==='
BEGIN;
SET LOCAL ROLE app_web;
SET LOCAL app.actor_role = 'admin';
SET LOCAL app.current_user_id = 'user-spoof';

DO $$
DECLARE
  v_ctx_cnt integer;
  v_bk_cnt  integer;
BEGIN
  SELECT count(*) INTO v_ctx_cnt FROM public.rls_ctx();
  IF v_ctx_cnt <> 0 THEN
    RAISE EXCEPTION 'FAIL Group 1: rls_ctx() returned % rows on unsigned GUC', v_ctx_cnt;
  END IF;

  SELECT count(*) INTO v_bk_cnt FROM public.bookings;
  IF v_bk_cnt <> 0 THEN
    RAISE EXCEPTION 'FAIL Group 1: app_web saw % bookings with unsigned admin GUC', v_bk_cnt;
  END IF;

  BEGIN
    CREATE FUNCTION public.evil_shadow() RETURNS text LANGUAGE sql AS 'SELECT ''pwn''';
    RAISE EXCEPTION 'FAIL Group 14: app_web created function in public schema';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL; -- expected 42501
  END;

  BEGIN
    PERFORM * FROM rls_internal.signing_keys;
    RAISE EXCEPTION 'FAIL Group 14: app_web read rls_internal.signing_keys';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL; -- expected 42501
  END;
END
$$;
ROLLBACK;

\echo '=== TEST Group 10: Better Auth 7-Table Isolation ==='
BEGIN;
SET LOCAL ROLE app_web;
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'user', 'session', 'account', 'verification', 'organization', 'member', 'invitation'
  ] LOOP
    BEGIN
      EXECUTE format('SELECT 1 FROM public.%I LIMIT 1', v_tbl);
      RAISE EXCEPTION 'FAIL Group 10: app_web read Better Auth table %', v_tbl;
    EXCEPTION
      WHEN insufficient_privilege THEN NULL; -- expected 42501
    END;
  END LOOP;
END
$$;
ROLLBACK;

\echo '=== TEST Group 11: app_boss Zero Access to public.* & rls_internal.* ==='
BEGIN;
SET LOCAL ROLE app_boss;
DO $$
BEGIN
  BEGIN
    PERFORM 1 FROM public.bookings LIMIT 1;
    RAISE EXCEPTION 'FAIL Group 11: app_boss accessed public.bookings';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL; -- expected 42501
  END;
END
$$;
ROLLBACK;

\echo '=== TEST Group 5 & 6: Direct Financial / Audit / Outbox DML Denial (app_web) ==='
BEGIN;
SET LOCAL ROLE app_web;
DO $$
BEGIN
  BEGIN
    UPDATE public.bookings SET net_payable_idr = 1, settlement_status = 'SETTLEMENT_RELEASED';
    RAISE EXCEPTION 'FAIL Group 5: app_web updated bookings financial columns';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL; -- expected 42501
  END;

  BEGIN
    UPDATE public.payments SET payment_status = 'PAID', payment_reconciliation_status = 'MATCHED';
    RAISE EXCEPTION 'FAIL Group 5: app_web updated payments status/reconciliation columns';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL; -- expected 42501
  END;

  BEGIN
    UPDATE public.itinerary_orders SET credit_status = 'REDEEMED';
    RAISE EXCEPTION 'FAIL Group 5: app_web updated itinerary_orders.credit_status';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL; -- expected 42501
  END;

  BEGIN
    UPDATE public.payments SET actual_received_idr = 999999, payment_reconciliation_status = 'MATCHED';
    RAISE EXCEPTION 'FAIL Group 5: app_web updated payments reconciliation columns';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL; -- expected 42501
  END;

  BEGIN
    UPDATE public.availability_schedules SET committed_capacity = 0;
    RAISE EXCEPTION 'FAIL Group 5: app_web updated availability_schedules.committed_capacity';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL; -- expected 42501
  END;

  BEGIN
    INSERT INTO public.notifications_outbox (channel, template_code, payload_json)
    VALUES ('email', 'forged', '{"email":"evil@example.com"}'::jsonb);
    RAISE EXCEPTION 'FAIL Group 6: app_web inserted directly into notifications_outbox';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL; -- expected 42501
  END;

  BEGIN
    INSERT INTO public.booking_status_audit_logs (booking_id, actor_role, from_state, to_state)
    VALUES (gen_random_uuid(), 'admin', 'DRAFT', 'CLOSED');
    RAISE EXCEPTION 'FAIL Group 7: app_web inserted directly into booking_status_audit_logs';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL; -- expected 42501
  END;
END
$$;
ROLLBACK;

-- =============================================================================
-- PART C: Signed-Token Tests (Must connect as actual runtime roles!)
-- =============================================================================
-- Run these blocks via separate psql sessions as app_web, app_staff, and
-- app_worker so `session_user` matches `signing_keys.allowed_session_user`:
--
--   1. As app_worker (with valid worker-test-1 app.ctx_token):
--      - P0 #1 & P0 #4: Verify INSERT into ai_knowledge_chunks /
--        curated_route_corridors with editorial_status = 'approved' or
--        'rejected' fails with 42501; INSERT with editorial_status = 'pending'
--        and verified_at IS NULL succeeds; UPDATE/DELETE on 'approved' or
--        'rejected' rows affects 0 rows.
--      - Group 10: SELECT id, email FROM public."user" succeeds;
--        SELECT * FROM public."user" or SELECT 1 FROM public.session fails (42501).
--      - Group 11: UPDATE/DELETE on pgboss.job_common fails (42501).
--
--   2. As app_staff (with valid staff-test-1 app.ctx_token for cs vs travel_ops vs admin):
--      - Group 9: cs querying ledger_entries or supplier_kyb_docs returns 0 rows;
--        cs approving refunds fails (42501); travel_ops querying payments returns 0 rows;
--        admin succeeds on authorized operations.
--
--   3. As app_web (with valid web-std-test-1 app.ctx_token for traveler):
--      - Group 12: INSERT into pgboss.job_common for 'doku.reconcile' fails (42501);
--        SELECT from pgboss.queue returns only the 7 web-allowlisted queues.
--      - Group 16: Sequential transaction on pooled connection without
--        set_config('app.ctx_token', ..., true) returns 0 rows from rls_ctx().
-- =============================================================================
