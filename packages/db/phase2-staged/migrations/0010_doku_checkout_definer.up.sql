-- =============================================================================
-- STAGED (NOT JOURNALED) PRODUCTION MIGRATION: DOKU checkout SECURITY DEFINER
-- =============================================================================
-- Status: staged for the Phase 2 RLS trust-boundary cutover. NOT registered in
-- packages/db/drizzle/meta/_journal.json on purpose: it depends on objects that
-- exist in NO journaled migration yet (public.rls_ctx(), app_web, app_migrator,
-- doku_checkout_definer). Sequence it after 0009_suppliers_settlement_isolation.
--
-- Prerequisite role (created by 01-bootstrap-and-runtime-config.sql):
--   doku_checkout_definer  NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
--
-- Functions created (owned by doku_checkout_definer, EXECUTE granted to app_web only):
--   1. public.prepare_doku_booking_checkout(uuid, uuid, text, timestamptz)
--   2. public.persist_doku_checkout_response(uuid, text, timestamptz)
--   3. public.compensate_definitive_doku_failure(uuid, uuid)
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
    'app_web','app_migrator','doku_checkout_definer'
  ]) AS x LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = r.role_name) THEN
      RAISE EXCEPTION 'PREREQ: role % is missing', r.role_name;
    END IF;
  END LOOP;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = 'doku_checkout_definer'
      AND (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit)
  ) THEN
    RAISE EXCEPTION 'PREREQ: doku_checkout_definer must be NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_auth_members m
    JOIN pg_catalog.pg_roles r2 ON r2.oid = m.member
    WHERE r2.rolname = 'doku_checkout_definer'
  ) THEN
    RAISE EXCEPTION 'PREREQ: doku_checkout_definer must not be a member of any role';
  END IF;
END
$$;

-- 1. Least-privilege grants & FORCE-RLS policies for doku_checkout_definer ----
GRANT USAGE ON SCHEMA public TO doku_checkout_definer;
GRANT USAGE ON TYPE
  public.booking_status,
  public.operator_tier,
  public.payment_provider,
  public.payment_reconciliation_status,
  public.split_settlement_status,
  public.itinerary_credit_status,
  public.itinerary_order_status
TO doku_checkout_definer;
GRANT EXECUTE ON FUNCTION public.rls_ctx() TO doku_checkout_definer;

REVOKE ALL ON public.bookings, public.payments, public.itinerary_orders, public.payment_fee_configs
  FROM doku_checkout_definer;

GRANT SELECT (
  id, user_id, booking_status, operator_tier,
  gross_total_idr, pdf_credit_applied_idr, net_payable_idr,
  platform_commission_idr, supplier_net_idr, affiliate_commission_idr
) ON public.bookings TO doku_checkout_definer;
GRANT UPDATE (pdf_credit_applied_idr, net_payable_idr) ON public.bookings TO doku_checkout_definer;

GRANT SELECT (
  id, booking_id, itinerary_order_id, provider, payment_channel,
  gateway_reference, idempotency_key, split_settlement_status,
  expected_idr, payment_reconciliation_status, payment_status,
  checkout_url, checkout_expires_at
) ON public.payments TO doku_checkout_definer;
GRANT INSERT (
  id, booking_id, provider, payment_channel,
  gateway_reference, idempotency_key, split_settlement_status,
  expected_idr, payment_reconciliation_status, payment_status
) ON public.payments TO doku_checkout_definer;
GRANT UPDATE (
  payment_status, payment_reconciliation_status,
  checkout_url, checkout_expires_at
) ON public.payments TO doku_checkout_definer;

GRANT SELECT (id, user_id, order_status, credit_status, credited_to_booking_id)
  ON public.itinerary_orders TO doku_checkout_definer;
GRANT UPDATE (credit_status, credited_to_booking_id)
  ON public.itinerary_orders TO doku_checkout_definer;

GRANT SELECT (
  is_enabled_on_checkout, is_rate_confirmed,
  mdr_pct_bps, fixed_fee_idr, vat_on_fee_bps
) ON public.payment_fee_configs TO doku_checkout_definer;

-- bookings policies for doku_checkout_definer
DROP POLICY IF EXISTS bookings_doku_checkout_definer_select ON public.bookings;
CREATE POLICY bookings_doku_checkout_definer_select ON public.bookings
  AS PERMISSIVE FOR SELECT TO doku_checkout_definer
  USING (
    (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
    AND user_id = (SELECT user_id FROM public.rls_ctx())
  );

DROP POLICY IF EXISTS bookings_doku_checkout_definer_update ON public.bookings;
CREATE POLICY bookings_doku_checkout_definer_update ON public.bookings
  AS PERMISSIVE FOR UPDATE TO doku_checkout_definer
  USING (
    (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
    AND user_id = (SELECT user_id FROM public.rls_ctx())
    AND booking_status = 'AWAITING_PAYMENT'::public.booking_status
  )
  WITH CHECK (
    (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
    AND user_id = (SELECT user_id FROM public.rls_ctx())
    AND booking_status = 'AWAITING_PAYMENT'::public.booking_status
  );

-- payments policies for doku_checkout_definer
DROP POLICY IF EXISTS payments_doku_checkout_definer_select ON public.payments;
CREATE POLICY payments_doku_checkout_definer_select ON public.payments
  AS PERMISSIVE FOR SELECT TO doku_checkout_definer
  USING (
    (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
    AND (
      EXISTS (
        SELECT 1 FROM public.bookings b
        WHERE b.id = booking_id AND b.user_id = (SELECT user_id FROM public.rls_ctx())
      )
      OR EXISTS (
        SELECT 1 FROM public.itinerary_orders io
        WHERE io.id = itinerary_order_id AND io.user_id = (SELECT user_id FROM public.rls_ctx())
      )
    )
  );

DROP POLICY IF EXISTS payments_doku_checkout_definer_insert ON public.payments;
CREATE POLICY payments_doku_checkout_definer_insert ON public.payments
  AS PERMISSIVE FOR INSERT TO doku_checkout_definer
  WITH CHECK (
    (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
    AND provider = 'doku'::public.payment_provider
    AND payment_reconciliation_status = 'PENDING'::public.payment_reconciliation_status
    AND payment_status = 'CREATING_SESSION'
    AND booking_id IS NOT NULL
    AND itinerary_order_id IS NULL
    AND EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.id = booking_id
        AND b.user_id = (SELECT user_id FROM public.rls_ctx())
        AND b.booking_status = 'AWAITING_PAYMENT'::public.booking_status
        AND b.net_payable_idr = expected_idr
    )
  );

DROP POLICY IF EXISTS payments_doku_checkout_definer_update ON public.payments;
CREATE POLICY payments_doku_checkout_definer_update ON public.payments
  AS PERMISSIVE FOR UPDATE TO doku_checkout_definer
  USING (
    (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
    AND provider = 'doku'::public.payment_provider
    AND (
      EXISTS (
        SELECT 1 FROM public.bookings b
        WHERE b.id = booking_id AND b.user_id = (SELECT user_id FROM public.rls_ctx())
      )
      OR EXISTS (
        SELECT 1 FROM public.itinerary_orders io
        WHERE io.id = itinerary_order_id AND io.user_id = (SELECT user_id FROM public.rls_ctx())
      )
    )
  )
  WITH CHECK (
    (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
    AND provider = 'doku'::public.payment_provider
    AND payment_reconciliation_status IN (
      'PENDING'::public.payment_reconciliation_status,
      'REJECTED'::public.payment_reconciliation_status,
      'MATCHED'::public.payment_reconciliation_status,
      'MANUAL_REVIEW'::public.payment_reconciliation_status
    )
  );

-- itinerary_orders policies for doku_checkout_definer
DROP POLICY IF EXISTS it_orders_doku_checkout_definer_select ON public.itinerary_orders;
CREATE POLICY it_orders_doku_checkout_definer_select ON public.itinerary_orders
  AS PERMISSIVE FOR SELECT TO doku_checkout_definer
  USING (
    (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
    AND user_id = (SELECT user_id FROM public.rls_ctx())
  );

DROP POLICY IF EXISTS it_orders_doku_checkout_definer_update ON public.itinerary_orders;
CREATE POLICY it_orders_doku_checkout_definer_update ON public.itinerary_orders
  AS PERMISSIVE FOR UPDATE TO doku_checkout_definer
  USING (
    (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
    AND user_id = (SELECT user_id FROM public.rls_ctx())
  )
  WITH CHECK (
    (SELECT actor_role FROM public.rls_ctx()) = 'traveler'
    AND user_id = (SELECT user_id FROM public.rls_ctx())
  );

-- payment_fee_configs policy for doku_checkout_definer
DROP POLICY IF EXISTS payment_fee_configs_doku_checkout_definer_select ON public.payment_fee_configs;
CREATE POLICY payment_fee_configs_doku_checkout_definer_select ON public.payment_fee_configs
  AS PERMISSIVE FOR SELECT TO doku_checkout_definer
  USING ((SELECT actor_role FROM public.rls_ctx()) = 'traveler');

-- 2. SECURITY DEFINER functions (created via 02-style ownership transfer) ---
GRANT CREATE ON SCHEMA public TO doku_checkout_definer;
GRANT doku_checkout_definer TO app_migrator WITH INHERIT FALSE, SET TRUE;

DROP FUNCTION IF EXISTS public.prepare_doku_booking_checkout(uuid, uuid, text, timestamptz);
DROP FUNCTION IF EXISTS public.persist_doku_checkout_response(uuid, text, timestamptz);
DROP FUNCTION IF EXISTS public.compensate_definitive_doku_failure(uuid, uuid);

SET LOCAL ROLE app_migrator;

CREATE FUNCTION public.prepare_doku_booking_checkout(
  p_booking_id                uuid,
  p_apply_itinerary_order_id  uuid DEFAULT NULL,
  p_payment_channel           text DEFAULT 'CREDIT_CARD,QRIS,VIRTUAL_ACCOUNT,EWALLET',
  p_now                       timestamptz DEFAULT pg_catalog.statement_timestamp()
)
RETURNS TABLE (
  mode                  text,
  payment_id            uuid,
  gateway_reference     text,
  idempotency_key       text,
  net_payable_idr       bigint,
  existing_checkout_url text,
  checkout_url          text,
  operator_tier         text,
  supplier_net_idr      bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_actor_role          text;
  v_user_id             text;
  v_payment_count       integer := 0;
  v_booking             record;
  v_blocking            record;
  v_reserved_order      record;
  v_order               record;
  v_fee                 record;
  v_has_enabled_fee     boolean := false;
  v_has_unconfirmed_fee boolean := false;
  v_worst_cost          bigint := 0;
  v_effective_cost      bigint := 0;
  v_cap                 bigint := 0;
  v_pdf_credit          bigint := 0;
  v_net_payable         bigint := 0;
  v_new_payment_id      uuid;
  v_new_gateway_ref     text;
  v_new_idemp_key       text;
  v_split_status        public.split_settlement_status;
BEGIN
  SELECT ctx.actor_role, ctx.user_id
    INTO v_actor_role, v_user_id
    FROM public.rls_ctx() AS ctx;

  IF v_actor_role IS DISTINCT FROM 'traveler' OR v_user_id IS NULL OR v_user_id = '' THEN
    RAISE EXCEPTION 'CHECKOUT_UNAUTHORIZED: Valid traveler signed context required.'
      USING ERRCODE = '42501';
  END IF;

  p_now := COALESCE(p_now, pg_catalog.statement_timestamp());

  -- Lock existing payment rows FIRST (before booking row) to match
  -- finalizeBookingPaymentTx lock order: payments -> bookings -> itinerary_orders.
  SELECT count(*) INTO v_payment_count
  FROM (
    SELECT p.id
    FROM public.payments AS p
    WHERE p.booking_id = p_booking_id
    ORDER BY p.id
    FOR UPDATE
  ) AS locked_p;

  SELECT
    b.id,
    b.booking_status,
    b.operator_tier,
    b.gross_total_idr,
    b.pdf_credit_applied_idr,
    b.net_payable_idr,
    b.platform_commission_idr,
    b.supplier_net_idr,
    b.affiliate_commission_idr
  INTO v_booking
  FROM public.bookings AS b
  WHERE b.id = p_booking_id
    AND b.user_id = v_user_id
  FOR UPDATE
  LIMIT 1;

  IF NOT FOUND OR v_booking.booking_status <> 'AWAITING_PAYMENT'::public.booking_status THEN
    RAISE EXCEPTION 'CHECKOUT_ELIGIBILITY: Booking is not awaiting payment.'
      USING ERRCODE = 'P0001';
  END IF;

  -- Recheck payments after acquiring booking lock if none were visible before.
  IF v_payment_count = 0 THEN
    PERFORM p.id
    FROM public.payments AS p
    WHERE p.booking_id = v_booking.id
    ORDER BY p.id
    FOR UPDATE;
  END IF;

  SELECT
    p.id,
    p.provider,
    p.gateway_reference,
    p.idempotency_key,
    p.expected_idr,
    p.payment_reconciliation_status,
    p.payment_status,
    p.checkout_url,
    p.checkout_expires_at
  INTO v_blocking
  FROM public.payments AS p
  WHERE p.booking_id = v_booking.id
    AND NOT (
      p.payment_reconciliation_status = 'REJECTED'::public.payment_reconciliation_status
      AND p.payment_status = 'FAILED'
    )
  ORDER BY p.id
  LIMIT 1;

  IF FOUND THEN
    IF v_blocking.provider <> 'doku'::public.payment_provider THEN
      RAISE EXCEPTION 'CHECKOUT_CONFLICT: An active payment with another provider already exists for this booking.'
        USING ERRCODE = 'P0002';
    END IF;

    IF v_blocking.payment_reconciliation_status = 'MATCHED'::public.payment_reconciliation_status THEN
      RAISE EXCEPTION 'CHECKOUT_CONFLICT: Payment for this booking has already been matched.'
        USING ERRCODE = 'P0002';
    END IF;

    IF v_blocking.payment_reconciliation_status = 'MANUAL_REVIEW'::public.payment_reconciliation_status THEN
      RAISE EXCEPTION 'CHECKOUT_CONFLICT: Payment for this booking is under manual review.'
        USING ERRCODE = 'P0002';
    END IF;

    IF v_blocking.payment_reconciliation_status = 'REJECTED'::public.payment_reconciliation_status THEN
      RAISE EXCEPTION 'CHECKOUT_CONFLICT: A previous payment attempt is expired or closed and blocks new checkout.'
        USING ERRCODE = 'P0002';
    END IF;

    SELECT io.id
      INTO v_reserved_order
      FROM public.itinerary_orders AS io
     WHERE io.credited_to_booking_id = v_booking.id
       AND io.credit_status = 'RESERVED'::public.itinerary_credit_status
     LIMIT 1;

    IF FOUND OR v_booking.pdf_credit_applied_idr > 0 THEN
      IF p_apply_itinerary_order_id IS NULL
         OR (v_reserved_order.id IS NOT NULL AND p_apply_itinerary_order_id <> v_reserved_order.id) THEN
        RAISE EXCEPTION 'CHECKOUT_CONFLICT: Existing checkout attempt already has a different itinerary credit applied.'
          USING ERRCODE = 'P0002';
      END IF;
    ELSIF p_apply_itinerary_order_id IS NOT NULL THEN
      RAISE EXCEPTION 'CHECKOUT_CONFLICT: Existing checkout attempt was created without itinerary credit.'
        USING ERRCODE = 'P0002';
    END IF;

    IF v_blocking.checkout_url IS NOT NULL
       AND (v_blocking.checkout_expires_at IS NULL OR v_blocking.checkout_expires_at > p_now) THEN
      RETURN QUERY SELECT
        'REUSE_URL'::text,
        v_blocking.id,
        NULL::text,
        NULL::text,
        NULL::bigint,
        NULL::text,
        v_blocking.checkout_url,
        NULL::text,
        NULL::bigint;
      RETURN;
    END IF;

    IF v_blocking.gateway_reference IS NULL THEN
      RAISE EXCEPTION 'CHECKOUT_CONFLICT: Existing pending DOKU payment is missing gateway reference.'
        USING ERRCODE = 'P0002';
    END IF;

    RETURN QUERY SELECT
      'CALL_DOKU'::text,
      v_blocking.id,
      v_blocking.gateway_reference,
      v_blocking.idempotency_key,
      v_blocking.expected_idr,
      v_blocking.checkout_url,
      NULL::text,
      v_booking.operator_tier::text,
      v_booking.supplier_net_idr;
    RETURN;
  END IF;

  -- No blocking payment exists: create a brand-new attempt.
  v_pdf_credit := v_booking.pdf_credit_applied_idr;

  IF p_apply_itinerary_order_id IS NOT NULL AND v_booking.gross_total_idr >= 2500000 THEN
    IF v_booking.operator_tier = '1P'::public.operator_tier THEN
      v_cap := v_booking.gross_total_idr;
    ELSE
      FOR v_fee IN
        SELECT
          fc.is_rate_confirmed,
          fc.mdr_pct_bps,
          fc.fixed_fee_idr,
          fc.vat_on_fee_bps
        FROM public.payment_fee_configs AS fc
        WHERE fc.is_enabled_on_checkout = true
      LOOP
        v_has_enabled_fee := true;
        IF NOT v_fee.is_rate_confirmed THEN
          v_has_unconfirmed_fee := true;
          EXIT;
        END IF;
        v_effective_cost := pg_catalog.ceil(
          (
            (v_booking.gross_total_idr::numeric * v_fee.mdr_pct_bps + v_fee.fixed_fee_idr::numeric * 10000)
            * (10000 + v_fee.vat_on_fee_bps)
          ) / 100000000.0
        )::bigint;
        IF v_effective_cost > v_worst_cost THEN
          v_worst_cost := v_effective_cost;
        END IF;
      END LOOP;

      IF NOT v_has_enabled_fee OR v_has_unconfirmed_fee THEN
        v_cap := 0;
      ELSE
        v_cap := GREATEST(
          0::bigint,
          v_booking.platform_commission_idr - v_worst_cost - COALESCE(v_booking.affiliate_commission_idr, 0)
        );
      END IF;
    END IF;

    IF v_cap > 0 THEN
      SELECT io.id, io.credit_status, io.order_status
        INTO v_order
        FROM public.itinerary_orders AS io
       WHERE io.id = p_apply_itinerary_order_id
         AND io.user_id = v_user_id
       FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'ITINERARY_CREDIT_ERROR: Itinerary order not found for user.'
          USING ERRCODE = 'P0003';
      END IF;

      IF v_order.credit_status <> 'UNREDEEMED'::public.itinerary_credit_status THEN
        RAISE EXCEPTION 'ITINERARY_CREDIT_ERROR: Itinerary credit is already %.', v_order.credit_status
          USING ERRCODE = 'P0003';
      END IF;

      IF v_order.order_status NOT IN (
        'PAID'::public.itinerary_order_status,
        'PDF_READY'::public.itinerary_order_status
      ) THEN
        RAISE EXCEPTION 'ITINERARY_CREDIT_ERROR: Itinerary order status % is not eligible for redemption.', v_order.order_status
          USING ERRCODE = 'P0003';
      END IF;

      UPDATE public.itinerary_orders
         SET credit_status = 'RESERVED'::public.itinerary_credit_status,
             credited_to_booking_id = v_booking.id
       WHERE id = v_order.id;

      v_pdf_credit := LEAST(210000::bigint, v_cap);
      v_net_payable := GREATEST(0::bigint, v_booking.gross_total_idr - v_pdf_credit);

      UPDATE public.bookings
         SET pdf_credit_applied_idr = v_pdf_credit,
             net_payable_idr = v_net_payable
       WHERE id = v_booking.id;
    END IF;
  END IF;

  v_net_payable := GREATEST(0::bigint, v_booking.gross_total_idr - v_pdf_credit);
  v_new_payment_id := pg_catalog.gen_random_uuid();
  v_new_gateway_ref := 'DOKU-' || v_new_payment_id::text;
  v_new_idemp_key := 'doku-chk:' || v_new_payment_id::text;
  v_split_status := CASE
    WHEN v_booking.operator_tier = '3P'::public.operator_tier
      THEN 'PENDING_CONFIG'::public.split_settlement_status
    ELSE 'NOT_APPLICABLE'::public.split_settlement_status
  END;

  INSERT INTO public.payments (
    id,
    booking_id,
    provider,
    payment_channel,
    gateway_reference,
    idempotency_key,
    split_settlement_status,
    expected_idr,
    payment_reconciliation_status,
    payment_status
  ) VALUES (
    v_new_payment_id,
    v_booking.id,
    'doku'::public.payment_provider,
    p_payment_channel,
    v_new_gateway_ref,
    v_new_idemp_key,
    v_split_status,
    v_net_payable,
    'PENDING'::public.payment_reconciliation_status,
    'CREATING_SESSION'
  );

  RETURN QUERY SELECT
    'CALL_DOKU'::text,
    v_new_payment_id,
    v_new_gateway_ref,
    v_new_idemp_key,
    v_net_payable,
    NULL::text,
    NULL::text,
    v_booking.operator_tier::text,
    v_booking.supplier_net_idr;
END;
$$;

CREATE FUNCTION public.persist_doku_checkout_response(
  p_payment_id          uuid,
  p_checkout_url        text,
  p_checkout_expires_at timestamptz DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_actor_role text;
  v_user_id    text;
  v_locked     record;
BEGIN
  SELECT ctx.actor_role, ctx.user_id
    INTO v_actor_role, v_user_id
    FROM public.rls_ctx() AS ctx;

  IF v_actor_role IS DISTINCT FROM 'traveler' OR v_user_id IS NULL OR v_user_id = '' THEN
    RAISE EXCEPTION 'CHECKOUT_UNAUTHORIZED: Valid traveler signed context required.'
      USING ERRCODE = '42501';
  END IF;

  IF p_checkout_url IS NULL OR pg_catalog.btrim(p_checkout_url) = '' THEN
    RAISE EXCEPTION 'CHECKOUT_INVALID_INPUT: checkout_url is required.'
      USING ERRCODE = '22023';
  END IF;

  SELECT
    p.id,
    p.payment_reconciliation_status,
    p.payment_status,
    p.checkout_url,
    p.checkout_expires_at
  INTO v_locked
  FROM public.payments AS p
  WHERE p.id = p_payment_id
    AND p.provider = 'doku'::public.payment_provider
    AND (
      EXISTS (
        SELECT 1 FROM public.bookings AS b
        WHERE b.id = p.booking_id AND b.user_id = v_user_id
      )
      OR EXISTS (
        SELECT 1 FROM public.itinerary_orders AS io
        WHERE io.id = p.itinerary_order_id AND io.user_id = v_user_id
      )
    )
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHECKOUT_NOT_FOUND: DOKU payment not found for traveler.'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_locked.payment_reconciliation_status = 'PENDING'::public.payment_reconciliation_status THEN
    UPDATE public.payments
       SET payment_status = CASE
             WHEN v_locked.payment_status = 'CREATING_SESSION' THEN 'INITIATED'
             ELSE v_locked.payment_status
           END,
           checkout_url = p_checkout_url,
           checkout_expires_at = COALESCE(p_checkout_expires_at, v_locked.checkout_expires_at)
     WHERE id = v_locked.id;
    RETURN;
  END IF;

  IF v_locked.checkout_url IS NULL THEN
    UPDATE public.payments
       SET checkout_url = p_checkout_url,
           checkout_expires_at = CASE
             WHEN p_checkout_expires_at IS NOT NULL AND v_locked.checkout_expires_at IS NULL
               THEN p_checkout_expires_at
             ELSE v_locked.checkout_expires_at
           END
     WHERE id = v_locked.id;
  END IF;
END;
$$;

CREATE FUNCTION public.compensate_definitive_doku_failure(
  p_payment_id uuid,
  p_booking_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_actor_role text;
  v_user_id    text;
  v_payment    record;
  v_booking    record;
  v_order      record;
BEGIN
  SELECT ctx.actor_role, ctx.user_id
    INTO v_actor_role, v_user_id
    FROM public.rls_ctx() AS ctx;

  IF v_actor_role IS DISTINCT FROM 'traveler' OR v_user_id IS NULL OR v_user_id = '' THEN
    RAISE EXCEPTION 'CHECKOUT_UNAUTHORIZED: Valid traveler signed context required.'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.id, p.provider, p.booking_id, p.payment_reconciliation_status, p.payment_status
    INTO v_payment
    FROM public.payments AS p
   WHERE p.id = p_payment_id
   FOR UPDATE;

  IF NOT FOUND
     OR v_payment.provider <> 'doku'::public.payment_provider
     OR v_payment.booking_id IS DISTINCT FROM p_booking_id
     OR v_payment.payment_reconciliation_status <> 'PENDING'::public.payment_reconciliation_status
     OR v_payment.payment_status <> 'CREATING_SESSION' THEN
    RETURN false;
  END IF;

  SELECT b.id, b.booking_status, b.gross_total_idr
    INTO v_booking
    FROM public.bookings AS b
   WHERE b.id = p_booking_id
     AND b.user_id = v_user_id
   FOR UPDATE;

  IF NOT FOUND OR v_booking.booking_status <> 'AWAITING_PAYMENT'::public.booking_status THEN
    RETURN false;
  END IF;

  UPDATE public.payments
     SET payment_reconciliation_status = 'REJECTED'::public.payment_reconciliation_status,
         payment_status = 'FAILED'
   WHERE id = v_payment.id
     AND payment_reconciliation_status = 'PENDING'::public.payment_reconciliation_status;

  SELECT io.id, io.credit_status
    INTO v_order
    FROM public.itinerary_orders AS io
   WHERE io.credited_to_booking_id = v_booking.id
   FOR UPDATE;

  IF FOUND AND v_order.credit_status = 'RESERVED'::public.itinerary_credit_status THEN
    UPDATE public.itinerary_orders
       SET credit_status = 'UNREDEEMED'::public.itinerary_credit_status,
           credited_to_booking_id = NULL
     WHERE id = v_order.id;

    UPDATE public.bookings
       SET pdf_credit_applied_idr = 0,
           net_payable_idr = v_booking.gross_total_idr
     WHERE id = v_booking.id;
  END IF;

  RETURN true;
END;
$$;

ALTER FUNCTION public.prepare_doku_booking_checkout(uuid, uuid, text, timestamptz)
  OWNER TO doku_checkout_definer;
ALTER FUNCTION public.persist_doku_checkout_response(uuid, text, timestamptz)
  OWNER TO doku_checkout_definer;
ALTER FUNCTION public.compensate_definitive_doku_failure(uuid, uuid)
  OWNER TO doku_checkout_definer;

RESET ROLE;

-- 3. Immediately revoke temporary privileges & restrict EXECUTE to app_web ---
REVOKE CREATE ON SCHEMA public FROM doku_checkout_definer;
REVOKE doku_checkout_definer FROM app_migrator;

REVOKE ALL ON FUNCTION public.prepare_doku_booking_checkout(uuid, uuid, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.persist_doku_checkout_response(uuid, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.compensate_definitive_doku_failure(uuid, uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.prepare_doku_booking_checkout(uuid, uuid, text, timestamptz) TO app_web;
GRANT EXECUTE ON FUNCTION public.persist_doku_checkout_response(uuid, text, timestamptz) TO app_web;
GRANT EXECUTE ON FUNCTION public.compensate_definitive_doku_failure(uuid, uuid) TO app_web;

COMMIT;
