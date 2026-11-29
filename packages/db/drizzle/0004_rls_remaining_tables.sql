-- Custom migration: expand FORCE ROW LEVEL SECURITY to remaining user/PII/AI/affiliate/rate-limit tables

-- 11. notifications_outbox
ALTER TABLE "notifications_outbox" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notifications_outbox" FORCE ROW LEVEL SECURITY;

CREATE POLICY "notifications_outbox_staff_worker_all" ON "notifications_outbox"
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'))
  WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));

CREATE POLICY "notifications_outbox_traveler_select" ON "notifications_outbox"
  AS PERMISSIVE FOR SELECT
  USING (
    current_setting('app.actor_role', true) = 'traveler'
    AND "recipient_user_id" = NULLIF(current_setting('app.current_user_id', true), '')
  );

CREATE POLICY "notifications_outbox_app_insert" ON "notifications_outbox"
  AS PERMISSIVE FOR INSERT
  WITH CHECK (
    current_setting('app.actor_role', true) IN ('traveler', 'supplier', 'anonymous')
  );

-- 12. reviews
ALTER TABLE "reviews" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "reviews" FORCE ROW LEVEL SECURITY;

CREATE POLICY "reviews_public_select" ON "reviews"
  AS PERMISSIVE FOR SELECT
  USING (
    current_setting('app.actor_role', true) IN ('anonymous', 'traveler', 'supplier', 'cs', 'travel_ops', 'admin', 'worker')
  );

CREATE POLICY "reviews_staff_worker_all" ON "reviews"
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'))
  WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));

CREATE POLICY "reviews_traveler_insert" ON "reviews"
  AS PERMISSIVE FOR INSERT
  WITH CHECK (
    current_setting('app.actor_role', true) = 'traveler'
    AND "user_id" = NULLIF(current_setting('app.current_user_id', true), '')
  );

-- 13. ai_threads
ALTER TABLE "ai_threads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_threads" FORCE ROW LEVEL SECURITY;

CREATE POLICY "ai_threads_staff_worker_all" ON "ai_threads"
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'))
  WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));

CREATE POLICY "ai_threads_traveler_own" ON "ai_threads"
  AS PERMISSIVE FOR ALL
  USING (
    current_setting('app.actor_role', true) = 'traveler'
    AND "user_id" = NULLIF(current_setting('app.current_user_id', true), '')
  )
  WITH CHECK (
    current_setting('app.actor_role', true) = 'traveler'
    AND "user_id" = NULLIF(current_setting('app.current_user_id', true), '')
  );

-- 14. ai_messages
ALTER TABLE "ai_messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_messages" FORCE ROW LEVEL SECURITY;

CREATE POLICY "ai_messages_staff_worker_all" ON "ai_messages"
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'))
  WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));

CREATE POLICY "ai_messages_traveler_own" ON "ai_messages"
  AS PERMISSIVE FOR ALL
  USING (
    current_setting('app.actor_role', true) = 'traveler'
    AND EXISTS (
      SELECT 1 FROM "ai_threads" t
      WHERE t."id" = "ai_messages"."thread_id"
        AND t."user_id" = NULLIF(current_setting('app.current_user_id', true), '')
    )
  )
  WITH CHECK (
    current_setting('app.actor_role', true) = 'traveler'
    AND EXISTS (
      SELECT 1 FROM "ai_threads" t
      WHERE t."id" = "ai_messages"."thread_id"
        AND t."user_id" = NULLIF(current_setting('app.current_user_id', true), '')
    )
  );

-- 15. ai_tool_audit_logs
ALTER TABLE "ai_tool_audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_tool_audit_logs" FORCE ROW LEVEL SECURITY;

CREATE POLICY "ai_tool_audit_logs_staff_worker_all" ON "ai_tool_audit_logs"
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'))
  WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));

CREATE POLICY "ai_tool_audit_logs_traveler_own" ON "ai_tool_audit_logs"
  AS PERMISSIVE FOR ALL
  USING (
    current_setting('app.actor_role', true) = 'traveler'
    AND EXISTS (
      SELECT 1 FROM "ai_threads" t
      WHERE t."id" = "ai_tool_audit_logs"."thread_id"
        AND t."user_id" = NULLIF(current_setting('app.current_user_id', true), '')
    )
  )
  WITH CHECK (
    current_setting('app.actor_role', true) = 'traveler'
    AND EXISTS (
      SELECT 1 FROM "ai_threads" t
      WHERE t."id" = "ai_tool_audit_logs"."thread_id"
        AND t."user_id" = NULLIF(current_setting('app.current_user_id', true), '')
    )
  );

CREATE POLICY "ai_tool_audit_logs_anonymous_insert" ON "ai_tool_audit_logs"
  AS PERMISSIVE FOR INSERT
  WITH CHECK (current_setting('app.actor_role', true) = 'anonymous');

-- 16. ai_escalations
ALTER TABLE "ai_escalations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_escalations" FORCE ROW LEVEL SECURITY;

CREATE POLICY "ai_escalations_staff_worker_all" ON "ai_escalations"
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'))
  WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));

CREATE POLICY "ai_escalations_traveler_own" ON "ai_escalations"
  AS PERMISSIVE FOR ALL
  USING (
    current_setting('app.actor_role', true) = 'traveler'
    AND "user_id" = NULLIF(current_setting('app.current_user_id', true), '')
  )
  WITH CHECK (
    current_setting('app.actor_role', true) = 'traveler'
    AND "user_id" = NULLIF(current_setting('app.current_user_id', true), '')
  );

CREATE POLICY "ai_escalations_anonymous_insert" ON "ai_escalations"
  AS PERMISSIVE FOR INSERT
  WITH CHECK (
    current_setting('app.actor_role', true) = 'anonymous'
    AND "user_id" IS NULL
  );

-- 17. affiliates
ALTER TABLE "affiliates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "affiliates" FORCE ROW LEVEL SECURITY;

CREATE POLICY "affiliates_staff_worker_all" ON "affiliates"
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'))
  WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));

CREATE POLICY "affiliates_owner_select" ON "affiliates"
  AS PERMISSIVE FOR SELECT
  USING (
    current_setting('app.actor_role', true) = 'traveler'
    AND "user_id" = NULLIF(current_setting('app.current_user_id', true), '')
  );

-- 18. affiliate_commissions
ALTER TABLE "affiliate_commissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "affiliate_commissions" FORCE ROW LEVEL SECURITY;

CREATE POLICY "affiliate_commissions_staff_worker_all" ON "affiliate_commissions"
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'))
  WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));

CREATE POLICY "affiliate_commissions_owner_select" ON "affiliate_commissions"
  AS PERMISSIVE FOR SELECT
  USING (
    current_setting('app.actor_role', true) = 'traveler'
    AND EXISTS (
      SELECT 1 FROM "affiliates" a
      WHERE a."id" = "affiliate_commissions"."affiliate_id"
        AND a."user_id" = NULLIF(current_setting('app.current_user_id', true), '')
    )
  );

-- 19. rate_limit_buckets
ALTER TABLE "rate_limit_buckets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rate_limit_buckets" FORCE ROW LEVEL SECURITY;

CREATE POLICY "rate_limit_buckets_app_actors_all" ON "rate_limit_buckets"
  AS PERMISSIVE FOR ALL
  USING (
    current_setting('app.actor_role', true) IN (
      'anonymous', 'traveler', 'supplier', 'cs', 'travel_ops', 'admin', 'worker'
    )
  )
  WITH CHECK (
    current_setting('app.actor_role', true) IN (
      'anonymous', 'traveler', 'supplier', 'cs', 'travel_ops', 'admin', 'worker'
    )
  );

-- 20. Enforce double-entry ledger balance per journal_id at transaction commit
CREATE OR REPLACE FUNCTION enforce_ledger_journal_balance()
RETURNS TRIGGER AS $$
DECLARE
  v_journal_id UUID;
  v_imbalance BIGINT;
BEGIN
  v_journal_id := COALESCE(NEW.journal_id, OLD.journal_id);
  SELECT COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount_idr ELSE -amount_idr END), 0)
  INTO v_imbalance
  FROM "ledger_entries"
  WHERE "journal_id" = v_journal_id;

  IF v_imbalance <> 0 THEN
    RAISE EXCEPTION 'Unbalanced ledger journal %: net imbalance % IDR', v_journal_id, v_imbalance;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "trg_ledger_entries_balanced" ON "ledger_entries";
CREATE CONSTRAINT TRIGGER "trg_ledger_entries_balanced"
AFTER INSERT OR UPDATE OR DELETE ON "ledger_entries"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION enforce_ledger_journal_balance();
