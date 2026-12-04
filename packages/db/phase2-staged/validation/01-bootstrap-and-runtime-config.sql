-- =============================================================================
-- 01-bootstrap-and-runtime-config.sql
-- Stage 1 (Part A): Privileged Bootstrap, Roles, pgcrypto, rls_internal Config
-- =============================================================================
-- Execution Context:
--   Run as PostgreSQL superuser (e.g., postgres) on a DISPOSABLE PG 18.7 DB.
--   Required psql variables (never hardcode production credentials/keys):
--     -v database_name='platform_ensu_disposable'
--     -v environment='local'  (one of: local, ci, staging)
--     -v app_web_password='...'
--     -v app_staff_password='...'
--     -v app_worker_password='...'
--     -v app_auth_password='...'
--     -v app_boss_password='...'
--     -v web_hmac_key_hex='...'     (64+ hex chars = >=32 bytes, disposable only)
--     -v staff_hmac_key_hex='...'   (64+ hex chars = >=32 bytes, disposable only)
--     -v worker_hmac_key_hex='...'  (64+ hex chars = >=32 bytes, disposable only)
-- =============================================================================

\if :{?database_name}
\else
  \echo 'ERROR: -v database_name=... is required'
  \quit 1
\endif
\if :{?environment}
\else
  \echo 'ERROR: -v environment=... is required (local, ci, staging)'
  \quit 1
\endif

BEGIN;

-- 1. Create NOLOGIN NOINHERIT Definer & Ownership Roles
DO $$
DECLARE
  v_role text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY[
    'rls_ctx_verifier',
    'ai_usage_definer',
    'booking_preflight_definer',
    'doku_settlement_definer',
    'doku_checkout_definer',
    'rag_sync_definer',
    'notification_outbox_definer',
    'pgboss_owner'
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = v_role) THEN
      EXECUTE format(
        'CREATE ROLE %I NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS',
        v_role
      );
    ELSE
      EXECUTE format(
        'ALTER ROLE %I NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS',
        v_role
      );
    END IF;
  END LOOP;
END
$$;

-- 2. Create Least-Privilege LOGIN NOINHERIT Runtime Roles
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'app_web') THEN
    CREATE ROLE app_web LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 20;
  ELSE
    ALTER ROLE app_web LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'app_staff') THEN
    CREATE ROLE app_staff LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 10;
  ELSE
    ALTER ROLE app_staff LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'app_worker') THEN
    CREATE ROLE app_worker LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 10;
  ELSE
    ALTER ROLE app_worker LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'app_auth') THEN
    CREATE ROLE app_auth LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 15;
  ELSE
    ALTER ROLE app_auth LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'app_boss') THEN
    CREATE ROLE app_boss LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 20;
  ELSE
    ALTER ROLE app_boss LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;

ALTER ROLE app_web    PASSWORD :'app_web_password';
ALTER ROLE app_staff  PASSWORD :'app_staff_password';
ALTER ROLE app_worker PASSWORD :'app_worker_password';
ALTER ROLE app_auth   PASSWORD :'app_auth_password';
ALTER ROLE app_boss   PASSWORD :'app_boss_password';

-- 2b. Revoke legacy app_runtime membership from app_boss BEFORE Stage 1 policy isolation
--     (docker/postgres/init/20-roles.sh:49 grants app_runtime TO app_boss WITH INHERIT TRUE).
--     Must happen before 05-legacy-policy-isolation.sql alters 46 policies TO app_runtime.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'app_runtime')
     AND EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'app_boss') THEN
    REVOKE app_runtime FROM app_boss;
  END IF;
END
$$;

-- 3. Database & Schema Security Baseline
REVOKE ALL PRIVILEGES ON DATABASE :"database_name" FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE :"database_name"
  TO akaw, app_migrator, app_web, app_staff, app_worker, app_auth, app_boss;

-- Revoke CREATE ON DATABASE from app_boss in disposable validation
-- (in docker/postgres/init/20-roles.sh, app_boss holds CREATE ON DATABASE for pg-boss createSchema).
REVOKE CREATE ON DATABASE :"database_name" FROM app_boss, PUBLIC;

-- Lock down public schema: revoke PUBLIC USAGE & CREATE so app_boss has zero public access
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO akaw, app_migrator;
GRANT USAGE ON SCHEMA public TO
  app_web,
  app_staff,
  app_worker,
  app_auth,
  rls_ctx_verifier,
  ai_usage_definer,
  booking_preflight_definer,
  rag_sync_definer,
  notification_outbox_definer;

-- Preserve app_runtime USAGE during Stage 1 Expand (if app_runtime still exists)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA public TO app_runtime;
    EXECUTE format('GRANT CONNECT, TEMPORARY ON DATABASE %I TO app_runtime', current_database());
  END IF;
END
$$;

-- Prevent future functions created by app_migrator from defaulting to PUBLIC EXECUTE
ALTER DEFAULT PRIVILEGES FOR ROLE app_migrator REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- 4. rls_internal Schema & pgcrypto Relocation Sequence (R9)
CREATE SCHEMA IF NOT EXISTS rls_internal AUTHORIZATION rls_ctx_verifier;
REVOKE ALL ON SCHEMA rls_internal FROM PUBLIC;

DO $$
DECLARE
  v_ext_schema text;
BEGIN
  SELECT n.nspname INTO v_ext_schema
  FROM pg_catalog.pg_extension AS e
  JOIN pg_catalog.pg_namespace AS n ON n.oid = e.extnamespace
  WHERE e.extname = 'pgcrypto';

  IF v_ext_schema IS NULL THEN
    CREATE EXTENSION pgcrypto SCHEMA rls_internal;
  ELSIF v_ext_schema <> 'rls_internal' THEN
    ALTER EXTENSION pgcrypto SET SCHEMA rls_internal;
  END IF;
END
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA rls_internal FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rls_internal.hmac(bytea, bytea, text) TO rls_ctx_verifier;

-- 5. rls_internal.runtime_config & rls_internal.signing_keys
CREATE TABLE IF NOT EXISTS rls_internal.runtime_config (
  id            integer PRIMARY KEY CHECK (id = 1),
  environment   text NOT NULL CHECK (environment IN ('local', 'ci', 'staging', 'production')),
  database_name text NOT NULL CHECK (length(trim(database_name)) > 0),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rls_internal.signing_keys (
  kid                  text PRIMARY KEY CHECK (kid ~ '^[a-z0-9_-]{1,64}$'),
  environment          text NOT NULL CHECK (environment IN ('local', 'ci', 'staging', 'production')),
  database_name        text NOT NULL CHECK (length(trim(database_name)) > 0),
  service              text NOT NULL CHECK (service IN ('web', 'staff', 'worker')),
  audience             text NOT NULL CHECK (audience = ('platform-ensu:' || environment || ':' || database_name || ':' || service)),
  allowed_session_user text NOT NULL CHECK (allowed_session_user IN ('app_web', 'app_staff', 'app_worker')),
  allowed_actor_roles  text[] NOT NULL,
  hmac_key             bytea NOT NULL CHECK (octet_length(hmac_key) >= 32),
  status               text NOT NULL CHECK (status IN ('active', 'verify_only', 'revoked')),
  valid_until          timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT signing_keys_service_binding_chk CHECK (
    (
      service = 'web'
      AND allowed_session_user = 'app_web'
      AND allowed_actor_roles <@ ARRAY['anonymous', 'traveler', 'supplier']::text[]
      AND cardinality(allowed_actor_roles) > 0
    )
    OR (
      service = 'staff'
      AND allowed_session_user = 'app_staff'
      AND allowed_actor_roles <@ ARRAY['cs', 'travel_ops', 'admin']::text[]
      AND cardinality(allowed_actor_roles) > 0
    )
    OR (
      service = 'worker'
      AND allowed_session_user = 'app_worker'
      AND allowed_actor_roles = ARRAY['worker']::text[]
    )
  )
);

ALTER TABLE rls_internal.runtime_config OWNER TO rls_ctx_verifier;
ALTER TABLE rls_internal.signing_keys   OWNER TO rls_ctx_verifier;

REVOKE ALL ON rls_internal.runtime_config FROM PUBLIC;
REVOKE ALL ON rls_internal.signing_keys   FROM PUBLIC;
GRANT SELECT ON rls_internal.runtime_config TO rls_ctx_verifier;
GRANT SELECT ON rls_internal.signing_keys   TO rls_ctx_verifier;

ALTER TABLE rls_internal.runtime_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE rls_internal.runtime_config FORCE ROW LEVEL SECURITY;
ALTER TABLE rls_internal.signing_keys   ENABLE ROW LEVEL SECURITY;
ALTER TABLE rls_internal.signing_keys   FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS runtime_config_verifier_select ON rls_internal.runtime_config;
CREATE POLICY runtime_config_verifier_select ON rls_internal.runtime_config
  AS PERMISSIVE FOR SELECT
  TO rls_ctx_verifier
  USING (true);

DROP POLICY IF EXISTS signing_keys_verifier_select ON rls_internal.signing_keys;
CREATE POLICY signing_keys_verifier_select ON rls_internal.signing_keys
  AS PERMISSIVE FOR SELECT
  TO rls_ctx_verifier
  USING (true);

-- 6. Seed Disposable Runtime Config & Test Signing Keys
INSERT INTO rls_internal.runtime_config (id, environment, database_name)
VALUES (1, :'environment', current_database())
ON CONFLICT (id) DO UPDATE
  SET environment   = EXCLUDED.environment,
      database_name = EXCLUDED.database_name,
      updated_at    = now();

INSERT INTO rls_internal.signing_keys (
  kid, environment, database_name, service, audience,
  allowed_session_user, allowed_actor_roles, hmac_key, status
) VALUES
(
  'web-std-test-1',
  :'environment',
  current_database(),
  'web',
  'platform-ensu:' || :'environment' || ':' || current_database() || ':web',
  'app_web',
  ARRAY['anonymous', 'traveler', 'supplier']::text[],
  decode(:'web_hmac_key_hex', 'hex'),
  'active'
),
(
  'staff-test-1',
  :'environment',
  current_database(),
  'staff',
  'platform-ensu:' || :'environment' || ':' || current_database() || ':staff',
  'app_staff',
  ARRAY['cs', 'travel_ops', 'admin']::text[],
  decode(:'staff_hmac_key_hex', 'hex'),
  'active'
),
(
  'worker-test-1',
  :'environment',
  current_database(),
  'worker',
  'platform-ensu:' || :'environment' || ':' || current_database() || ':worker',
  'app_worker',
  ARRAY['worker']::text[],
  decode(:'worker_hmac_key_hex', 'hex'),
  'active'
)
ON CONFLICT (kid) DO NOTHING;

COMMIT;
