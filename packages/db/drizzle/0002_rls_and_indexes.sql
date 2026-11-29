-- Custom migration: non-superuser app_runtime role, FORCE ROW LEVEL SECURITY, and indexes
-- Note: Credentials for app_runtime are NOT hardcoded in Git; inject password via psql/env during deploy.

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    CREATE ROLE app_runtime NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE LOGIN;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO app_runtime;

-- ==========================================
-- 1. FORCE ROW LEVEL SECURITY (10 Sensitive Tables)
-- ==========================================

ALTER TABLE "bookings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bookings" FORCE ROW LEVEL SECURITY;

CREATE POLICY "bookings_staff_worker_all" ON "bookings"
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'))
  WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));

CREATE POLICY "bookings_traveler_own" ON "bookings"
  AS PERMISSIVE FOR ALL
  USING (
    current_setting('app.actor_role', true) = 'traveler'
    AND "user_id" = NULLIF(current_setting('app.current_user_id', true), '')
  )
  WITH CHECK (
    current_setting('app.actor_role', true) = 'traveler'
    AND "user_id" = NULLIF(current_setting('app.current_user_id', true), '')
  );

CREATE POLICY "bookings_supplier_own" ON "bookings"
  AS PERMISSIVE FOR ALL
  USING (
    current_setting('app.actor_role', true) = 'supplier'
    AND "supplier_id" = NULLIF(current_setting('app.current_supplier_id', true), '')::uuid
  )
  WITH CHECK (
    current_setting('app.actor_role', true) = 'supplier'
    AND "supplier_id" = NULLIF(current_setting('app.current_supplier_id', true), '')::uuid
  );

-- 2. availability_schedules
ALTER TABLE "availability_schedules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "availability_schedules" FORCE ROW LEVEL SECURITY;

CREATE POLICY "availability_staff_worker_all" ON "availability_schedules"
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'))
  WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));

CREATE POLICY "availability_public_read" ON "availability_schedules"
  AS PERMISSIVE FOR SELECT
  USING (current_setting('app.actor_role', true) IN ('anonymous', 'traveler'));

CREATE POLICY "availability_supplier_own" ON "availability_schedules"
  AS PERMISSIVE FOR ALL
  USING (
    current_setting('app.actor_role', true) = 'supplier'
    AND EXISTS (
      SELECT 1 FROM "experiences" e
      WHERE e."id" = "availability_schedules"."experience_id"
        AND e."supplier_id" = NULLIF(current_setting('app.current_supplier_id', true), '')::uuid
    )
  )
  WITH CHECK (
    current_setting('app.actor_role', true) = 'supplier'
    AND EXISTS (
      SELECT 1 FROM "experiences" e
      WHERE e."id" = "availability_schedules"."experience_id"
        AND e."supplier_id" = NULLIF(current_setting('app.current_supplier_id', true), '')::uuid
    )
  );

-- 3. inventory_holds
ALTER TABLE "inventory_holds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inventory_holds" FORCE ROW LEVEL SECURITY;

CREATE POLICY "inventory_holds_staff_worker_all" ON "inventory_holds"
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'))
  WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));

CREATE POLICY "inventory_holds_traveler_read" ON "inventory_holds"
  AS PERMISSIVE FOR SELECT
  USING (
    current_setting('app.actor_role', true) = 'traveler'
    AND EXISTS (
      SELECT 1 FROM "bookings" b
      WHERE b."id" = "inventory_holds"."booking_id"
        AND b."user_id" = NULLIF(current_setting('app.current_user_id', true), '')
    )
  );

CREATE POLICY "inventory_holds_supplier_own" ON "inventory_holds"
  AS PERMISSIVE FOR ALL
  USING (
    current_setting('app.actor_role', true) = 'supplier'
    AND EXISTS (
      SELECT 1 FROM "bookings" b
      WHERE b."id" = "inventory_holds"."booking_id"
        AND b."supplier_id" = NULLIF(current_setting('app.current_supplier_id', true), '')::uuid
    )
  )
  WITH CHECK (
    current_setting('app.actor_role', true) = 'supplier'
    AND EXISTS (
      SELECT 1 FROM "bookings" b
      WHERE b."id" = "inventory_holds"."booking_id"
        AND b."supplier_id" = NULLIF(current_setting('app.current_supplier_id', true), '')::uuid
    )
  );

-- 4. inventory_hold_schedules
ALTER TABLE "inventory_hold_schedules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inventory_hold_schedules" FORCE ROW LEVEL SECURITY;

CREATE POLICY "inventory_hold_schedules_staff_worker_all" ON "inventory_hold_schedules"
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'))
  WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));

CREATE POLICY "inventory_hold_schedules_supplier_own" ON "inventory_hold_schedules"
  AS PERMISSIVE FOR ALL
  USING (
    current_setting('app.actor_role', true) = 'supplier'
    AND EXISTS (
      SELECT 1 FROM "inventory_holds" ih
      JOIN "bookings" b ON b."id" = ih."booking_id"
      WHERE ih."id" = "inventory_hold_schedules"."hold_id"
        AND b."supplier_id" = NULLIF(current_setting('app.current_supplier_id', true), '')::uuid
    )
  )
  WITH CHECK (
    current_setting('app.actor_role', true) = 'supplier'
    AND EXISTS (
      SELECT 1 FROM "inventory_holds" ih
      JOIN "bookings" b ON b."id" = ih."booking_id"
      WHERE ih."id" = "inventory_hold_schedules"."hold_id"
        AND b."supplier_id" = NULLIF(current_setting('app.current_supplier_id', true), '')::uuid
    )
  );

-- 5. ledger_entries
ALTER TABLE "ledger_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ledger_entries" FORCE ROW LEVEL SECURITY;

CREATE POLICY "ledger_entries_staff_worker_all" ON "ledger_entries"
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'))
  WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));

CREATE POLICY "ledger_entries_supplier_read" ON "ledger_entries"
  AS PERMISSIVE FOR SELECT
  USING (
    current_setting('app.actor_role', true) = 'supplier'
    AND "supplier_id" = NULLIF(current_setting('app.current_supplier_id', true), '')::uuid
  );

-- 6. payments
ALTER TABLE "payments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payments" FORCE ROW LEVEL SECURITY;

CREATE POLICY "payments_staff_worker_all" ON "payments"
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'))
  WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));

CREATE POLICY "payments_traveler_own" ON "payments"
  AS PERMISSIVE FOR ALL
  USING (
    current_setting('app.actor_role', true) = 'traveler'
    AND (
      EXISTS (
        SELECT 1 FROM "bookings" b
        WHERE b."id" = "payments"."booking_id"
          AND b."user_id" = NULLIF(current_setting('app.current_user_id', true), '')
      )
      OR EXISTS (
        SELECT 1 FROM "itinerary_orders" io
        WHERE io."id" = "payments"."itinerary_order_id"
          AND io."user_id" = NULLIF(current_setting('app.current_user_id', true), '')
      )
    )
  )
  WITH CHECK (
    current_setting('app.actor_role', true) = 'traveler'
    AND (
      EXISTS (
        SELECT 1 FROM "bookings" b
        WHERE b."id" = "payments"."booking_id"
          AND b."user_id" = NULLIF(current_setting('app.current_user_id', true), '')
      )
      OR EXISTS (
        SELECT 1 FROM "itinerary_orders" io
        WHERE io."id" = "payments"."itinerary_order_id"
          AND io."user_id" = NULLIF(current_setting('app.current_user_id', true), '')
      )
    )
  );

CREATE POLICY "payments_supplier_read" ON "payments"
  AS PERMISSIVE FOR SELECT
  USING (
    current_setting('app.actor_role', true) = 'supplier'
    AND EXISTS (
      SELECT 1 FROM "bookings" b
      WHERE b."id" = "payments"."booking_id"
        AND b."supplier_id" = NULLIF(current_setting('app.current_supplier_id', true), '')::uuid
    )
  );

-- 7. refunds
ALTER TABLE "refunds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "refunds" FORCE ROW LEVEL SECURITY;

CREATE POLICY "refunds_staff_worker_all" ON "refunds"
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'))
  WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));

CREATE POLICY "refunds_traveler_own" ON "refunds"
  AS PERMISSIVE FOR SELECT
  USING (
    current_setting('app.actor_role', true) = 'traveler'
    AND EXISTS (
      SELECT 1 FROM "bookings" b
      WHERE b."id" = "refunds"."booking_id"
        AND b."user_id" = NULLIF(current_setting('app.current_user_id', true), '')
    )
  );

-- 8. disputes
ALTER TABLE "disputes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "disputes" FORCE ROW LEVEL SECURITY;

CREATE POLICY "disputes_staff_worker_all" ON "disputes"
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'))
  WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));

CREATE POLICY "disputes_traveler_own" ON "disputes"
  AS PERMISSIVE FOR ALL
  USING (
    current_setting('app.actor_role', true) = 'traveler'
    AND "opened_by_user_id" = NULLIF(current_setting('app.current_user_id', true), '')
  )
  WITH CHECK (
    current_setting('app.actor_role', true) = 'traveler'
    AND "opened_by_user_id" = NULLIF(current_setting('app.current_user_id', true), '')
  );

CREATE POLICY "disputes_supplier_read" ON "disputes"
  AS PERMISSIVE FOR SELECT
  USING (
    current_setting('app.actor_role', true) = 'supplier'
    AND EXISTS (
      SELECT 1 FROM "bookings" b
      WHERE b."id" = "disputes"."booking_id"
        AND b."supplier_id" = NULLIF(current_setting('app.current_supplier_id', true), '')::uuid
    )
  );

-- 9. itinerary_orders
ALTER TABLE "itinerary_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "itinerary_orders" FORCE ROW LEVEL SECURITY;

CREATE POLICY "itinerary_orders_staff_worker_all" ON "itinerary_orders"
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'))
  WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));

CREATE POLICY "itinerary_orders_traveler_own" ON "itinerary_orders"
  AS PERMISSIVE FOR ALL
  USING (
    current_setting('app.actor_role', true) = 'traveler'
    AND "user_id" = NULLIF(current_setting('app.current_user_id', true), '')
  )
  WITH CHECK (
    current_setting('app.actor_role', true) = 'traveler'
    AND "user_id" = NULLIF(current_setting('app.current_user_id', true), '')
  );

-- 10. supplier_kyb_docs
ALTER TABLE "supplier_kyb_docs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "supplier_kyb_docs" FORCE ROW LEVEL SECURITY;

CREATE POLICY "supplier_kyb_docs_staff_worker_all" ON "supplier_kyb_docs"
  AS PERMISSIVE FOR ALL
  USING (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'))
  WITH CHECK (current_setting('app.actor_role', true) IN ('admin', 'cs', 'travel_ops', 'worker'));

CREATE POLICY "supplier_kyb_docs_supplier_own" ON "supplier_kyb_docs"
  AS PERMISSIVE FOR ALL
  USING (
    current_setting('app.actor_role', true) = 'supplier'
    AND "supplier_id" = NULLIF(current_setting('app.current_supplier_id', true), '')::uuid
  )
  WITH CHECK (
    current_setting('app.actor_role', true) = 'supplier'
    AND "supplier_id" = NULLIF(current_setting('app.current_supplier_id', true), '')::uuid
  );

-- ==========================================
-- 2. HNSW, GIN (FTS), pg_trgm, & Operational Indexes
-- ==========================================

CREATE INDEX IF NOT EXISTS "ai_knowledge_chunks_embedding_hnsw_idx"
  ON "ai_knowledge_chunks" USING hnsw ("embedding" vector_cosine_ops);

CREATE INDEX IF NOT EXISTS "ai_knowledge_chunks_fts_gin_idx"
  ON "ai_knowledge_chunks" USING gin ("fts_tsv");

CREATE INDEX IF NOT EXISTS "experiences_title_id_trgm_idx"
  ON "experiences" USING gin ("title_id" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "experiences_title_en_trgm_idx"
  ON "experiences" USING gin ("title_en" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "experiences_slug_trgm_idx"
  ON "experiences" USING gin ("slug" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "transit_hubs_geom_gist_idx"
  ON "transit_hubs" USING gist ("geom");

CREATE INDEX IF NOT EXISTS "bookings_user_id_idx" ON "bookings" ("user_id");
CREATE INDEX IF NOT EXISTS "bookings_supplier_id_idx" ON "bookings" ("supplier_id");
CREATE INDEX IF NOT EXISTS "bookings_status_idx" ON "bookings" ("booking_status");
CREATE INDEX IF NOT EXISTS "availability_schedules_exp_date_idx" ON "availability_schedules" ("experience_id", "service_date");
CREATE INDEX IF NOT EXISTS "ledger_entries_journal_id_idx" ON "ledger_entries" ("journal_id");
CREATE INDEX IF NOT EXISTS "ledger_entries_booking_id_idx" ON "ledger_entries" ("booking_id");
CREATE INDEX IF NOT EXISTS "payments_booking_id_idx" ON "payments" ("booking_id");
CREATE INDEX IF NOT EXISTS "ai_messages_thread_id_idx" ON "ai_messages" ("thread_id");
