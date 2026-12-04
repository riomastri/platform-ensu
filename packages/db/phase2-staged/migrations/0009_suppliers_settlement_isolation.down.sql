-- =============================================================================
-- ROLLBACK for 0009_suppliers_settlement_isolation.up.sql (staged, not journaled)
-- =============================================================================
-- Removes the DOKU settlement function, its definer policies and definer grants.
-- It deliberately does NOT re-grant settlement-column access to app_web/app_staff/
-- app_worker: rolling back the application code to direct supplier reads requires
-- an explicit, reviewed decision (see the commented EMERGENCY block below).
-- Roll back the application commit first (or simultaneously): the old
-- doku-checkout.server.ts reads suppliers directly and will fail without it.
-- =============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.get_doku_settlement_for_booking(uuid);
DROP POLICY IF EXISTS suppliers_doku_settlement_definer_select ON public.suppliers;
DROP POLICY IF EXISTS bookings_doku_settlement_definer_select ON public.bookings;

REVOKE ALL ON public.suppliers, public.bookings FROM doku_settlement_definer;
REVOKE EXECUTE ON FUNCTION public.rls_ctx() FROM doku_settlement_definer;
REVOKE USAGE ON TYPE public.booking_status FROM doku_settlement_definer;
REVOKE USAGE ON SCHEMA public FROM doku_settlement_definer;

-- Column-level supplier grants for app_web/app_staff are kept (they are strictly
-- tighter than the pre-patch state). Restore the worker policy scope only if the
-- worker is proven to need supplier reads:
--   DROP POLICY suppliers_public_select ON public.suppliers;
--   CREATE POLICY suppliers_public_select ON public.suppliers AS PERMISSIVE FOR SELECT
--     TO app_web, app_staff, app_worker USING ((SELECT actor_role FROM public.rls_ctx()) IS NOT NULL);

-- EMERGENCY ONLY (re-exposes settlement credentials; requires security sign-off):
--   GRANT SELECT ON public.suppliers TO app_web, app_staff, app_worker;

-- The NOLOGIN role is intentionally NOT dropped here (role lifecycle belongs to
-- 01-bootstrap): DROP ROLE doku_settlement_definer;

COMMIT;
