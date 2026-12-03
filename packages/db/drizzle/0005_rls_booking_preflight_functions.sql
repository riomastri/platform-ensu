-- Custom migration: read-only SECURITY DEFINER preflight functions for FORCE-RLS tables
-- Fixes TASK 23R P1 defects:
--   1. High-risk experience insurer confirmation check under traveler RLS context
--   2. Cross-traveler active inventory hold aggregation under traveler RLS context
--
-- Security model:
--   - Tables supplier_kyb_docs, inventory_holds, and inventory_hold_schedules have FORCE ROW LEVEL SECURITY
--     and are owned by app_migrator (NOSUPERUSER NOBYPASSRLS).
--   - Read-only SELECT policies scoped strictly `TO app_migrator` allow the SECURITY DEFINER function owner
--     (app_migrator) to read these tables inside the restricted functions without elevating app_runtime
--     to BYPASSRLS and without altering app.actor_role in the caller's transaction.
--   - app_runtime is NOT a member of app_migrator, so direct SELECT queries from app_runtime remain
--     strictly governed by traveler/supplier/staff RLS policies.

CREATE POLICY "supplier_kyb_docs_migrator_read" ON "public"."supplier_kyb_docs"
  AS PERMISSIVE FOR SELECT
  TO app_migrator
  USING (true);

CREATE POLICY "inventory_holds_migrator_read" ON "public"."inventory_holds"
  AS PERMISSIVE FOR SELECT
  TO app_migrator
  USING (true);

CREATE POLICY "inventory_hold_schedules_migrator_read" ON "public"."inventory_hold_schedules"
  AS PERMISSIVE FOR SELECT
  TO app_migrator
  USING (true);

CREATE OR REPLACE FUNCTION "public"."check_experience_insurer_confirmation"(
  p_experience_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT CASE
    WHEN p_experience_id IS NULL THEN false
    ELSE EXISTS (
      SELECT 1
      FROM public.experiences AS e
      INNER JOIN public.supplier_kyb_docs AS d
        ON d.supplier_id = e.supplier_id
      WHERE e.id = p_experience_id
        AND d.insurer_written_confirmed_at IS NOT NULL
    )
  END;
$$;

REVOKE ALL ON FUNCTION "public"."check_experience_insurer_confirmation"(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "public"."check_experience_insurer_confirmation"(uuid) TO app_runtime;

CREATE OR REPLACE FUNCTION "public"."get_active_inventory_holds_by_schedule"(
  p_experience_id uuid,
  p_schedule_ids uuid[],
  p_now timestamptz
)
RETURNS TABLE (
  schedule_id uuid,
  active_qty integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    ihs.schedule_id,
    COALESCE(SUM(ihs.quantity), 0)::integer AS active_qty
  FROM public.inventory_hold_schedules AS ihs
  INNER JOIN public.inventory_holds AS ih
    ON ih.id = ihs.hold_id
  INNER JOIN public.availability_schedules AS sched
    ON sched.id = ihs.schedule_id
  WHERE p_experience_id IS NOT NULL
    AND p_schedule_ids IS NOT NULL
    AND COALESCE(pg_catalog.cardinality(p_schedule_ids), 0) > 0
    AND p_now IS NOT NULL
    AND sched.experience_id = p_experience_id
    AND ihs.schedule_id = ANY(p_schedule_ids)
    AND ih.hold_status = 'ACTIVE'::public.hold_status
    AND ih.expires_at >= p_now
  GROUP BY ihs.schedule_id;
$$;

REVOKE ALL ON FUNCTION "public"."get_active_inventory_holds_by_schedule"(uuid, uuid[], timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "public"."get_active_inventory_holds_by_schedule"(uuid, uuid[], timestamptz) TO app_runtime;
