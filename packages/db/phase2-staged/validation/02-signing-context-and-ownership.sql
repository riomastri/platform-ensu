-- =============================================================================
-- 02-signing-context-and-ownership.sql
-- Stage 1 (Part B): Signed Context Verifier & Definer Ownership Transfer (P0 #2)
-- =============================================================================
-- Execution Context:
--   Run as superuser (or akaw with SET ROLE app_migrator) on DISPOSABLE PG 18.7.
--   Implements P0 Correction #2:
--     Includes rls_ctx_verifier in the temporary CREATE ON SCHEMA public and
--     SET ROLE ownership-transfer procedure for public.rls_ctx(), then revokes
--     temporary privileges and memberships immediately after transfer.
-- =============================================================================

BEGIN;

-- 1. Temporary Ownership-Transfer Grants (P0 Correction #2)
--    Includes rls_ctx_verifier + all 4 domain definers.
GRANT CREATE ON SCHEMA public TO
  rls_ctx_verifier,
  booking_preflight_definer,
  ai_usage_definer,
  rag_sync_definer,
  notification_outbox_definer;

GRANT
  rls_ctx_verifier,
  booking_preflight_definer,
  ai_usage_definer,
  rag_sync_definer,
  notification_outbox_definer
TO app_migrator WITH INHERIT FALSE, SET TRUE;

-- 2. Create rls_internal.verified_claims() directly as rls_ctx_verifier
CREATE OR REPLACE FUNCTION rls_internal.verified_claims()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, rls_internal, pg_temp
AS $$
DECLARE
  v_token         text;
  v_parts         text[];
  v_kid           text;
  v_sig_hex       text;
  v_b64           text;
  v_b64_std       text;
  v_pad_len       integer;
  v_key           rls_internal.signing_keys%ROWTYPE;
  v_expected_mac  bytea;
  v_actual_mac    bytea;
  v_diff          integer := 0;
  v_i             integer;
  v_raw_json      text;
  v_json          json;
  v_claims        jsonb;
  v_json_keys     integer;
  v_jsonb_keys    integer;
  v_now_epoch     double precision;
  v_iat           bigint;
  v_exp           bigint;
  v_actor_role    text;
  v_user_id       text;
  v_supplier_id   text;
  v_visitor_hash  text;
  v_supplier_uuid uuid;
BEGIN
  v_token := NULLIF(pg_catalog.current_setting('app.ctx_token', true), '');
  IF v_token IS NULL OR pg_catalog.octet_length(v_token) > 2048 THEN
    RETURN NULL;
  END IF;

  v_parts := pg_catalog.string_to_array(v_token, ':');
  IF pg_catalog.array_length(v_parts, 1) <> 4 OR v_parts[1] <> 'v1' THEN
    RETURN NULL;
  END IF;

  v_kid     := v_parts[2];
  v_sig_hex := v_parts[3];
  v_b64     := v_parts[4];

  IF v_kid !~ '^[a-z0-9_-]{1,64}$'
     OR v_sig_hex !~ '^[0-9a-f]{64}$'
     OR pg_catalog.length(v_b64) = 0
     OR pg_catalog.length(v_b64) > 1536 THEN
    RETURN NULL;
  END IF;

  -- Lookup key bound to runtime_config, current_database(), and bare session_user
  SELECT k.*
    INTO v_key
    FROM rls_internal.signing_keys AS k
    INNER JOIN rls_internal.runtime_config AS cfg ON cfg.id = 1
   WHERE k.kid = v_kid
     AND k.status IN ('active', 'verify_only')
     AND (k.valid_until IS NULL OR k.valid_until >= pg_catalog.statement_timestamp())
     AND k.environment = cfg.environment
     AND cfg.database_name = pg_catalog.current_database()
     AND k.database_name = pg_catalog.current_database()
     AND k.allowed_session_user = session_user;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- Compute HMAC-SHA256 over UTF-8 bytes of 'v1:' || v_kid || ':' || v_b64
  v_expected_mac := rls_internal.hmac(
    pg_catalog.convert_to('v1:' || v_kid || ':' || v_b64, 'UTF8'),
    v_key.hmac_key,
    'sha256'
  );
  v_actual_mac := pg_catalog.decode(v_sig_hex, 'hex');

  IF pg_catalog.octet_length(v_expected_mac) <> 32
     OR pg_catalog.octet_length(v_actual_mac) <> 32 THEN
    RETURN NULL;
  END IF;

  FOR v_i IN 0..31 LOOP
    v_diff := v_diff # (
      pg_catalog.get_byte(v_expected_mac, v_i) # pg_catalog.get_byte(v_actual_mac, v_i)
    );
  END LOOP;
  IF v_diff <> 0 THEN
    RETURN NULL;
  END IF;

  -- Decode Base64url / Base64 payload to UTF-8 JSON
  v_b64_std := pg_catalog.translate(v_b64, '-_', '+/');
  v_pad_len := (4 - (pg_catalog.length(v_b64_std) % 4)) % 4;
  IF v_pad_len > 0 THEN
    v_b64_std := v_b64_std || pg_catalog.repeat('=', v_pad_len);
  END IF;

  v_raw_json := pg_catalog.convert_from(pg_catalog.decode(v_b64_std, 'base64'), 'UTF8');
  v_json     := v_raw_json::json;
  v_claims   := v_raw_json::jsonb;

  IF pg_catalog.jsonb_typeof(v_claims) <> 'object' THEN
    RETURN NULL;
  END IF;

  -- Reject duplicate JSON keys and missing/extra keys (exact 9 keys required)
  SELECT count(*) INTO v_json_keys  FROM pg_catalog.json_object_keys(v_json);
  SELECT count(*) INTO v_jsonb_keys FROM pg_catalog.jsonb_object_keys(v_claims);

  IF v_json_keys <> 9 OR v_jsonb_keys <> 9 THEN
    RETURN NULL;
  END IF;

  IF NOT (v_claims ?& ARRAY[
    'v', 'kid', 'aud', 'actorRole', 'userId',
    'supplierId', 'visitorSessionHash', 'iat', 'exp'
  ]) THEN
    RETURN NULL;
  END IF;

  -- Validate envelope claims
  IF pg_catalog.jsonb_typeof(v_claims->'v') <> 'number'
     OR (v_claims->>'v')::integer <> 1
     OR (v_claims->>'kid') IS DISTINCT FROM v_key.kid
     OR (v_claims->>'aud') IS DISTINCT FROM v_key.audience THEN
    RETURN NULL;
  END IF;

  -- Validate integral iat / exp and 60s max TTL
  IF pg_catalog.jsonb_typeof(v_claims->'iat') <> 'number'
     OR pg_catalog.jsonb_typeof(v_claims->'exp') <> 'number'
     OR (v_claims->>'iat') !~ '^[0-9]+$'
     OR (v_claims->>'exp') !~ '^[0-9]+$' THEN
    RETURN NULL;
  END IF;

  v_iat := (v_claims->>'iat')::bigint;
  v_exp := (v_claims->>'exp')::bigint;
  v_now_epoch := EXTRACT(EPOCH FROM pg_catalog.statement_timestamp());

  IF v_exp <= v_iat
     OR (v_exp - v_iat) > 60
     OR v_iat::double precision > (v_now_epoch + 5.0)
     OR v_exp::double precision < v_now_epoch THEN
    RETURN NULL;
  END IF;

  -- Validate actorRole against key's allowed_actor_roles
  IF pg_catalog.jsonb_typeof(v_claims->'actorRole') <> 'string' THEN
    RETURN NULL;
  END IF;
  v_actor_role := v_claims->>'actorRole';
  IF NOT (v_actor_role = ANY(v_key.allowed_actor_roles)) THEN
    RETURN NULL;
  END IF;

  -- Extract nullable subject fields cleanly (must be string or JSON null)
  IF pg_catalog.jsonb_typeof(v_claims->'userId') NOT IN ('string', 'null')
     OR pg_catalog.jsonb_typeof(v_claims->'supplierId') NOT IN ('string', 'null')
     OR pg_catalog.jsonb_typeof(v_claims->'visitorSessionHash') NOT IN ('string', 'null') THEN
    RETURN NULL;
  END IF;

  v_user_id      := NULLIF(v_claims->>'userId', '');
  v_supplier_id  := NULLIF(v_claims->>'supplierId', '');
  v_visitor_hash := NULLIF(v_claims->>'visitorSessionHash', '');

  -- Enforce strict role-specific subject invariants
  IF v_actor_role = 'traveler' THEN
    IF v_user_id IS NULL OR v_supplier_id IS NOT NULL OR v_visitor_hash IS NOT NULL THEN
      RETURN NULL;
    END IF;
  ELSIF v_actor_role = 'supplier' THEN
    IF v_user_id IS NULL OR v_supplier_id IS NULL OR v_visitor_hash IS NOT NULL THEN
      RETURN NULL;
    END IF;
    v_supplier_uuid := v_supplier_id::uuid; -- validates UUID format
  ELSIF v_actor_role = 'anonymous' THEN
    IF v_visitor_hash IS NULL OR v_user_id IS NOT NULL OR v_supplier_id IS NOT NULL THEN
      RETURN NULL;
    END IF;
  ELSIF v_actor_role IN ('cs', 'travel_ops', 'admin') THEN
    IF session_user <> 'app_staff'
       OR v_user_id IS NULL
       OR v_supplier_id IS NOT NULL
       OR v_visitor_hash IS NOT NULL THEN
      RETURN NULL;
    END IF;
  ELSIF v_actor_role = 'worker' THEN
    IF session_user <> 'app_worker'
       OR v_user_id IS NOT NULL
       OR v_supplier_id IS NOT NULL
       OR v_visitor_hash IS NOT NULL THEN
      RETURN NULL;
    END IF;
  ELSE
    RETURN NULL;
  END IF;

  RETURN v_claims;
EXCEPTION
  WHEN OTHERS THEN
    RETURN NULL;
END;
$$;

ALTER FUNCTION rls_internal.verified_claims() OWNER TO rls_ctx_verifier;
REVOKE ALL ON FUNCTION rls_internal.verified_claims() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rls_internal.verified_claims() TO rls_ctx_verifier;

-- 3. Create public.rls_ctx() and transfer ownership to rls_ctx_verifier via SET ROLE
CREATE OR REPLACE FUNCTION public.rls_ctx()
RETURNS TABLE (
  actor_role           text,
  user_id              text,
  supplier_id          uuid,
  visitor_session_hash text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, rls_internal, pg_temp
AS $$
  SELECT
    c->>'actorRole' AS actor_role,
    NULLIF(c->>'userId', '') AS user_id,
    NULLIF(c->>'supplierId', '')::uuid AS supplier_id,
    NULLIF(c->>'visitorSessionHash', '') AS visitor_session_hash
  FROM (SELECT rls_internal.verified_claims() AS c) AS sub
  WHERE sub.c IS NOT NULL;
$$;

-- Demonstrate & execute explicit ownership transfer using app_migrator -> rls_ctx_verifier
-- (if public.rls_ctx() was created by app_migrator or superuser, transfer to rls_ctx_verifier)
ALTER FUNCTION public.rls_ctx() OWNER TO app_migrator;
SET LOCAL ROLE app_migrator;
ALTER FUNCTION public.rls_ctx() OWNER TO rls_ctx_verifier;
RESET ROLE;

REVOKE ALL ON FUNCTION public.rls_ctx() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rls_ctx() TO
  app_web,
  app_staff,
  app_worker,
  ai_usage_definer,
  booking_preflight_definer,
  rag_sync_definer,
  notification_outbox_definer;

-- 4. Transfer existing 0005 booking preflight functions to booking_preflight_definer
SET LOCAL ROLE app_migrator;
ALTER FUNCTION public.check_experience_insurer_confirmation(uuid)
  OWNER TO booking_preflight_definer;
ALTER FUNCTION public.get_active_inventory_holds_by_schedule(uuid, uuid[], timestamptz)
  OWNER TO booking_preflight_definer;
RESET ROLE;

-- 5. Transfer v10.1 ai_usage_definer functions if already present in public
DO $$
BEGIN
  IF to_regprocedure('public.store_approval_canonical_args(uuid, text, jsonb)') IS NOT NULL THEN
    ALTER FUNCTION public.store_approval_canonical_args(uuid, text, jsonb) OWNER TO ai_usage_definer;
  END IF;
  IF to_regprocedure('public.get_approval_canonical_args(uuid, text, uuid)') IS NOT NULL THEN
    ALTER FUNCTION public.get_approval_canonical_args(uuid, text, uuid) OWNER TO ai_usage_definer;
  END IF;
  IF to_regprocedure('public.reserve_pdf_budget(text, text, text)') IS NOT NULL THEN
    ALTER FUNCTION public.reserve_pdf_budget(text, text, text) OWNER TO ai_usage_definer;
  END IF;
  IF to_regprocedure('public.settle_pdf_budget(uuid, integer, integer, text, text)') IS NOT NULL THEN
    ALTER FUNCTION public.settle_pdf_budget(uuid, integer, integer, text, text) OWNER TO ai_usage_definer;
  END IF;
  IF to_regprocedure('public.reap_stale_pdf_reservations()') IS NOT NULL THEN
    ALTER FUNCTION public.reap_stale_pdf_reservations() OWNER TO ai_usage_definer;
  END IF;
  IF to_regprocedure('public.get_ai_daily_usage(date)') IS NOT NULL THEN
    ALTER FUNCTION public.get_ai_daily_usage(date) OWNER TO ai_usage_definer;
  END IF;
  IF to_regprocedure('public.increment_ai_neuron_usage(date, integer, integer)') IS NOT NULL THEN
    ALTER FUNCTION public.increment_ai_neuron_usage(date, integer, integer) OWNER TO ai_usage_definer;
  END IF;
END
$$;

-- 6. Immediately REVOKE temporary CREATE ON SCHEMA public & definer memberships (P0 #2)
REVOKE CREATE ON SCHEMA public FROM
  rls_ctx_verifier,
  booking_preflight_definer,
  ai_usage_definer,
  rag_sync_definer,
  notification_outbox_definer;

REVOKE
  rls_ctx_verifier,
  booking_preflight_definer,
  ai_usage_definer,
  rag_sync_definer,
  notification_outbox_definer
FROM app_migrator;

COMMIT;
