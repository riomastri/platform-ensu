-- =============================================================================
-- STAGED (NOT JOURNALED) PRODUCTION MIGRATION: suppliers settlement isolation
-- =============================================================================
-- Status: staged for the Phase 2 RLS trust-boundary cutover. NOT registered in
-- packages/db/drizzle/meta/_journal.json on purpose: it depends on objects that
-- exist in NO journaled migration yet (public.rls_ctx(), rls_internal.*, the
-- app_web / app_staff / app_worker roles). Journaling it today would fail on the
-- legacy (app_runtime) database. Sequence it after the Phase 2 role/rls_ctx
-- migration and resolve the 0009/0010 number collision noted in the Phase 2 README.
--
-- Execution context: superuser (or a role able to SET ROLE app_migrator and to
-- GRANT membership), on a database where Phase 2 files 01-04 have been applied.
-- Prerequisite role (created by 01-bootstrap, needs CREATEROLE):
--   doku_settlement_definer  NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS
--
-- Effects:
--   1. public.suppliers: table-level privileges revoked; column-level grants only.
--      app_web / app_staff cannot read bank_account_settlement_id or
--      doku_sub_account_profile_id; app_worker has no access at all.
--   2. suppliers_public_select no longer includes app_worker.
--   3. public.get_doku_settlement_for_booking(uuid): SECURITY DEFINER, owned by
--      doku_settlement_definer, EXECUTE only for app_web, signed-context bound.
--   4. Narrow FORCE-RLS policies for doku_settlement_definer on bookings/suppliers.
-- =============================================================================

BEGIN;

-- 0. Prerequisite verification (fail closed; never create roles from a migration)
DO $$
DECLARE
  r record;
BEGIN
  IF to_regprocedure('public.rls_ctx()') IS NULL THEN
    RAISE EXCEPTION 'PREREQ: public.rls_ctx() is missing (Phase 2 not applied)';
  END IF;
  FOR r IN SELECT x AS role_name FROM unnest(ARRAY[
    'app_web','app_staff','app_worker','app_migrator','doku_settlement_definer'
  ]) AS x LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = r.role_name) THEN
      RAISE EXCEPTION 'PREREQ: role % is missing', r.role_name;
    END IF;
  END LOOP;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = 'doku_settlement_definer'
      AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit)
  ) THEN
    RAISE EXCEPTION 'PREREQ: doku_settlement_definer must be NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_auth_members m
    JOIN pg_catalog.pg_roles r2 ON r2.oid = m.member
    WHERE r2.rolname = 'doku_settlement_definer'
  ) THEN
    RAISE EXCEPTION 'PREREQ: doku_settlement_definer must not be a member of any role';
  END IF;
END
$$;

-- 1. Column-level privileges on public.suppliers ------------------------------
--    Revoke every table-level and column-level privilege first (including PUBLIC),
--    then re-grant the minimal column sets.
REVOKE ALL ON public.suppliers FROM PUBLIC, app_web, app_staff, app_worker, app_auth, app_boss;
REVOKE ALL (id, organization_id, display_name, kyb_status, is_active, is_urgent_approved,
            bank_account_settlement_id, doku_sub_account_profile_id, pks_signed_at, created_at)
  ON public.suppliers FROM PUBLIC, app_web, app_staff, app_worker, app_auth, app_boss;

GRANT SELECT (id, organization_id, display_name, kyb_status, is_active, is_urgent_approved)
  ON public.suppliers TO app_web;
-- created_at is required for ORDER BY in the admin catalog; it is not returned to browsers.
GRANT SELECT (id, display_name, kyb_status, is_active, is_urgent_approved, created_at)
  ON public.suppliers TO app_staff;
GRANT UPDATE (kyb_status, is_active, is_urgent_approved)
  ON public.suppliers TO app_staff;

DROP POLICY IF EXISTS suppliers_public_select ON public.suppliers;
CREATE POLICY suppliers_public_select ON public.suppliers
  AS PERMISSIVE FOR SELECT TO app_web, app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) IS NOT NULL);

-- suppliers_owner_update (app_web) is intentionally left untouched: app_web no longer
-- holds any UPDATE privilege on public.suppliers, so the policy is unreachable.

-- 2. Definer role privileges (FORCE RLS stays on; no BYPASSRLS) ----------------
GRANT USAGE ON SCHEMA public TO doku_settlement_definer;
GRANT USAGE ON TYPE public.booking_status TO doku_settlement_definer;
GRANT EXECUTE ON FUNCTION public.rls_ctx() TO doku_settlement_definer;

REVOKE ALL ON public.suppliers, public.bookings FROM doku_settlement_definer;
GRANT SELECT (id, user_id, supplier_id, booking_status)
  ON public.bookings TO doku_settlement_definer;
GRANT SELECT (id, bank_account_settlement_id, doku_sub_account_profile_id)
  ON public.suppliers TO doku_settlement_definer;

-- Definer may only see the verified traveler's own AWAITING_PAYMENT bookings.
DROP POLICY IF EXISTS bookings_doku_settlement_definer_select ON public.bookings;
CREATE POLICY bookings_doku_settlement_definer_select ON public.bookings
  AS PERMISSIVE FOR SELECT TO doku_settlement_definer
  USING (
    (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
    AND user_id = (SELECT user_id FROM public.rls_ctx())
    AND booking_status = 'AWAITING_PAYMENT'::public.booking_status
  );

-- Definer may only see suppliers that own a booking visible under the policy above.
DROP POLICY IF EXISTS suppliers_doku_settlement_definer_select ON public.suppliers;
CREATE POLICY suppliers_doku_settlement_definer_select ON public.suppliers
  AS PERMISSIVE FOR SELECT TO doku_settlement_definer
  USING (
    EXISTS (SELECT 1 FROM public.bookings AS b WHERE b.supplier_id = suppliers.id)
  );

-- 3. SECURITY DEFINER function (created via the 02-style ownership-transfer pattern)
GRANT CREATE ON SCHEMA public TO doku_settlement_definer;
GRANT doku_settlement_definer TO app_migrator WITH INHERIT FALSE, SET TRUE;

-- Re-runnable: replacing a definer-owned function requires dropping it first (as the privileged runner).
DROP FUNCTION IF EXISTS public.get_doku_settlement_for_booking(uuid);

SET LOCAL ROLE app_migrator;

CREATE OR REPLACE FUNCTION public.get_doku_settlement_for_booking(p_booking_id uuid)
RETURNS TABLE (
  bank_account_settlement_id  text,
  doku_sub_account_profile_id text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
DECLARE
  v_ctx         record;
  v_supplier_id uuid;
BEGIN
  -- Signed context: rls_ctx() validates the HMAC token against session_user
  -- (session_user is NOT changed by SECURITY DEFINER) and returns no row when
  -- the token is missing, expired, forged, or bound to another session_user.
  SELECT * INTO v_ctx FROM public.rls_ctx();
  IF NOT FOUND
     OR v_ctx.actor_role IS DISTINCT FROM 'traveler'
     OR v_ctx.user_id IS NULL
     OR p_booking_id IS NULL THEN
    RAISE EXCEPTION 'DOKU_SETTLEMENT_UNAVAILABLE' USING ERRCODE = '42501';
  END IF;

  -- Explicit ownership + eligibility check (the definer policy re-enforces it).
  SELECT b.supplier_id INTO v_supplier_id
    FROM public.bookings AS b
   WHERE b.id = p_booking_id
     AND b.user_id = v_ctx.user_id
     AND b.booking_status = 'AWAITING_PAYMENT'::public.booking_status;
  IF v_supplier_id IS NULL THEN
    -- Same error for "not found" and "not yours" to avoid an existence oracle.
    RAISE EXCEPTION 'DOKU_SETTLEMENT_UNAVAILABLE' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT s.bank_account_settlement_id, s.doku_sub_account_profile_id
      FROM public.suppliers AS s
     WHERE s.id = v_supplier_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DOKU_SETTLEMENT_UNAVAILABLE' USING ERRCODE = '42501';
  END IF;
END;
$fn$;

ALTER FUNCTION public.get_doku_settlement_for_booking(uuid) OWNER TO doku_settlement_definer;
RESET ROLE;

REVOKE ALL ON FUNCTION public.get_doku_settlement_for_booking(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_doku_settlement_for_booking(uuid) FROM app_staff, app_worker, app_auth, app_boss;
GRANT EXECUTE ON FUNCTION public.get_doku_settlement_for_booking(uuid) TO app_web;

-- 4. Remove temporary ownership-transfer privileges
REVOKE CREATE ON SCHEMA public FROM doku_settlement_definer;
REVOKE doku_settlement_definer FROM app_migrator;

COMMIT;
