-- =============================================================================
-- 04-runtime-policies.sql
-- Stage 1 (Part D): Least-Privilege Runtime Grants, FORCE RLS & rls_ctx() Policies
-- =============================================================================
-- Covers:
--   - P0 #1: ai_editorial_status uses actual enum ('pending','approved','rejected');
--            worker restricted to 'pending' (neither 'approved' nor 'rejected').
--   - P0 #4: curated_route_corridors uses separate valid single-command policies
--            (INSERT WITH CHECK only; UPDATE USING + WITH CHECK; DELETE USING only).
--   - All 36 existing tables (0000-0008), 13 planned v10.1 tables (guarded),
--     and pgboss schema/tables (guarded).
--   - Non-destructive to legacy 0002/0004/0005 policies (contracted in 05).
-- =============================================================================

BEGIN;

-- 1. Global baseline: revoke PUBLIC & dangerous privileges on all existing public tables
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;

REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public
  FROM app_web, app_staff, app_worker, app_auth, app_boss;

-- =============================================================================
-- 2. Better Auth 7 Tables (user, session, account, verification, organization, member, invitation)
-- =============================================================================
-- app_web, app_staff, app_boss: ZERO grants.
-- app_auth: full CRUD scoped TO app_auth.
-- app_worker: SELECT (id, email) on public."user" only.

DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'user', 'session', 'account', 'verification', 'organization', 'member', 'invitation'
  ] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, app_web, app_staff, app_worker, app_boss', v_tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO app_auth', v_tbl);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_auth_select', v_tbl);
    EXECUTE format('CREATE POLICY %I ON public.%I AS PERMISSIVE FOR SELECT TO app_auth USING (true)', v_tbl || '_auth_select', v_tbl);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_auth_insert', v_tbl);
    EXECUTE format('CREATE POLICY %I ON public.%I AS PERMISSIVE FOR INSERT TO app_auth WITH CHECK (true)', v_tbl || '_auth_insert', v_tbl);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_auth_update', v_tbl);
    EXECUTE format('CREATE POLICY %I ON public.%I AS PERMISSIVE FOR UPDATE TO app_auth USING (true) WITH CHECK (true)', v_tbl || '_auth_update', v_tbl);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_auth_delete', v_tbl);
    EXECUTE format('CREATE POLICY %I ON public.%I AS PERMISSIVE FOR DELETE TO app_auth USING (true)', v_tbl || '_auth_delete', v_tbl);
  END LOOP;
END
$$;

GRANT SELECT (id, email) ON public."user" TO app_worker;
DROP POLICY IF EXISTS user_worker_select ON public."user";
CREATE POLICY user_worker_select ON public."user"
  AS PERMISSIVE FOR SELECT TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

-- =============================================================================
-- 3. Catalog & Geo Tables (provinces, regions, transit_hubs, itinerary_products, payment_fee_configs)
-- =============================================================================
REVOKE ALL ON public.provinces, public.regions, public.transit_hubs, public.itinerary_products, public.payment_fee_configs
  FROM app_web, app_staff, app_worker, app_auth, app_boss;

GRANT SELECT ON public.provinces, public.regions, public.transit_hubs, public.itinerary_products, public.payment_fee_configs
  TO app_web, app_worker;

GRANT SELECT ON public.provinces, public.regions, public.transit_hubs, public.itinerary_products, public.payment_fee_configs
  TO app_staff;

GRANT INSERT, UPDATE ON public.provinces, public.regions, public.transit_hubs, public.itinerary_products
  TO app_staff;
GRANT INSERT, UPDATE ON public.payment_fee_configs
  TO app_staff;

ALTER TABLE public.payment_fee_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_fee_configs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS payment_fee_configs_read ON public.payment_fee_configs;
CREATE POLICY payment_fee_configs_read ON public.payment_fee_configs
  AS PERMISSIVE FOR SELECT TO app_web, app_staff, app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) IS NOT NULL);
DROP POLICY IF EXISTS payment_fee_configs_admin_insert ON public.payment_fee_configs;
CREATE POLICY payment_fee_configs_admin_insert ON public.payment_fee_configs
  AS PERMISSIVE FOR INSERT TO app_staff
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'admin');
DROP POLICY IF EXISTS payment_fee_configs_admin_update ON public.payment_fee_configs;
CREATE POLICY payment_fee_configs_admin_update ON public.payment_fee_configs
  AS PERMISSIVE FOR UPDATE TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'admin')
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'admin');

-- =============================================================================
-- 4. Suppliers & Experiences
-- =============================================================================
REVOKE ALL ON public.suppliers, public.experiences FROM app_web, app_staff, app_worker, app_auth, app_boss;

GRANT SELECT ON public.suppliers TO app_web, app_staff, app_worker;
GRANT UPDATE (display_name, bank_account_settlement_id, doku_sub_account_profile_id)
  ON public.suppliers TO app_web;
GRANT UPDATE (kyb_status, is_active, is_urgent_approved, pks_signed_at)
  ON public.suppliers TO app_staff;

ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suppliers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS suppliers_public_select ON public.suppliers;
CREATE POLICY suppliers_public_select ON public.suppliers
  AS PERMISSIVE FOR SELECT TO app_web, app_staff, app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) IS NOT NULL);
DROP POLICY IF EXISTS suppliers_owner_update ON public.suppliers;
CREATE POLICY suppliers_owner_update ON public.suppliers
  AS PERMISSIVE FOR UPDATE TO app_web
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'supplier' AND id = (SELECT supplier_id FROM public.rls_ctx()))
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'supplier' AND id = (SELECT supplier_id FROM public.rls_ctx()));
DROP POLICY IF EXISTS suppliers_admin_update ON public.suppliers;
CREATE POLICY suppliers_admin_update ON public.suppliers
  AS PERMISSIVE FOR UPDATE TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'admin')
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'admin');

GRANT SELECT ON public.experiences TO app_web, app_staff, app_worker;
GRANT INSERT, UPDATE (
  region_id, transit_hub_id, slug, category, title_id, title_en, summary_id, summary_en,
  operator_tier, base_currency, base_price_idr, inventory_mode, capacity_basis,
  max_pax_per_unit, minimum_advance_hours, supports_urgent_sla, urgent_booking_window_hours,
  is_high_risk, default_activity_end_time_wib, community_share_pct
) ON public.experiences TO app_web;
GRANT UPDATE (is_frozen_safety, status) ON public.experiences TO app_staff;

ALTER TABLE public.experiences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.experiences FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS experiences_read_all ON public.experiences;
CREATE POLICY experiences_read_all ON public.experiences
  AS PERMISSIVE FOR SELECT TO app_web, app_staff, app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) IS NOT NULL);
DROP POLICY IF EXISTS experiences_supplier_insert ON public.experiences;
CREATE POLICY experiences_supplier_insert ON public.experiences
  AS PERMISSIVE FOR INSERT TO app_web
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'supplier' AND supplier_id = (SELECT supplier_id FROM public.rls_ctx()));
DROP POLICY IF EXISTS experiences_supplier_update ON public.experiences;
CREATE POLICY experiences_supplier_update ON public.experiences
  AS PERMISSIVE FOR UPDATE TO app_web
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'supplier' AND supplier_id = (SELECT supplier_id FROM public.rls_ctx()))
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'supplier' AND supplier_id = (SELECT supplier_id FROM public.rls_ctx()));
DROP POLICY IF EXISTS experiences_staff_update ON public.experiences;
CREATE POLICY experiences_staff_update ON public.experiences
  AS PERMISSIVE FOR UPDATE TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) IN ('travel_ops', 'admin'))
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) IN ('travel_ops', 'admin'));

-- =============================================================================
-- 5. Bookings & Booking Status Audit Logs
-- =============================================================================
REVOKE ALL ON public.bookings, public.booking_status_audit_logs FROM app_web, app_staff, app_worker, app_auth, app_boss;

-- Note: booking_transition_lifecycle() RPC is not yet implemented in repo.
-- Direct app_web UPDATE/DELETE on bookings is revoked; SELECT only for app_web here.
GRANT SELECT ON public.bookings TO app_web;
GRANT SELECT, UPDATE (
  booking_status, settlement_status, review_status,
  experience_completed_at, complaint_window_starts_at, complaint_window_ends_at
) ON public.bookings TO app_staff;
GRANT SELECT, UPDATE (
  booking_status, settlement_status, review_status,
  web_voucher_code, web_voucher_token,
  experience_completed_at, complaint_window_starts_at, complaint_window_ends_at
) ON public.bookings TO app_worker;

DROP POLICY IF EXISTS bookings_web_select ON public.bookings;
CREATE POLICY bookings_web_select ON public.bookings
  AS PERMISSIVE FOR SELECT TO app_web
  USING (
    ((SELECT actor_role FROM public.rls_ctx()) = 'traveler' AND user_id = (SELECT user_id FROM public.rls_ctx()))
    OR ((SELECT actor_role FROM public.rls_ctx()) = 'supplier' AND supplier_id = (SELECT supplier_id FROM public.rls_ctx()))
  );

DROP POLICY IF EXISTS bookings_staff_select ON public.bookings;
CREATE POLICY bookings_staff_select ON public.bookings
  AS PERMISSIVE FOR SELECT TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'travel_ops', 'admin'));

DROP POLICY IF EXISTS bookings_staff_cs_update ON public.bookings;
CREATE POLICY bookings_staff_cs_update ON public.bookings
  AS PERMISSIVE FOR UPDATE TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'cs' AND booking_status = 'BOOKING_CONFIRMED'::public.booking_status)
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'cs' AND booking_status = 'EXPERIENCE_COMPLETED'::public.booking_status AND settlement_status = 'HELD'::public.settlement_status);

DROP POLICY IF EXISTS bookings_staff_admin_update ON public.bookings;
CREATE POLICY bookings_staff_admin_update ON public.bookings
  AS PERMISSIVE FOR UPDATE TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'admin')
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'admin');

DROP POLICY IF EXISTS bookings_worker_select ON public.bookings;
CREATE POLICY bookings_worker_select ON public.bookings
  AS PERMISSIVE FOR SELECT TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

DROP POLICY IF EXISTS bookings_worker_update ON public.bookings;
CREATE POLICY bookings_worker_update ON public.bookings
  AS PERMISSIVE FOR UPDATE TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker')
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

-- booking_status_audit_logs (append-only)
ALTER TABLE public.booking_status_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_status_audit_logs FORCE ROW LEVEL SECURITY;
GRANT SELECT ON public.booking_status_audit_logs TO app_web;
GRANT SELECT, INSERT ON public.booking_status_audit_logs TO app_staff, app_worker;

DROP POLICY IF EXISTS booking_audit_web_select ON public.booking_status_audit_logs;
CREATE POLICY booking_audit_web_select ON public.booking_status_audit_logs
  AS PERMISSIVE FOR SELECT TO app_web
  USING (
    EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.id = booking_id
        AND (
          ((SELECT actor_role FROM public.rls_ctx()) = 'traveler' AND b.user_id = (SELECT user_id FROM public.rls_ctx()))
          OR ((SELECT actor_role FROM public.rls_ctx()) = 'supplier' AND b.supplier_id = (SELECT supplier_id FROM public.rls_ctx()))
        )
    )
  );

DROP POLICY IF EXISTS booking_audit_staff_select ON public.booking_status_audit_logs;
CREATE POLICY booking_audit_staff_select ON public.booking_status_audit_logs
  AS PERMISSIVE FOR SELECT TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'travel_ops', 'admin'));

DROP POLICY IF EXISTS booking_audit_staff_insert ON public.booking_status_audit_logs;
CREATE POLICY booking_audit_staff_insert ON public.booking_status_audit_logs
  AS PERMISSIVE FOR INSERT TO app_staff
  WITH CHECK (
    (SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'admin')
    AND actor_user_id = (SELECT user_id FROM public.rls_ctx())
    AND actor_role = (SELECT actor_role FROM public.rls_ctx())
  );

DROP POLICY IF EXISTS booking_audit_worker_select ON public.booking_status_audit_logs;
CREATE POLICY booking_audit_worker_select ON public.booking_status_audit_logs
  AS PERMISSIVE FOR SELECT TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

DROP POLICY IF EXISTS booking_audit_worker_insert ON public.booking_status_audit_logs;
CREATE POLICY booking_audit_worker_insert ON public.booking_status_audit_logs
  AS PERMISSIVE FOR INSERT TO app_worker
  WITH CHECK (
    (SELECT actor_role FROM public.rls_ctx()) = 'worker'
    AND actor_user_id IS NULL
    AND actor_role = 'worker'
  );

-- =============================================================================
-- 6. Availability Schedules, Inventory Holds, Inventory Hold Schedules
-- =============================================================================
REVOKE ALL ON public.availability_schedules, public.inventory_holds, public.inventory_hold_schedules
  FROM app_web, app_staff, app_worker, app_auth, app_boss;

-- Note: availability_schedules INSERT grant includes committed_capacity = 0 check in WITH CHECK
-- (kept as a documented production blocker in README.md).
GRANT SELECT, INSERT (
  id, experience_id, service_date, slot_label, capacity_basis,
  total_capacity, is_blackout, scheduled_start_at, scheduled_end_at
), UPDATE (
  total_capacity, is_blackout, slot_label, scheduled_start_at, scheduled_end_at
) ON public.availability_schedules TO app_web;

GRANT SELECT, INSERT (
  id, experience_id, service_date, slot_label, capacity_basis,
  total_capacity, is_blackout, scheduled_start_at, scheduled_end_at
), UPDATE (
  total_capacity, is_blackout, slot_label, scheduled_start_at, scheduled_end_at
) ON public.availability_schedules TO app_staff;

GRANT SELECT, UPDATE (committed_capacity) ON public.availability_schedules TO app_worker;

DROP POLICY IF EXISTS avail_web_select ON public.availability_schedules;
CREATE POLICY avail_web_select ON public.availability_schedules
  AS PERMISSIVE FOR SELECT TO app_web
  USING ((SELECT actor_role FROM public.rls_ctx()) IN ('anonymous', 'traveler', 'supplier'));

DROP POLICY IF EXISTS avail_supplier_insert ON public.availability_schedules;
CREATE POLICY avail_supplier_insert ON public.availability_schedules
  AS PERMISSIVE FOR INSERT TO app_web
  WITH CHECK (
    (SELECT actor_role FROM public.rls_ctx()) = 'supplier'
    AND committed_capacity = 0
    AND EXISTS (
      SELECT 1 FROM public.experiences e
      WHERE e.id = experience_id AND e.supplier_id = (SELECT supplier_id FROM public.rls_ctx())
    )
  );

DROP POLICY IF EXISTS avail_supplier_update ON public.availability_schedules;
CREATE POLICY avail_supplier_update ON public.availability_schedules
  AS PERMISSIVE FOR UPDATE TO app_web
  USING (
    (SELECT actor_role FROM public.rls_ctx()) = 'supplier'
    AND EXISTS (
      SELECT 1 FROM public.experiences e
      WHERE e.id = experience_id AND e.supplier_id = (SELECT supplier_id FROM public.rls_ctx())
    )
  )
  WITH CHECK (
    (SELECT actor_role FROM public.rls_ctx()) = 'supplier'
    AND EXISTS (
      SELECT 1 FROM public.experiences e
      WHERE e.id = experience_id AND e.supplier_id = (SELECT supplier_id FROM public.rls_ctx())
    )
  );

DROP POLICY IF EXISTS avail_staff_select ON public.availability_schedules;
CREATE POLICY avail_staff_select ON public.availability_schedules
  AS PERMISSIVE FOR SELECT TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'travel_ops', 'admin'));
DROP POLICY IF EXISTS avail_staff_insert ON public.availability_schedules;
CREATE POLICY avail_staff_insert ON public.availability_schedules
  AS PERMISSIVE FOR INSERT TO app_staff
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) IN ('travel_ops', 'admin') AND committed_capacity = 0);
DROP POLICY IF EXISTS avail_staff_update ON public.availability_schedules;
CREATE POLICY avail_staff_update ON public.availability_schedules
  AS PERMISSIVE FOR UPDATE TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) IN ('travel_ops', 'admin'))
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) IN ('travel_ops', 'admin'));
DROP POLICY IF EXISTS avail_worker_select ON public.availability_schedules;
CREATE POLICY avail_worker_select ON public.availability_schedules
  AS PERMISSIVE FOR SELECT TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');
DROP POLICY IF EXISTS avail_worker_update ON public.availability_schedules;
CREATE POLICY avail_worker_update ON public.availability_schedules
  AS PERMISSIVE FOR UPDATE TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker')
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

-- inventory_holds & inventory_hold_schedules
GRANT SELECT ON public.inventory_holds, public.inventory_hold_schedules TO app_web;
GRANT SELECT ON public.inventory_holds, public.inventory_hold_schedules TO app_staff;
GRANT UPDATE (hold_status, released_at) ON public.inventory_holds TO app_staff;
GRANT SELECT, UPDATE (hold_status, released_at) ON public.inventory_holds TO app_worker;
GRANT SELECT ON public.inventory_hold_schedules TO app_worker;

DROP POLICY IF EXISTS holds_web_select ON public.inventory_holds;
CREATE POLICY holds_web_select ON public.inventory_holds
  AS PERMISSIVE FOR SELECT TO app_web
  USING (
    EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.id = booking_id
        AND (
          ((SELECT actor_role FROM public.rls_ctx()) = 'traveler' AND b.user_id = (SELECT user_id FROM public.rls_ctx()))
          OR ((SELECT actor_role FROM public.rls_ctx()) = 'supplier' AND b.supplier_id = (SELECT supplier_id FROM public.rls_ctx()))
        )
    )
  );
DROP POLICY IF EXISTS holds_staff_select ON public.inventory_holds;
CREATE POLICY holds_staff_select ON public.inventory_holds
  AS PERMISSIVE FOR SELECT TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'travel_ops', 'admin'));
DROP POLICY IF EXISTS holds_staff_admin_update ON public.inventory_holds;
CREATE POLICY holds_staff_admin_update ON public.inventory_holds
  AS PERMISSIVE FOR UPDATE TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'admin')
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'admin');
DROP POLICY IF EXISTS holds_worker_select ON public.inventory_holds;
CREATE POLICY holds_worker_select ON public.inventory_holds
  AS PERMISSIVE FOR SELECT TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');
DROP POLICY IF EXISTS holds_worker_update ON public.inventory_holds;
CREATE POLICY holds_worker_update ON public.inventory_holds
  AS PERMISSIVE FOR UPDATE TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker')
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

DROP POLICY IF EXISTS hold_sched_web_select ON public.inventory_hold_schedules;
CREATE POLICY hold_sched_web_select ON public.inventory_hold_schedules
  AS PERMISSIVE FOR SELECT TO app_web
  USING (
    EXISTS (
      SELECT 1 FROM public.inventory_holds ih
      JOIN public.bookings b ON b.id = ih.booking_id
      WHERE ih.id = hold_id
        AND (
          ((SELECT actor_role FROM public.rls_ctx()) = 'traveler' AND b.user_id = (SELECT user_id FROM public.rls_ctx()))
          OR ((SELECT actor_role FROM public.rls_ctx()) = 'supplier' AND b.supplier_id = (SELECT supplier_id FROM public.rls_ctx()))
        )
    )
  );
DROP POLICY IF EXISTS hold_sched_staff_select ON public.inventory_hold_schedules;
CREATE POLICY hold_sched_staff_select ON public.inventory_hold_schedules
  AS PERMISSIVE FOR SELECT TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'travel_ops', 'admin'));
DROP POLICY IF EXISTS hold_sched_worker_select ON public.inventory_hold_schedules;
CREATE POLICY hold_sched_worker_select ON public.inventory_hold_schedules
  AS PERMISSIVE FOR SELECT TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

-- =============================================================================
-- 7. Payments, Refunds, Disputes, Ledger Entries, Itinerary Orders
-- =============================================================================
REVOKE ALL ON public.payments, public.refunds, public.disputes, public.ledger_entries, public.itinerary_orders
  FROM app_web, app_staff, app_worker, app_auth, app_boss;

-- payments
-- Direct UPDATE on payment_status / payment_reconciliation_status is denied for app_web;
-- DOKU checkout state transitions & compensation run via doku_checkout_definer RPCs.
GRANT SELECT,
  INSERT,
  UPDATE (checkout_url, checkout_expires_at, gateway_reference, doku_request_id)
  ON public.payments TO app_web;
GRANT SELECT,
  UPDATE (payment_reconciliation_status, payment_status, actual_received_idr, paid_at, split_settlement_status)
  ON public.payments TO app_staff;
GRANT SELECT,
  UPDATE (gateway_reference, doku_request_id, split_settlement_status, wise_ref_code, wise_quote_expires_at,
          actual_received_idr, payment_reconciliation_status, payment_status, paid_at, checkout_url, checkout_expires_at)
  ON public.payments TO app_worker;

DROP POLICY IF EXISTS payments_web_select ON public.payments;
CREATE POLICY payments_web_select ON public.payments
  AS PERMISSIVE FOR SELECT TO app_web
  USING (
    (
      (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
      AND (
        EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = booking_id AND b.user_id = (SELECT user_id FROM public.rls_ctx()))
        OR EXISTS (SELECT 1 FROM public.itinerary_orders io WHERE io.id = itinerary_order_id AND io.user_id = (SELECT user_id FROM public.rls_ctx()))
      )
    )
    OR (
      (SELECT actor_role FROM public.rls_ctx()) = 'supplier'
      AND EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = booking_id AND b.supplier_id = (SELECT supplier_id FROM public.rls_ctx()))
    )
  );

DROP POLICY IF EXISTS payments_traveler_insert ON public.payments;
CREATE POLICY payments_traveler_insert ON public.payments
  AS PERMISSIVE FOR INSERT TO app_web
  WITH CHECK (
    (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
    AND payment_reconciliation_status = 'PENDING'::public.payment_reconciliation_status
    AND split_settlement_status = 'NOT_APPLICABLE'::public.split_settlement_status
    AND actual_received_idr IS NULL
    AND paid_at IS NULL
    AND doku_request_id IS NULL
    AND checkout_url IS NULL
    AND checkout_expires_at IS NULL
    AND created_at = now()
    AND (
      (
        provider = 'wise'::public.payment_provider
        AND payment_status = 'AWAITING_WISE_TRANSFER'
        AND payment_channel = 'WISE_IDR_BANK_TRANSFER'
        AND booking_id IS NOT NULL
        AND itinerary_order_id IS NULL
        AND gateway_reference IS NULL
        AND wise_ref_code IS NOT NULL
        AND wise_quote_expires_at IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM public.bookings b
          WHERE b.id = booking_id
            AND b.user_id = (SELECT user_id FROM public.rls_ctx())
            AND b.booking_status = 'AWAITING_PAYMENT'::public.booking_status
            AND b.net_payable_idr = expected_idr
        )
      )
      OR (
        provider = 'doku'::public.payment_provider
        AND payment_status = 'CREATING_SESSION'
        AND payment_channel = 'CARD,QRIS,VA,EWALLET'
        AND booking_id IS NULL
        AND itinerary_order_id IS NOT NULL
        AND gateway_reference IS NOT NULL
        AND wise_ref_code IS NULL
        AND wise_quote_expires_at IS NULL
        AND EXISTS (
          SELECT 1 FROM public.itinerary_orders io
          JOIN public.itinerary_products ip ON ip.id = io.itinerary_product_id
          WHERE io.id = itinerary_order_id
            AND io.user_id = (SELECT user_id FROM public.rls_ctx())
            AND io.order_status = 'PENDING_PAYMENT'::public.itinerary_order_status
            AND ip.is_active = true
            AND ip.price_idr = expected_idr
        )
      )
    )
  );

DROP POLICY IF EXISTS payments_traveler_update ON public.payments;
CREATE POLICY payments_traveler_update ON public.payments
  AS PERMISSIVE FOR UPDATE TO app_web
  USING (
    (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
    AND payment_reconciliation_status = 'PENDING'::public.payment_reconciliation_status
    AND (
      EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = booking_id AND b.user_id = (SELECT user_id FROM public.rls_ctx()))
      OR EXISTS (SELECT 1 FROM public.itinerary_orders io WHERE io.id = itinerary_order_id AND io.user_id = (SELECT user_id FROM public.rls_ctx()))
    )
  )
  WITH CHECK (
    (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
    AND payment_reconciliation_status = 'PENDING'::public.payment_reconciliation_status
  );

DROP POLICY IF EXISTS payments_staff_select ON public.payments;
CREATE POLICY payments_staff_select ON public.payments
  AS PERMISSIVE FOR SELECT TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'admin'));
DROP POLICY IF EXISTS payments_staff_admin_update ON public.payments;
CREATE POLICY payments_staff_admin_update ON public.payments
  AS PERMISSIVE FOR UPDATE TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'admin')
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'admin');
DROP POLICY IF EXISTS payments_worker_select ON public.payments;
CREATE POLICY payments_worker_select ON public.payments
  AS PERMISSIVE FOR SELECT TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');
DROP POLICY IF EXISTS payments_worker_update ON public.payments;
CREATE POLICY payments_worker_update ON public.payments
  AS PERMISSIVE FOR UPDATE TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker')
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

-- refunds (zero direct I/U/D for app_web)
GRANT SELECT ON public.refunds TO app_web;
GRANT SELECT, INSERT, UPDATE (status, verified_by_cs_id, approved_by_admin_id) ON public.refunds TO app_staff;
GRANT SELECT, UPDATE (status, wise_return_fee_idr, executed_at) ON public.refunds TO app_worker;

DROP POLICY IF EXISTS refunds_web_select ON public.refunds;
CREATE POLICY refunds_web_select ON public.refunds
  AS PERMISSIVE FOR SELECT TO app_web
  USING (
    (
      (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
      AND (
        EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = booking_id AND b.user_id = (SELECT user_id FROM public.rls_ctx()))
        OR EXISTS (SELECT 1 FROM public.itinerary_orders io WHERE io.id = itinerary_order_id AND io.user_id = (SELECT user_id FROM public.rls_ctx()))
      )
    )
    OR (
      (SELECT actor_role FROM public.rls_ctx()) = 'supplier'
      AND EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = booking_id AND b.supplier_id = (SELECT supplier_id FROM public.rls_ctx()))
    )
  );
DROP POLICY IF EXISTS refunds_staff_select ON public.refunds;
CREATE POLICY refunds_staff_select ON public.refunds
  AS PERMISSIVE FOR SELECT TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'admin'));
DROP POLICY IF EXISTS refunds_staff_cs_insert ON public.refunds;
CREATE POLICY refunds_staff_cs_insert ON public.refunds
  AS PERMISSIVE FOR INSERT TO app_staff
  WITH CHECK (
    (SELECT actor_role FROM public.rls_ctx()) = 'cs'
    AND status = 'PENDING'::public.refund_status
    AND verified_by_cs_id = (SELECT user_id FROM public.rls_ctx())
    AND approved_by_admin_id IS NULL
  );
DROP POLICY IF EXISTS refunds_staff_cs_update ON public.refunds;
CREATE POLICY refunds_staff_cs_update ON public.refunds
  AS PERMISSIVE FOR UPDATE TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'cs' AND status = 'PENDING'::public.refund_status)
  WITH CHECK (
    (SELECT actor_role FROM public.rls_ctx()) = 'cs'
    AND status = 'PENDING'::public.refund_status
    AND verified_by_cs_id = (SELECT user_id FROM public.rls_ctx())
    AND approved_by_admin_id IS NULL
  );
DROP POLICY IF EXISTS refunds_staff_admin_update ON public.refunds;
CREATE POLICY refunds_staff_admin_update ON public.refunds
  AS PERMISSIVE FOR UPDATE TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'admin' AND status = 'PENDING'::public.refund_status)
  WITH CHECK (
    (SELECT actor_role FROM public.rls_ctx()) = 'admin'
    AND status = 'APPROVED'::public.refund_status
    AND approved_by_admin_id = (SELECT user_id FROM public.rls_ctx())
    AND (verified_by_cs_id IS NULL OR verified_by_cs_id <> (SELECT user_id FROM public.rls_ctx()))
  );
DROP POLICY IF EXISTS refunds_worker_select ON public.refunds;
CREATE POLICY refunds_worker_select ON public.refunds
  AS PERMISSIVE FOR SELECT TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');
DROP POLICY IF EXISTS refunds_worker_update ON public.refunds;
CREATE POLICY refunds_worker_update ON public.refunds
  AS PERMISSIVE FOR UPDATE TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker' AND status = 'APPROVED'::public.refund_status)
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'worker' AND status IN ('EXECUTED'::public.refund_status, 'FAILED'::public.refund_status));

-- disputes
GRANT SELECT, INSERT (id, booking_id, dispute_type, opened_by_user_id, evidence_json), UPDATE (evidence_json)
  ON public.disputes TO app_web;
GRANT SELECT, UPDATE (status, resolution_notes, resolved_at) ON public.disputes TO app_staff;
GRANT SELECT ON public.disputes TO app_worker;

DROP POLICY IF EXISTS disputes_web_select ON public.disputes;
CREATE POLICY disputes_web_select ON public.disputes
  AS PERMISSIVE FOR SELECT TO app_web
  USING (
    ((SELECT actor_role FROM public.rls_ctx()) = 'traveler' AND opened_by_user_id = (SELECT user_id FROM public.rls_ctx()))
    OR ((SELECT actor_role FROM public.rls_ctx()) = 'supplier' AND EXISTS (
      SELECT 1 FROM public.bookings b WHERE b.id = booking_id AND b.supplier_id = (SELECT supplier_id FROM public.rls_ctx())
    ))
  );
DROP POLICY IF EXISTS disputes_traveler_insert ON public.disputes;
CREATE POLICY disputes_traveler_insert ON public.disputes
  AS PERMISSIVE FOR INSERT TO app_web
  WITH CHECK (
    (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
    AND opened_by_user_id = (SELECT user_id FROM public.rls_ctx())
    AND status = 'OPEN'::public.dispute_status
    AND resolved_at IS NULL
    AND resolution_notes IS NULL
    AND EXISTS (SELECT 1 FROM public.bookings b WHERE b.id = booking_id AND b.user_id = (SELECT user_id FROM public.rls_ctx()))
  );
DROP POLICY IF EXISTS disputes_traveler_update ON public.disputes;
CREATE POLICY disputes_traveler_update ON public.disputes
  AS PERMISSIVE FOR UPDATE TO app_web
  USING (
    (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
    AND opened_by_user_id = (SELECT user_id FROM public.rls_ctx())
    AND status IN ('OPEN'::public.dispute_status, 'INVESTIGATING'::public.dispute_status)
  )
  WITH CHECK (
    (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
    AND status IN ('OPEN'::public.dispute_status, 'INVESTIGATING'::public.dispute_status)
  );
DROP POLICY IF EXISTS disputes_staff_select ON public.disputes;
CREATE POLICY disputes_staff_select ON public.disputes
  AS PERMISSIVE FOR SELECT TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'travel_ops', 'admin'));
DROP POLICY IF EXISTS disputes_staff_update ON public.disputes;
CREATE POLICY disputes_staff_update ON public.disputes
  AS PERMISSIVE FOR UPDATE TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'admin'))
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'admin'));
DROP POLICY IF EXISTS disputes_worker_select ON public.disputes;
CREATE POLICY disputes_worker_select ON public.disputes
  AS PERMISSIVE FOR SELECT TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

-- ledger_entries (append-only; cs & travel_ops denied)
GRANT SELECT ON public.ledger_entries TO app_web;
GRANT SELECT, INSERT ON public.ledger_entries TO app_staff, app_worker;

DROP POLICY IF EXISTS ledger_web_select ON public.ledger_entries;
CREATE POLICY ledger_web_select ON public.ledger_entries
  AS PERMISSIVE FOR SELECT TO app_web
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'supplier' AND supplier_id = (SELECT supplier_id FROM public.rls_ctx()));
DROP POLICY IF EXISTS ledger_staff_admin_select ON public.ledger_entries;
CREATE POLICY ledger_staff_admin_select ON public.ledger_entries
  AS PERMISSIVE FOR SELECT TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'admin');
DROP POLICY IF EXISTS ledger_staff_admin_insert ON public.ledger_entries;
CREATE POLICY ledger_staff_admin_insert ON public.ledger_entries
  AS PERMISSIVE FOR INSERT TO app_staff
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'admin' AND amount_idr > 0);
DROP POLICY IF EXISTS ledger_worker_select ON public.ledger_entries;
CREATE POLICY ledger_worker_select ON public.ledger_entries
  AS PERMISSIVE FOR SELECT TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');
DROP POLICY IF EXISTS ledger_worker_insert ON public.ledger_entries;
CREATE POLICY ledger_worker_insert ON public.ledger_entries
  AS PERMISSIVE FOR INSERT TO app_worker
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'worker' AND amount_idr > 0);

-- itinerary_orders
GRANT SELECT, INSERT ON public.itinerary_orders TO app_web;
GRANT SELECT, UPDATE (order_status, credit_status) ON public.itinerary_orders TO app_staff;
GRANT SELECT, UPDATE (order_status, credit_status, credited_to_booking_id, pdf_r2_key, pdf_version)
  ON public.itinerary_orders TO app_worker;

DROP POLICY IF EXISTS it_orders_web_select ON public.itinerary_orders;
CREATE POLICY it_orders_web_select ON public.itinerary_orders
  AS PERMISSIVE FOR SELECT TO app_web
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'traveler' AND user_id = (SELECT user_id FROM public.rls_ctx()));
DROP POLICY IF EXISTS it_orders_web_insert ON public.itinerary_orders;
CREATE POLICY it_orders_web_insert ON public.itinerary_orders
  AS PERMISSIVE FOR INSERT TO app_web
  WITH CHECK (
    (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
    AND user_id = (SELECT user_id FROM public.rls_ctx())
    AND order_status = 'PENDING_PAYMENT'::public.itinerary_order_status
    AND credit_status = 'UNREDEEMED'::public.itinerary_credit_status
    AND credited_to_booking_id IS NULL
    AND pdf_r2_key IS NULL
    AND created_at = now()
    AND EXISTS (
      SELECT 1 FROM public.itinerary_products ip
      WHERE ip.id = itinerary_product_id
        AND ip.is_active = true
        AND ip.pdf_template_version = pdf_version
    )
  );
DROP POLICY IF EXISTS it_orders_staff_select ON public.itinerary_orders;
CREATE POLICY it_orders_staff_select ON public.itinerary_orders
  AS PERMISSIVE FOR SELECT TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'admin'));
DROP POLICY IF EXISTS it_orders_staff_admin_update ON public.itinerary_orders;
CREATE POLICY it_orders_staff_admin_update ON public.itinerary_orders
  AS PERMISSIVE FOR UPDATE TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'admin')
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'admin');
DROP POLICY IF EXISTS it_orders_worker_select ON public.itinerary_orders;
CREATE POLICY it_orders_worker_select ON public.itinerary_orders
  AS PERMISSIVE FOR SELECT TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');
DROP POLICY IF EXISTS it_orders_worker_update ON public.itinerary_orders;
CREATE POLICY it_orders_worker_update ON public.itinerary_orders
  AS PERMISSIVE FOR UPDATE TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker')
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

-- =============================================================================
-- 8. Supplier KYB Docs, Notifications Outbox, Reviews, Affiliates
-- =============================================================================
REVOKE ALL ON public.supplier_kyb_docs, public.notifications_outbox, public.reviews, public.affiliates, public.affiliate_commissions
  FROM app_web, app_staff, app_worker, app_auth, app_boss;

-- supplier_kyb_docs (cs denied; r2_private_key admin only)
GRANT SELECT, INSERT (id, supplier_id, doc_type, r2_private_key, insurance_policy_ref)
  ON public.supplier_kyb_docs TO app_web;
GRANT SELECT (id, supplier_id, doc_type, insurance_policy_ref, insurer_written_confirmed_at, verified_by_admin_id, created_at)
  ON public.supplier_kyb_docs TO app_staff;
GRANT SELECT (r2_private_key), UPDATE (insurer_written_confirmed_at, verified_by_admin_id)
  ON public.supplier_kyb_docs TO app_staff;
GRANT SELECT (supplier_id, insurer_written_confirmed_at)
  ON public.supplier_kyb_docs TO app_worker;

DROP POLICY IF EXISTS kyb_web_select ON public.supplier_kyb_docs;
CREATE POLICY kyb_web_select ON public.supplier_kyb_docs
  AS PERMISSIVE FOR SELECT TO app_web
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'supplier' AND supplier_id = (SELECT supplier_id FROM public.rls_ctx()));
DROP POLICY IF EXISTS kyb_web_insert ON public.supplier_kyb_docs;
CREATE POLICY kyb_web_insert ON public.supplier_kyb_docs
  AS PERMISSIVE FOR INSERT TO app_web
  WITH CHECK (
    (SELECT actor_role FROM public.rls_ctx()) = 'supplier'
    AND supplier_id = (SELECT supplier_id FROM public.rls_ctx())
    AND insurer_written_confirmed_at IS NULL
    AND verified_by_admin_id IS NULL
  );
DROP POLICY IF EXISTS kyb_staff_select ON public.supplier_kyb_docs;
CREATE POLICY kyb_staff_select ON public.supplier_kyb_docs
  AS PERMISSIVE FOR SELECT TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) IN ('travel_ops', 'admin'));
DROP POLICY IF EXISTS kyb_staff_admin_update ON public.supplier_kyb_docs;
CREATE POLICY kyb_staff_admin_update ON public.supplier_kyb_docs
  AS PERMISSIVE FOR UPDATE TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'admin')
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'admin' AND verified_by_admin_id = (SELECT user_id FROM public.rls_ctx()));
DROP POLICY IF EXISTS kyb_worker_select ON public.supplier_kyb_docs;
CREATE POLICY kyb_worker_select ON public.supplier_kyb_docs
  AS PERMISSIVE FOR SELECT TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

-- notifications_outbox (zero direct app_web INSERT; enqueue_booking_notification RPC pending)
GRANT SELECT ON public.notifications_outbox TO app_web;
GRANT SELECT, INSERT ON public.notifications_outbox TO app_staff;
GRANT SELECT, INSERT, UPDATE (status, attempts, last_error, sent_at) ON public.notifications_outbox TO app_worker;

DROP POLICY IF EXISTS outbox_web_select ON public.notifications_outbox;
CREATE POLICY outbox_web_select ON public.notifications_outbox
  AS PERMISSIVE FOR SELECT TO app_web
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'traveler' AND recipient_user_id = (SELECT user_id FROM public.rls_ctx()));
DROP POLICY IF EXISTS outbox_staff_select ON public.notifications_outbox;
CREATE POLICY outbox_staff_select ON public.notifications_outbox
  AS PERMISSIVE FOR SELECT TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'admin'));
DROP POLICY IF EXISTS outbox_staff_insert ON public.notifications_outbox;
CREATE POLICY outbox_staff_insert ON public.notifications_outbox
  AS PERMISSIVE FOR INSERT TO app_staff
  WITH CHECK (
    (SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'admin')
    AND status = 'PENDING'::public.notification_status
    AND attempts = 0
    AND last_error IS NULL
    AND sent_at IS NULL
  );
DROP POLICY IF EXISTS outbox_worker_select ON public.notifications_outbox;
CREATE POLICY outbox_worker_select ON public.notifications_outbox
  AS PERMISSIVE FOR SELECT TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');
DROP POLICY IF EXISTS outbox_worker_insert ON public.notifications_outbox;
CREATE POLICY outbox_worker_insert ON public.notifications_outbox
  AS PERMISSIVE FOR INSERT TO app_worker
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'worker');
DROP POLICY IF EXISTS outbox_worker_update ON public.notifications_outbox;
CREATE POLICY outbox_worker_update ON public.notifications_outbox
  AS PERMISSIVE FOR UPDATE TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker' AND status IN ('PENDING'::public.notification_status, 'FAILED'::public.notification_status))
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

-- reviews
GRANT SELECT, INSERT (id, booking_id, user_id, experience_id, rating, comment) ON public.reviews TO app_web;
GRANT SELECT, UPDATE (rating, comment), DELETE ON public.reviews TO app_staff;
GRANT SELECT ON public.reviews TO app_worker;

DROP POLICY IF EXISTS reviews_web_select ON public.reviews;
CREATE POLICY reviews_web_select ON public.reviews
  AS PERMISSIVE FOR SELECT TO app_web
  USING ((SELECT actor_role FROM public.rls_ctx()) IS NOT NULL);
DROP POLICY IF EXISTS reviews_web_insert ON public.reviews;
CREATE POLICY reviews_web_insert ON public.reviews
  AS PERMISSIVE FOR INSERT TO app_web
  WITH CHECK (
    (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
    AND user_id = (SELECT user_id FROM public.rls_ctx())
    AND EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.id = booking_id AND b.user_id = (SELECT user_id FROM public.rls_ctx()) AND b.review_status = 'REVIEW_ELIGIBLE'::public.review_status
    )
  );
DROP POLICY IF EXISTS reviews_staff_select ON public.reviews;
CREATE POLICY reviews_staff_select ON public.reviews
  AS PERMISSIVE FOR SELECT TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'travel_ops', 'admin'));
DROP POLICY IF EXISTS reviews_staff_update ON public.reviews;
CREATE POLICY reviews_staff_update ON public.reviews
  AS PERMISSIVE FOR UPDATE TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'admin'))
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'admin'));
DROP POLICY IF EXISTS reviews_staff_delete ON public.reviews;
CREATE POLICY reviews_staff_delete ON public.reviews
  AS PERMISSIVE FOR DELETE TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'admin'));
DROP POLICY IF EXISTS reviews_worker_select ON public.reviews;
CREATE POLICY reviews_worker_select ON public.reviews
  AS PERMISSIVE FOR SELECT TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

-- affiliates & affiliate_commissions
GRANT SELECT ON public.affiliates, public.affiliate_commissions TO app_web;
GRANT SELECT, INSERT, UPDATE ON public.affiliates, public.affiliate_commissions TO app_staff, app_worker;

DROP POLICY IF EXISTS affiliates_web_select ON public.affiliates;
CREATE POLICY affiliates_web_select ON public.affiliates
  AS PERMISSIVE FOR SELECT TO app_web
  USING ((SELECT actor_role FROM public.rls_ctx()) IN ('traveler', 'supplier') AND user_id = (SELECT user_id FROM public.rls_ctx()));
DROP POLICY IF EXISTS affiliates_staff_admin_select ON public.affiliates;
CREATE POLICY affiliates_staff_admin_select ON public.affiliates
  AS PERMISSIVE FOR SELECT TO app_staff USING ((SELECT actor_role FROM public.rls_ctx()) = 'admin');
DROP POLICY IF EXISTS affiliates_staff_admin_insert ON public.affiliates;
CREATE POLICY affiliates_staff_admin_insert ON public.affiliates
  AS PERMISSIVE FOR INSERT TO app_staff WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'admin');
DROP POLICY IF EXISTS affiliates_staff_admin_update ON public.affiliates;
CREATE POLICY affiliates_staff_admin_update ON public.affiliates
  AS PERMISSIVE FOR UPDATE TO app_staff USING ((SELECT actor_role FROM public.rls_ctx()) = 'admin') WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'admin');
DROP POLICY IF EXISTS affiliates_worker_select ON public.affiliates;
CREATE POLICY affiliates_worker_select ON public.affiliates
  AS PERMISSIVE FOR SELECT TO app_worker USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');
DROP POLICY IF EXISTS affiliates_worker_insert ON public.affiliates;
CREATE POLICY affiliates_worker_insert ON public.affiliates
  AS PERMISSIVE FOR INSERT TO app_worker WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'worker');
DROP POLICY IF EXISTS affiliates_worker_update ON public.affiliates;
CREATE POLICY affiliates_worker_update ON public.affiliates
  AS PERMISSIVE FOR UPDATE TO app_worker USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker') WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

DROP POLICY IF EXISTS aff_comm_web_select ON public.affiliate_commissions;
CREATE POLICY aff_comm_web_select ON public.affiliate_commissions
  AS PERMISSIVE FOR SELECT TO app_web
  USING (
    (SELECT actor_role FROM public.rls_ctx()) IN ('traveler', 'supplier')
    AND EXISTS (SELECT 1 FROM public.affiliates a WHERE a.id = affiliate_id AND a.user_id = (SELECT user_id FROM public.rls_ctx()))
  );
DROP POLICY IF EXISTS aff_comm_staff_admin_select ON public.affiliate_commissions;
CREATE POLICY aff_comm_staff_admin_select ON public.affiliate_commissions
  AS PERMISSIVE FOR SELECT TO app_staff USING ((SELECT actor_role FROM public.rls_ctx()) = 'admin');
DROP POLICY IF EXISTS aff_comm_staff_admin_insert ON public.affiliate_commissions;
CREATE POLICY aff_comm_staff_admin_insert ON public.affiliate_commissions
  AS PERMISSIVE FOR INSERT TO app_staff WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'admin');
DROP POLICY IF EXISTS aff_comm_staff_admin_update ON public.affiliate_commissions;
CREATE POLICY aff_comm_staff_admin_update ON public.affiliate_commissions
  AS PERMISSIVE FOR UPDATE TO app_staff USING ((SELECT actor_role FROM public.rls_ctx()) = 'admin') WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'admin');
DROP POLICY IF EXISTS aff_comm_worker_select ON public.affiliate_commissions;
CREATE POLICY aff_comm_worker_select ON public.affiliate_commissions
  AS PERMISSIVE FOR SELECT TO app_worker USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');
DROP POLICY IF EXISTS aff_comm_worker_insert ON public.affiliate_commissions;
CREATE POLICY aff_comm_worker_insert ON public.affiliate_commissions
  AS PERMISSIVE FOR INSERT TO app_worker WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'worker');
DROP POLICY IF EXISTS aff_comm_worker_update ON public.affiliate_commissions;
CREATE POLICY aff_comm_worker_update ON public.affiliate_commissions
  AS PERMISSIVE FOR UPDATE TO app_worker USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker') WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

-- =============================================================================
-- 9. AI Tables (Existing 6 + Planned v10.1 Guarded) & P0 #1 / P0 #4 Fixes
-- =============================================================================
REVOKE ALL ON public.ai_threads, public.ai_messages, public.ai_knowledge_chunks,
              public.ai_tool_audit_logs, public.ai_escalations, public.rate_limit_buckets
  FROM app_web, app_staff, app_worker, app_auth, app_boss;

-- ai_threads
GRANT SELECT, INSERT, UPDATE ON public.ai_threads TO app_web;
GRANT SELECT, UPDATE ON public.ai_threads TO app_staff;
GRANT SELECT, UPDATE ON public.ai_threads TO app_worker;

DROP POLICY IF EXISTS ai_threads_web_select ON public.ai_threads;
CREATE POLICY ai_threads_web_select ON public.ai_threads
  AS PERMISSIVE FOR SELECT TO app_web
  USING (
    ((SELECT actor_role FROM public.rls_ctx()) = 'traveler' AND (
      user_id = (SELECT user_id FROM public.rls_ctx())
      OR (user_id IS NULL AND visitor_session_hash = (SELECT visitor_session_hash FROM public.rls_ctx()))
    ))
    OR ((SELECT actor_role FROM public.rls_ctx()) = 'anonymous' AND user_id IS NULL AND visitor_session_hash = (SELECT visitor_session_hash FROM public.rls_ctx()))
  );
DROP POLICY IF EXISTS ai_threads_web_insert ON public.ai_threads;
CREATE POLICY ai_threads_web_insert ON public.ai_threads
  AS PERMISSIVE FOR INSERT TO app_web
  WITH CHECK (
    ((SELECT actor_role FROM public.rls_ctx()) = 'traveler' AND user_id = (SELECT user_id FROM public.rls_ctx()) AND visitor_session_hash IS NULL)
    OR ((SELECT actor_role FROM public.rls_ctx()) = 'anonymous' AND user_id IS NULL AND visitor_session_hash = (SELECT visitor_session_hash FROM public.rls_ctx()))
  );
DROP POLICY IF EXISTS ai_threads_web_update ON public.ai_threads;
CREATE POLICY ai_threads_web_update ON public.ai_threads
  AS PERMISSIVE FOR UPDATE TO app_web
  USING (
    ((SELECT actor_role FROM public.rls_ctx()) = 'traveler' AND (
      user_id = (SELECT user_id FROM public.rls_ctx())
      OR (user_id IS NULL AND visitor_session_hash = (SELECT visitor_session_hash FROM public.rls_ctx()))
    ))
    OR ((SELECT actor_role FROM public.rls_ctx()) = 'anonymous' AND user_id IS NULL AND visitor_session_hash = (SELECT visitor_session_hash FROM public.rls_ctx()))
  )
  WITH CHECK (
    ((SELECT actor_role FROM public.rls_ctx()) = 'traveler' AND user_id = (SELECT user_id FROM public.rls_ctx()))
    OR ((SELECT actor_role FROM public.rls_ctx()) = 'anonymous' AND user_id IS NULL AND visitor_session_hash = (SELECT visitor_session_hash FROM public.rls_ctx()))
  );
DROP POLICY IF EXISTS ai_threads_staff_select ON public.ai_threads;
CREATE POLICY ai_threads_staff_select ON public.ai_threads
  AS PERMISSIVE FOR SELECT TO app_staff
  USING (
    (SELECT actor_role FROM public.rls_ctx()) = 'admin'
    OR (
      (SELECT actor_role FROM public.rls_ctx()) = 'cs'
      AND EXISTS (
        SELECT 1 FROM public.ai_escalations e
        WHERE e.thread_id = id AND (e.assigned_cs_id = (SELECT user_id FROM public.rls_ctx()) OR e.status = 'OPEN'::public.ai_escalation_status)
      )
    )
  );
DROP POLICY IF EXISTS ai_threads_staff_admin_update ON public.ai_threads;
CREATE POLICY ai_threads_staff_admin_update ON public.ai_threads
  AS PERMISSIVE FOR UPDATE TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'admin')
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'admin');
DROP POLICY IF EXISTS ai_threads_worker_select ON public.ai_threads;
CREATE POLICY ai_threads_worker_select ON public.ai_threads
  AS PERMISSIVE FOR SELECT TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');
DROP POLICY IF EXISTS ai_threads_worker_update ON public.ai_threads;
CREATE POLICY ai_threads_worker_update ON public.ai_threads
  AS PERMISSIVE FOR UPDATE TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker')
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

-- ai_messages
GRANT SELECT, INSERT, UPDATE ON public.ai_messages TO app_web;
GRANT SELECT, UPDATE ON public.ai_messages TO app_staff;
GRANT SELECT ON public.ai_messages TO app_worker;

DROP POLICY IF EXISTS ai_messages_web_select ON public.ai_messages;
CREATE POLICY ai_messages_web_select ON public.ai_messages
  AS PERMISSIVE FOR SELECT TO app_web
  USING (
    EXISTS (
      SELECT 1 FROM public.ai_threads t
      WHERE t.id = thread_id
        AND (
          ((SELECT actor_role FROM public.rls_ctx()) = 'traveler' AND t.user_id = (SELECT user_id FROM public.rls_ctx()))
          OR ((SELECT actor_role FROM public.rls_ctx()) = 'anonymous' AND t.user_id IS NULL AND t.visitor_session_hash = (SELECT visitor_session_hash FROM public.rls_ctx()))
        )
    )
  );
DROP POLICY IF EXISTS ai_messages_web_insert ON public.ai_messages;
CREATE POLICY ai_messages_web_insert ON public.ai_messages
  AS PERMISSIVE FOR INSERT TO app_web
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.ai_threads t
      WHERE t.id = thread_id
        AND (
          ((SELECT actor_role FROM public.rls_ctx()) = 'traveler' AND t.user_id = (SELECT user_id FROM public.rls_ctx()))
          OR ((SELECT actor_role FROM public.rls_ctx()) = 'anonymous' AND t.user_id IS NULL AND t.visitor_session_hash = (SELECT visitor_session_hash FROM public.rls_ctx()))
        )
    )
  );
DROP POLICY IF EXISTS ai_messages_web_update ON public.ai_messages;
CREATE POLICY ai_messages_web_update ON public.ai_messages
  AS PERMISSIVE FOR UPDATE TO app_web
  USING (
    EXISTS (
      SELECT 1 FROM public.ai_threads t
      WHERE t.id = thread_id
        AND (
          ((SELECT actor_role FROM public.rls_ctx()) = 'traveler' AND t.user_id = (SELECT user_id FROM public.rls_ctx()))
          OR ((SELECT actor_role FROM public.rls_ctx()) = 'anonymous' AND t.user_id IS NULL AND t.visitor_session_hash = (SELECT visitor_session_hash FROM public.rls_ctx()))
        )
    )
  )
  WITH CHECK (true);
DROP POLICY IF EXISTS ai_messages_staff_select ON public.ai_messages;
CREATE POLICY ai_messages_staff_select ON public.ai_messages
  AS PERMISSIVE FOR SELECT TO app_staff
  USING (
    (SELECT actor_role FROM public.rls_ctx()) = 'admin'
    OR (
      (SELECT actor_role FROM public.rls_ctx()) = 'cs'
      AND EXISTS (
        SELECT 1 FROM public.ai_escalations e
        WHERE e.thread_id = thread_id AND (e.assigned_cs_id = (SELECT user_id FROM public.rls_ctx()) OR e.status = 'OPEN'::public.ai_escalation_status)
      )
    )
  );
DROP POLICY IF EXISTS ai_messages_staff_admin_update ON public.ai_messages;
CREATE POLICY ai_messages_staff_admin_update ON public.ai_messages
  AS PERMISSIVE FOR UPDATE TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'admin')
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'admin');
DROP POLICY IF EXISTS ai_messages_worker_select ON public.ai_messages;
CREATE POLICY ai_messages_worker_select ON public.ai_messages
  AS PERMISSIVE FOR SELECT TO app_worker
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

-- ai_tool_audit_logs (append-only)
GRANT SELECT, INSERT ON public.ai_tool_audit_logs TO app_web, app_worker;
GRANT SELECT ON public.ai_tool_audit_logs TO app_staff;

DROP POLICY IF EXISTS ai_audit_web_select ON public.ai_tool_audit_logs;
CREATE POLICY ai_audit_web_select ON public.ai_tool_audit_logs
  AS PERMISSIVE FOR SELECT TO app_web
  USING (
    EXISTS (
      SELECT 1 FROM public.ai_threads t
      WHERE t.id = thread_id
        AND (
          ((SELECT actor_role FROM public.rls_ctx()) = 'traveler' AND t.user_id = (SELECT user_id FROM public.rls_ctx()))
          OR ((SELECT actor_role FROM public.rls_ctx()) = 'anonymous' AND t.user_id IS NULL AND t.visitor_session_hash = (SELECT visitor_session_hash FROM public.rls_ctx()))
        )
    )
  );
DROP POLICY IF EXISTS ai_audit_web_insert ON public.ai_tool_audit_logs;
CREATE POLICY ai_audit_web_insert ON public.ai_tool_audit_logs
  AS PERMISSIVE FOR INSERT TO app_web
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.ai_threads t
      WHERE t.id = thread_id
        AND (
          ((SELECT actor_role FROM public.rls_ctx()) = 'traveler' AND t.user_id = (SELECT user_id FROM public.rls_ctx()))
          OR ((SELECT actor_role FROM public.rls_ctx()) = 'anonymous' AND t.user_id IS NULL AND t.visitor_session_hash = (SELECT visitor_session_hash FROM public.rls_ctx()) AND approval_resolved_by_user_id IS NULL)
        )
    )
  );
DROP POLICY IF EXISTS ai_audit_staff_select ON public.ai_tool_audit_logs;
CREATE POLICY ai_audit_staff_select ON public.ai_tool_audit_logs
  AS PERMISSIVE FOR SELECT TO app_staff
  USING (
    (SELECT actor_role FROM public.rls_ctx()) = 'admin'
    OR (
      (SELECT actor_role FROM public.rls_ctx()) = 'cs'
      AND EXISTS (
        SELECT 1 FROM public.ai_escalations e
        WHERE e.thread_id = thread_id AND (e.assigned_cs_id = (SELECT user_id FROM public.rls_ctx()) OR e.status = 'OPEN'::public.ai_escalation_status)
      )
    )
  );
DROP POLICY IF EXISTS ai_audit_worker_select ON public.ai_tool_audit_logs;
CREATE POLICY ai_audit_worker_select ON public.ai_tool_audit_logs
  AS PERMISSIVE FOR SELECT TO app_worker USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');
DROP POLICY IF EXISTS ai_audit_worker_insert ON public.ai_tool_audit_logs;
CREATE POLICY ai_audit_worker_insert ON public.ai_tool_audit_logs
  AS PERMISSIVE FOR INSERT TO app_worker WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

-- ai_escalations
GRANT SELECT, INSERT (id, thread_id, user_id, category, summary_scrubbed) ON public.ai_escalations TO app_web;
GRANT SELECT, UPDATE (status, assigned_cs_id, resolved_at) ON public.ai_escalations TO app_staff;
GRANT SELECT ON public.ai_escalations TO app_worker;

DROP POLICY IF EXISTS ai_esc_web_select ON public.ai_escalations;
CREATE POLICY ai_esc_web_select ON public.ai_escalations
  AS PERMISSIVE FOR SELECT TO app_web
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'traveler' AND user_id = (SELECT user_id FROM public.rls_ctx()));
DROP POLICY IF EXISTS ai_esc_web_insert ON public.ai_escalations;
CREATE POLICY ai_esc_web_insert ON public.ai_escalations
  AS PERMISSIVE FOR INSERT TO app_web
  WITH CHECK (
    status = 'OPEN'::public.ai_escalation_status
    AND assigned_cs_id IS NULL
    AND resolved_at IS NULL
    AND (
      ((SELECT actor_role FROM public.rls_ctx()) = 'traveler' AND user_id = (SELECT user_id FROM public.rls_ctx()))
      OR ((SELECT actor_role FROM public.rls_ctx()) = 'anonymous' AND user_id IS NULL)
    )
    AND EXISTS (SELECT 1 FROM public.ai_threads t WHERE t.id = thread_id)
  );
DROP POLICY IF EXISTS ai_esc_staff_select ON public.ai_escalations;
CREATE POLICY ai_esc_staff_select ON public.ai_escalations
  AS PERMISSIVE FOR SELECT TO app_staff USING ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'admin'));
DROP POLICY IF EXISTS ai_esc_staff_update ON public.ai_escalations;
CREATE POLICY ai_esc_staff_update ON public.ai_escalations
  AS PERMISSIVE FOR UPDATE TO app_staff
  USING ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'admin'))
  WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'admin'));
DROP POLICY IF EXISTS ai_esc_worker_select ON public.ai_escalations;
CREATE POLICY ai_esc_worker_select ON public.ai_escalations
  AS PERMISSIVE FOR SELECT TO app_worker USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

-- ai_knowledge_chunks (P0 #1: ai_editorial_status = 'pending' | 'approved' | 'rejected')
ALTER TABLE public.ai_knowledge_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_knowledge_chunks FORCE ROW LEVEL SECURITY;

GRANT SELECT ON public.ai_knowledge_chunks TO app_web, app_staff;
GRANT INSERT, UPDATE ON public.ai_knowledge_chunks TO app_staff;
GRANT SELECT, INSERT, DELETE ON public.ai_knowledge_chunks TO app_worker;

-- Worker UPDATE columns: if 0009 editorial columns exist, grant them; else grant base columns
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'ai_knowledge_chunks' AND column_name = 'editorial_status'
  ) THEN
    GRANT UPDATE (
      title, content_text, embedding, embedding_status, embedding_model,
      embedding_attempts, last_embedding_error, editorial_status, content_sha256, updated_at
    ) ON public.ai_knowledge_chunks TO app_worker;

    -- Restrictive is_synthetic_fixture = false on ai_threads when 0009 column exists
    DROP POLICY IF EXISTS ai_threads_no_synthetic_fixture ON public.ai_threads;
    CREATE POLICY ai_threads_no_synthetic_fixture ON public.ai_threads
      AS RESTRICTIVE FOR ALL TO app_web, app_staff
      USING (is_synthetic_fixture = false);

    DROP POLICY IF EXISTS ai_chunks_web_select ON public.ai_knowledge_chunks;
    CREATE POLICY ai_chunks_web_select ON public.ai_knowledge_chunks
      AS PERMISSIVE FOR SELECT TO app_web
      USING (
        (SELECT actor_role FROM public.rls_ctx()) IS NOT NULL
        AND editorial_status = 'approved'::public.ai_editorial_status
        AND embedding_status = 'ready'::public.ai_embedding_status
        AND superseded_at IS NULL
      );

    DROP POLICY IF EXISTS ai_chunks_staff_select ON public.ai_knowledge_chunks;
    CREATE POLICY ai_chunks_staff_select ON public.ai_knowledge_chunks
      AS PERMISSIVE FOR SELECT TO app_staff
      USING ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'travel_ops', 'admin'));
    DROP POLICY IF EXISTS ai_chunks_staff_insert ON public.ai_knowledge_chunks;
    CREATE POLICY ai_chunks_staff_insert ON public.ai_knowledge_chunks
      AS PERMISSIVE FOR INSERT TO app_staff
      WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) IN ('travel_ops', 'admin') AND (SELECT user_id FROM public.rls_ctx()) IS NOT NULL);
    DROP POLICY IF EXISTS ai_chunks_staff_update ON public.ai_knowledge_chunks;
    CREATE POLICY ai_chunks_staff_update ON public.ai_knowledge_chunks
      AS PERMISSIVE FOR UPDATE TO app_staff
      USING ((SELECT actor_role FROM public.rls_ctx()) IN ('travel_ops', 'admin'))
      WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) IN ('travel_ops', 'admin') AND (SELECT user_id FROM public.rls_ctx()) IS NOT NULL);

    -- P0 #1: Worker restricted to 'pending' only (cannot touch 'approved' or 'rejected')
    DROP POLICY IF EXISTS ai_chunks_worker_select ON public.ai_knowledge_chunks;
    CREATE POLICY ai_chunks_worker_select ON public.ai_knowledge_chunks
      AS PERMISSIVE FOR SELECT TO app_worker
      USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

    DROP POLICY IF EXISTS ai_chunks_worker_insert ON public.ai_knowledge_chunks;
    CREATE POLICY ai_chunks_worker_insert ON public.ai_knowledge_chunks
      AS PERMISSIVE FOR INSERT TO app_worker
      WITH CHECK (
        (SELECT actor_role FROM public.rls_ctx()) = 'worker'
        AND editorial_status = 'pending'::public.ai_editorial_status
        AND content_verified_at IS NULL
      );

    DROP POLICY IF EXISTS ai_chunks_worker_update ON public.ai_knowledge_chunks;
    CREATE POLICY ai_chunks_worker_update ON public.ai_knowledge_chunks
      AS PERMISSIVE FOR UPDATE TO app_worker
      USING (
        (SELECT actor_role FROM public.rls_ctx()) = 'worker'
        AND editorial_status = 'pending'::public.ai_editorial_status
      )
      WITH CHECK (
        (SELECT actor_role FROM public.rls_ctx()) = 'worker'
        AND editorial_status = 'pending'::public.ai_editorial_status
        AND content_verified_at IS NULL
      );

    DROP POLICY IF EXISTS ai_chunks_worker_delete ON public.ai_knowledge_chunks;
    CREATE POLICY ai_chunks_worker_delete ON public.ai_knowledge_chunks
      AS PERMISSIVE FOR DELETE TO app_worker
      USING (
        (SELECT actor_role FROM public.rls_ctx()) = 'worker'
        AND editorial_status = 'pending'::public.ai_editorial_status
      );
  ELSE
    GRANT UPDATE (title, content_text, embedding, updated_at) ON public.ai_knowledge_chunks TO app_worker;
    DROP POLICY IF EXISTS ai_chunks_web_select ON public.ai_knowledge_chunks;
    CREATE POLICY ai_chunks_web_select ON public.ai_knowledge_chunks
      AS PERMISSIVE FOR SELECT TO app_web
      USING ((SELECT actor_role FROM public.rls_ctx()) IS NOT NULL);
    DROP POLICY IF EXISTS ai_chunks_staff_select ON public.ai_knowledge_chunks;
    CREATE POLICY ai_chunks_staff_select ON public.ai_knowledge_chunks
      AS PERMISSIVE FOR SELECT TO app_staff
      USING ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'travel_ops', 'admin'));
    DROP POLICY IF EXISTS ai_chunks_staff_insert ON public.ai_knowledge_chunks;
    CREATE POLICY ai_chunks_staff_insert ON public.ai_knowledge_chunks
      AS PERMISSIVE FOR INSERT TO app_staff
      WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) IN ('travel_ops', 'admin') AND (SELECT user_id FROM public.rls_ctx()) IS NOT NULL);
    DROP POLICY IF EXISTS ai_chunks_staff_update ON public.ai_knowledge_chunks;
    CREATE POLICY ai_chunks_staff_update ON public.ai_knowledge_chunks
      AS PERMISSIVE FOR UPDATE TO app_staff
      USING ((SELECT actor_role FROM public.rls_ctx()) IN ('travel_ops', 'admin'))
      WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) IN ('travel_ops', 'admin') AND (SELECT user_id FROM public.rls_ctx()) IS NOT NULL);
    DROP POLICY IF EXISTS ai_chunks_worker_select ON public.ai_knowledge_chunks;
    CREATE POLICY ai_chunks_worker_select ON public.ai_knowledge_chunks
      AS PERMISSIVE FOR SELECT TO app_worker
      USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');
    DROP POLICY IF EXISTS ai_chunks_worker_insert ON public.ai_knowledge_chunks;
    CREATE POLICY ai_chunks_worker_insert ON public.ai_knowledge_chunks
      AS PERMISSIVE FOR INSERT TO app_worker
      WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'worker');
    DROP POLICY IF EXISTS ai_chunks_worker_update ON public.ai_knowledge_chunks;
    CREATE POLICY ai_chunks_worker_update ON public.ai_knowledge_chunks
      AS PERMISSIVE FOR UPDATE TO app_worker
      USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker')
      WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) = 'worker');
    DROP POLICY IF EXISTS ai_chunks_worker_delete ON public.ai_knowledge_chunks;
    CREATE POLICY ai_chunks_worker_delete ON public.ai_knowledge_chunks
      AS PERMISSIVE FOR DELETE TO app_worker
      USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');
  END IF;
END
$$;

-- =============================================================================
-- 10. Planned v10.1 Tables (Guarded: executed when 0009 / 0010 tables exist)
-- =============================================================================
DO $$
BEGIN
  -- 10a. curated_route_corridors (P0 #1 + P0 #4)
  IF to_regclass('public.curated_route_corridors') IS NOT NULL THEN
    REVOKE ALL ON public.curated_route_corridors FROM PUBLIC, app_web, app_staff, app_worker, app_auth, app_boss;
    GRANT SELECT ON public.curated_route_corridors TO app_web;
    GRANT SELECT, INSERT, UPDATE ON public.curated_route_corridors TO app_staff;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.curated_route_corridors TO app_worker;

    ALTER TABLE public.curated_route_corridors ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.curated_route_corridors FORCE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS corridors_web_select ON public.curated_route_corridors;
    CREATE POLICY corridors_web_select ON public.curated_route_corridors
      AS PERMISSIVE FOR SELECT TO app_web
      USING (
        (SELECT actor_role FROM public.rls_ctx()) IS NOT NULL
        AND editorial_status = 'approved'::public.ai_editorial_status
        AND (expires_at IS NULL OR expires_at > pg_catalog.statement_timestamp())
      );

    DROP POLICY IF EXISTS corridors_staff_select ON public.curated_route_corridors;
    CREATE POLICY corridors_staff_select ON public.curated_route_corridors
      AS PERMISSIVE FOR SELECT TO app_staff
      USING ((SELECT actor_role FROM public.rls_ctx()) IN ('cs', 'travel_ops', 'admin'));

    DROP POLICY IF EXISTS corridors_staff_insert ON public.curated_route_corridors;
    CREATE POLICY corridors_staff_insert ON public.curated_route_corridors
      AS PERMISSIVE FOR INSERT TO app_staff
      WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) IN ('travel_ops', 'admin'));

    DROP POLICY IF EXISTS corridors_staff_update ON public.curated_route_corridors;
    CREATE POLICY corridors_staff_update ON public.curated_route_corridors
      AS PERMISSIVE FOR UPDATE TO app_staff
      USING ((SELECT actor_role FROM public.rls_ctx()) IN ('travel_ops', 'admin'))
      WITH CHECK ((SELECT actor_role FROM public.rls_ctx()) IN ('travel_ops', 'admin'));

    -- P0 #4: Separate valid single-command policies for app_worker
    -- P0 #1: Restricts worker to 'pending' (never 'approved' or 'rejected')
    DROP POLICY IF EXISTS corridors_worker_select ON public.curated_route_corridors;
    CREATE POLICY corridors_worker_select ON public.curated_route_corridors
      AS PERMISSIVE FOR SELECT TO app_worker
      USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

    DROP POLICY IF EXISTS corridors_worker_insert ON public.curated_route_corridors;
    CREATE POLICY corridors_worker_insert ON public.curated_route_corridors
      AS PERMISSIVE FOR INSERT TO app_worker
      WITH CHECK (
        (SELECT actor_role FROM public.rls_ctx()) = 'worker'
        AND editorial_status = 'pending'::public.ai_editorial_status
        AND verified_at IS NULL
      );

    DROP POLICY IF EXISTS corridors_worker_update ON public.curated_route_corridors;
    CREATE POLICY corridors_worker_update ON public.curated_route_corridors
      AS PERMISSIVE FOR UPDATE TO app_worker
      USING (
        (SELECT actor_role FROM public.rls_ctx()) = 'worker'
        AND editorial_status = 'pending'::public.ai_editorial_status
      )
      WITH CHECK (
        (SELECT actor_role FROM public.rls_ctx()) = 'worker'
        AND editorial_status = 'pending'::public.ai_editorial_status
        AND verified_at IS NULL
      );

    DROP POLICY IF EXISTS corridors_worker_delete ON public.curated_route_corridors;
    CREATE POLICY corridors_worker_delete ON public.curated_route_corridors
      AS PERMISSIVE FOR DELETE TO app_worker
      USING (
        (SELECT actor_role FROM public.rls_ctx()) = 'worker'
        AND editorial_status = 'pending'::public.ai_editorial_status
      );
  END IF;

  -- 10b. ai_approval_operations & ai_approval_attempts (app_web SELECT only; app_worker denied)
  IF to_regclass('public.ai_approval_operations') IS NOT NULL THEN
    REVOKE ALL ON public.ai_approval_operations FROM PUBLIC, app_web, app_staff, app_worker, app_auth, app_boss;
    GRANT SELECT ON public.ai_approval_operations TO app_web, app_staff;
    ALTER TABLE public.ai_approval_operations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.ai_approval_operations FORCE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS ai_approval_ops_web_select ON public.ai_approval_operations;
    CREATE POLICY ai_approval_ops_web_select ON public.ai_approval_operations
      AS PERMISSIVE FOR SELECT TO app_web
      USING ((SELECT actor_role FROM public.rls_ctx()) = 'traveler' AND user_id = (SELECT user_id FROM public.rls_ctx()));
    DROP POLICY IF EXISTS ai_approval_ops_staff_select ON public.ai_approval_operations;
    CREATE POLICY ai_approval_ops_staff_select ON public.ai_approval_operations
      AS PERMISSIVE FOR SELECT TO app_staff
      USING ((SELECT actor_role FROM public.rls_ctx()) = 'admin');
  END IF;

  IF to_regclass('public.ai_approval_attempts') IS NOT NULL THEN
    REVOKE ALL ON public.ai_approval_attempts FROM PUBLIC, app_web, app_staff, app_worker, app_auth, app_boss;
    GRANT SELECT ON public.ai_approval_attempts TO app_web, app_staff;
    ALTER TABLE public.ai_approval_attempts ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.ai_approval_attempts FORCE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS ai_approval_att_web_select ON public.ai_approval_attempts;
    CREATE POLICY ai_approval_att_web_select ON public.ai_approval_attempts
      AS PERMISSIVE FOR SELECT TO app_web
      USING (
        (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
        AND EXISTS (SELECT 1 FROM public.ai_approval_operations o WHERE o.id = approval_operation_id AND o.user_id = (SELECT user_id FROM public.rls_ctx()))
      );
    DROP POLICY IF EXISTS ai_approval_att_staff_select ON public.ai_approval_attempts;
    CREATE POLICY ai_approval_att_staff_select ON public.ai_approval_attempts
      AS PERMISSIVE FOR SELECT TO app_staff
      USING ((SELECT actor_role FROM public.rls_ctx()) = 'admin');
  END IF;
END
$$;

-- =============================================================================
-- 11. pgboss 12.40.0 Grants & RLS Policies (Guarded if pgboss schema exists)
-- =============================================================================
DO $$
BEGIN
  IF to_regclass('pgboss.job_common') IS NOT NULL AND to_regclass('pgboss.queue') IS NOT NULL THEN
    REVOKE ALL ON SCHEMA pgboss FROM PUBLIC;
    REVOKE ALL ON ALL TABLES IN SCHEMA pgboss FROM PUBLIC;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA pgboss FROM PUBLIC;

    GRANT USAGE ON SCHEMA pgboss TO app_web, app_staff, app_worker, app_boss;
    GRANT USAGE ON TYPE pgboss.job_state TO app_web, app_staff, app_worker, app_boss;
    GRANT SELECT ON pgboss.queue TO app_web, app_staff, app_worker;

    GRANT INSERT (
      id, name, data, priority, start_after, created_on, singleton_key, singleton_on,
      group_id, group_tier, expire_seconds, deletion_seconds, keep_until, retry_limit,
      retry_delay, retry_backoff, retry_delay_max, policy, dead_letter, heartbeat_seconds,
      blocked, blocking, pending_dependencies, trace_context
    ) ON pgboss.job_common TO app_web, app_staff, app_worker;
    GRANT SELECT (id) ON pgboss.job_common TO app_web, app_staff, app_worker;
    GRANT EXECUTE ON FUNCTION pgboss.job_now() TO app_web, app_staff, app_worker, app_boss;

    -- app_boss DML on pgboss tables/sequences/functions (without public.* or app_runtime access)
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO app_boss;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA pgboss TO app_boss;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pgboss TO app_boss;

    ALTER TABLE pgboss.queue ENABLE ROW LEVEL SECURITY;
    ALTER TABLE pgboss.queue FORCE ROW LEVEL SECURITY;
    ALTER TABLE pgboss.job_common ENABLE ROW LEVEL SECURITY;
    ALTER TABLE pgboss.job_common FORCE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS pgboss_queue_web_select ON pgboss.queue;
    CREATE POLICY pgboss_queue_web_select ON pgboss.queue
      AS PERMISSIVE FOR SELECT TO app_web
      USING (name = ANY(ARRAY[
        'booking.review-timeout', 'booking.payment-timeout',
        'voucher.generate-pdf', 'itinerary.generate-pdf',
        'notify.dispatch', 'settlement.complaint-window-elapsed', 'ai.rag-sync'
      ]::text[]));

    DROP POLICY IF EXISTS pgboss_queue_staff_select ON pgboss.queue;
    CREATE POLICY pgboss_queue_staff_select ON pgboss.queue
      AS PERMISSIVE FOR SELECT TO app_staff
      USING (name = ANY(ARRAY[
        'ai.rag-sync', 'settlement.complaint-window-elapsed', 'notify.dispatch'
      ]::text[]));

    DROP POLICY IF EXISTS pgboss_queue_worker_boss_select ON pgboss.queue;
    CREATE POLICY pgboss_queue_worker_boss_select ON pgboss.queue
      AS PERMISSIVE FOR SELECT TO app_worker, app_boss USING (true);
    DROP POLICY IF EXISTS pgboss_queue_boss_insert ON pgboss.queue;
    CREATE POLICY pgboss_queue_boss_insert ON pgboss.queue
      AS PERMISSIVE FOR INSERT TO app_boss WITH CHECK (true);
    DROP POLICY IF EXISTS pgboss_queue_boss_update ON pgboss.queue;
    CREATE POLICY pgboss_queue_boss_update ON pgboss.queue
      AS PERMISSIVE FOR UPDATE TO app_boss USING (true) WITH CHECK (true);
    DROP POLICY IF EXISTS pgboss_queue_boss_delete ON pgboss.queue;
    CREATE POLICY pgboss_queue_boss_delete ON pgboss.queue
      AS PERMISSIVE FOR DELETE TO app_boss USING (true);

    DROP POLICY IF EXISTS pgboss_job_web_select ON pgboss.job_common;
    CREATE POLICY pgboss_job_web_select ON pgboss.job_common
      AS PERMISSIVE FOR SELECT TO app_web
      USING (name = ANY(ARRAY[
        'booking.review-timeout', 'booking.payment-timeout',
        'voucher.generate-pdf', 'itinerary.generate-pdf',
        'notify.dispatch', 'settlement.complaint-window-elapsed', 'ai.rag-sync'
      ]::text[]));

    DROP POLICY IF EXISTS pgboss_job_web_insert ON pgboss.job_common;
    CREATE POLICY pgboss_job_web_insert ON pgboss.job_common
      AS PERMISSIVE FOR INSERT TO app_web
      WITH CHECK (
        state = 'created'::pgboss.job_state
        AND name = ANY(ARRAY[
          'booking.review-timeout', 'booking.payment-timeout',
          'voucher.generate-pdf', 'itinerary.generate-pdf',
          'notify.dispatch', 'settlement.complaint-window-elapsed', 'ai.rag-sync'
        ]::text[])
      );

    DROP POLICY IF EXISTS pgboss_job_staff_select ON pgboss.job_common;
    CREATE POLICY pgboss_job_staff_select ON pgboss.job_common
      AS PERMISSIVE FOR SELECT TO app_staff
      USING (name = ANY(ARRAY['ai.rag-sync', 'settlement.complaint-window-elapsed', 'notify.dispatch']::text[]));

    DROP POLICY IF EXISTS pgboss_job_staff_insert ON pgboss.job_common;
    CREATE POLICY pgboss_job_staff_insert ON pgboss.job_common
      AS PERMISSIVE FOR INSERT TO app_staff
      WITH CHECK (
        state = 'created'::pgboss.job_state
        AND name = ANY(ARRAY['ai.rag-sync', 'settlement.complaint-window-elapsed', 'notify.dispatch']::text[])
      );

    DROP POLICY IF EXISTS pgboss_job_worker_select ON pgboss.job_common;
    CREATE POLICY pgboss_job_worker_select ON pgboss.job_common
      AS PERMISSIVE FOR SELECT TO app_worker
      USING ((SELECT actor_role FROM public.rls_ctx()) = 'worker');

    DROP POLICY IF EXISTS pgboss_job_worker_insert ON pgboss.job_common;
    CREATE POLICY pgboss_job_worker_insert ON pgboss.job_common
      AS PERMISSIVE FOR INSERT TO app_worker
      WITH CHECK (
        (SELECT actor_role FROM public.rls_ctx()) = 'worker'
        AND state = 'created'::pgboss.job_state
      );

    DROP POLICY IF EXISTS pgboss_job_boss_select ON pgboss.job_common;
    CREATE POLICY pgboss_job_boss_select ON pgboss.job_common
      AS PERMISSIVE FOR SELECT TO app_boss USING (true);
    DROP POLICY IF EXISTS pgboss_job_boss_insert ON pgboss.job_common;
    CREATE POLICY pgboss_job_boss_insert ON pgboss.job_common
      AS PERMISSIVE FOR INSERT TO app_boss WITH CHECK (true);
    DROP POLICY IF EXISTS pgboss_job_boss_update ON pgboss.job_common;
    CREATE POLICY pgboss_job_boss_update ON pgboss.job_common
      AS PERMISSIVE FOR UPDATE TO app_boss USING (true) WITH CHECK (true);
    DROP POLICY IF EXISTS pgboss_job_boss_delete ON pgboss.job_common;
    CREATE POLICY pgboss_job_boss_delete ON pgboss.job_common
      AS PERMISSIVE FOR DELETE TO app_boss USING (true);
  END IF;
END
$$;

COMMIT;
