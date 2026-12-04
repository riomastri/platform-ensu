-- Rollback for 0010_doku_checkout_definer.up.sql
BEGIN;

DROP FUNCTION IF EXISTS public.prepare_doku_booking_checkout(uuid, uuid, text, timestamptz);
DROP FUNCTION IF EXISTS public.persist_doku_checkout_response(uuid, text, timestamptz);
DROP FUNCTION IF EXISTS public.compensate_definitive_doku_failure(uuid, uuid);

DROP POLICY IF EXISTS bookings_doku_checkout_definer_select ON public.bookings;
DROP POLICY IF EXISTS bookings_doku_checkout_definer_update ON public.bookings;
DROP POLICY IF EXISTS payments_doku_checkout_definer_select ON public.payments;
DROP POLICY IF EXISTS payments_doku_checkout_definer_insert ON public.payments;
DROP POLICY IF EXISTS payments_doku_checkout_definer_update ON public.payments;
DROP POLICY IF EXISTS it_orders_doku_checkout_definer_select ON public.itinerary_orders;
DROP POLICY IF EXISTS it_orders_doku_checkout_definer_update ON public.itinerary_orders;
DROP POLICY IF EXISTS payment_fee_configs_doku_checkout_definer_select ON public.payment_fee_configs;

REVOKE ALL ON public.bookings, public.payments, public.itinerary_orders, public.payment_fee_configs
  FROM doku_checkout_definer;
REVOKE EXECUTE ON FUNCTION public.rls_ctx() FROM doku_checkout_definer;
REVOKE USAGE ON TYPE
  public.booking_status,
  public.operator_tier,
  public.payment_provider,
  public.payment_reconciliation_status,
  public.split_settlement_status,
  public.itinerary_credit_status,
  public.itinerary_order_status
FROM doku_checkout_definer;
REVOKE USAGE ON SCHEMA public FROM doku_checkout_definer;

COMMIT;
