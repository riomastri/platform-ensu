-- =============================================================================
-- 06-default-privileges-and-role-retirement.sql
-- Stage 4 (Part B): Revoke app_runtime Default ACLs & Retire Role (P0 #5)
-- =============================================================================
-- Purpose:
--   Repository sources defining default ACLs for app_runtime:
--     1. docker/postgres/init/20-roles.sh (FOR ROLE app_migrator IN SCHEMA public):
--        TABLES, SEQUENCES, TYPES -> TO app_runtime
--     2. packages/db/drizzle/0002_rls_and_indexes.sql (IN SCHEMA public, no FOR ROLE):
--        TABLES, SEQUENCES -> TO app_runtime (grantor = migration executor: app_migrator or postgres)
--
--   Inspects pg_default_acl dynamically for all grantors (including app_migrator
--   and postgres where those ACLs actually exist), revokes schema-specific and
--   global default privileges for TABLES, SEQUENCES, TYPES, and FUNCTIONS,
--   revokes direct object/schema/db privileges, verifies pg_default_acl is clean,
--   and safely executes DROP ROLE app_runtime.
-- =============================================================================

BEGIN;

-- 1. Revoke all app_runtime entries from pg_default_acl (only where they exist)
DO $$
DECLARE
  v_rec         record;
  v_role_oid    oid;
  v_obj_clause  text;
  v_sch_clause  text;
  v_sql         text;
BEGIN
  SELECT oid INTO v_role_oid FROM pg_catalog.pg_roles WHERE rolname = 'app_runtime';
  IF v_role_oid IS NULL THEN
    RAISE NOTICE 'app_runtime role already absent; skipping pg_default_acl revocation.';
    RETURN;
  END IF;

  FOR v_rec IN
    SELECT
      pg_catalog.pg_get_userbyid(d.defaclrole) AS grantor_role,
      n.nspname AS schema_name,
      d.defaclobjtype
    FROM pg_catalog.pg_default_acl AS d
    LEFT JOIN pg_catalog.pg_namespace AS n ON n.oid = d.defaclnamespace
    WHERE EXISTS (
      SELECT 1
      FROM pg_catalog.aclexplode(d.defaclacl) AS a
      WHERE a.grantee = v_role_oid
    )
  LOOP
    v_obj_clause := CASE v_rec.defaclobjtype
      WHEN 'r' THEN 'TABLES'
      WHEN 'S' THEN 'SEQUENCES'
      WHEN 'T' THEN 'TYPES'
      WHEN 'f' THEN 'FUNCTIONS'
      ELSE NULL
    END;

    IF v_obj_clause IS NULL THEN
      RAISE EXCEPTION 'Unsupported defaclobjtype % for grantor %', v_rec.defaclobjtype, v_rec.grantor_role;
    END IF;

    IF v_rec.schema_name IS NULL THEN
      v_sch_clause := '';
    ELSE
      v_sch_clause := format('IN SCHEMA %I', v_rec.schema_name);
    END IF;

    v_sql := format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I %s REVOKE ALL ON %s FROM app_runtime',
      v_rec.grantor_role,
      v_sch_clause,
      v_obj_clause
    );
    RAISE NOTICE 'Executing: %', v_sql;
    EXECUTE v_sql;
  END LOOP;
END
$$;

-- 2. Revoke all direct database, schema, table, sequence, function, type privileges
DO $$
DECLARE
  v_db text := current_database();
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'app_runtime') THEN
    EXECUTE format('REVOKE ALL ON DATABASE %I FROM app_runtime', v_db);

    REVOKE ALL ON SCHEMA public FROM app_runtime;
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM app_runtime;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM app_runtime;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM app_runtime;

    IF EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = 'rls_internal') THEN
      REVOKE ALL ON SCHEMA rls_internal FROM app_runtime;
      REVOKE ALL ON ALL TABLES IN SCHEMA rls_internal FROM app_runtime;
      REVOKE ALL ON ALL FUNCTIONS IN SCHEMA rls_internal FROM app_runtime;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = 'pgboss') THEN
      REVOKE ALL ON SCHEMA pgboss FROM app_runtime;
      REVOKE ALL ON ALL TABLES IN SCHEMA pgboss FROM app_runtime;
      REVOKE ALL ON ALL FUNCTIONS IN SCHEMA pgboss FROM app_runtime;
    END IF;

    -- Revoke legacy membership granted in docker/postgres/init/20-roles.sh:49
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'app_boss') THEN
      REVOKE app_runtime FROM app_boss;
    END IF;
  END IF;
END
$$;

DO $revoke_types$
DECLARE
  r record;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'app_runtime') THEN
    FOR r IN
      SELECT n.nspname, t.typname
      FROM pg_catalog.pg_type t
      JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
      WHERE EXISTS (
        SELECT 1 FROM pg_catalog.aclexplode(t.typacl) x
        WHERE x.grantee = 'app_runtime'::regrole
      )
    LOOP
      EXECUTE format('REVOKE ALL PRIVILEGES ON TYPE %I.%I FROM app_runtime', r.nspname, r.typname);
    END LOOP;
  END IF;
END
$revoke_types$;

-- 3. Pre-drop pg_default_acl & pg_shdepend verification gate
DO $$
DECLARE
  v_role_oid    oid;
  v_defacl_cnt  integer;
  v_shdep_cnt   integer;
BEGIN
  SELECT oid INTO v_role_oid FROM pg_catalog.pg_roles WHERE rolname = 'app_runtime';
  IF v_role_oid IS NULL THEN
    RETURN;
  END IF;

  SELECT count(*) INTO v_defacl_cnt
  FROM pg_catalog.pg_default_acl AS d
  WHERE EXISTS (
    SELECT 1 FROM pg_catalog.aclexplode(d.defaclacl) AS a
    WHERE a.grantee = v_role_oid
  );

  IF v_defacl_cnt <> 0 THEN
    RAISE EXCEPTION 'Cannot drop app_runtime: % pg_default_acl entries remain', v_defacl_cnt;
  END IF;

  SELECT count(*) INTO v_shdep_cnt
  FROM pg_catalog.pg_shdepend
  WHERE refobjid = v_role_oid;

  IF v_shdep_cnt <> 0 THEN
    RAISE EXCEPTION 'Cannot drop app_runtime: % pg_shdepend references remain', v_shdep_cnt;
  END IF;
END
$$;

-- 4. Drop legacy app_runtime role
DROP ROLE IF EXISTS app_runtime;

COMMIT;
