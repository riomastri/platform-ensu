-- =============================================================================
-- 00-preflight.sql
-- Read-Only Preflight Verification for Disposable PostgreSQL 18.7 Validation
-- =============================================================================
-- Purpose:
--   Capture baseline PostgreSQL 18.7 state before any Stage 1 bootstrap/remediation
--   on a DISPOSABLE database snapshot. Strictly read-only (SELECT only).
--
-- Execution:
--   psql -v ON_ERROR_STOP=1 -f 00-preflight.sql
-- =============================================================================

\echo '=== 1. PostgreSQL Version & Target Database ==='
SELECT
  version() AS pg_version,
  current_setting('server_version_num')::integer AS server_version_num,
  current_database() AS database_name,
  current_user AS current_user_role,
  session_user AS session_user_role,
  now() AS preflight_timestamp;

\echo '=== 2. Existing Roles & Memberships ==='
SELECT
  r.rolname,
  r.rolsuper,
  r.rolinherit,
  r.rolcreaterole,
  r.rolcreatedb,
  r.rolcanlogin,
  r.rolbypassrls,
  r.rolconnlimit
FROM pg_catalog.pg_roles AS r
WHERE r.rolname NOT LIKE 'pg_%'
ORDER BY r.rolname;

SELECT
  m_role.rolname AS role_name,
  member_role.rolname AS member_name,
  am.inherit_option,
  am.set_option,
  am.admin_option
FROM pg_catalog.pg_auth_members AS am
JOIN pg_catalog.pg_roles AS m_role ON m_role.oid = am.roleid
JOIN pg_catalog.pg_roles AS member_role ON member_role.oid = am.member
ORDER BY m_role.rolname, member_role.rolname;

SELECT
  member_role.rolname AS restricted_role,
  m_role.rolname AS inherited_legacy_role,
  am.inherit_option,
  am.set_option
FROM pg_catalog.pg_auth_members AS am
JOIN pg_catalog.pg_roles AS m_role ON m_role.oid = am.roleid
JOIN pg_catalog.pg_roles AS member_role ON member_role.oid = am.member
WHERE m_role.rolname = 'app_runtime'
  AND member_role.rolname IN ('app_web', 'app_staff', 'app_worker', 'app_auth', 'app_boss')
ORDER BY member_role.rolname;

\echo '=== 3. Schemas & Schema ACLs ==='
SELECT
  n.nspname AS schema_name,
  pg_catalog.pg_get_userbyid(n.nspowner) AS owner_name,
  n.nspacl
FROM pg_catalog.pg_namespace AS n
WHERE n.nspname NOT LIKE 'pg_%'
  AND n.nspname <> 'information_schema'
ORDER BY n.nspname;

\echo '=== 4. Installed Extensions ==='
SELECT
  e.extname,
  e.extversion,
  n.nspname AS schema_name
FROM pg_catalog.pg_extension AS e
JOIN pg_catalog.pg_namespace AS n ON n.oid = e.extnamespace
ORDER BY e.extname;

\echo '=== 5. Table Owners & RLS Status (public, pgboss, rls_internal) ==='
SELECT
  n.nspname AS schema_name,
  c.relname AS relation_name,
  c.relkind,
  pg_catalog.pg_get_userbyid(c.relowner) AS owner_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS rls_forced
FROM pg_catalog.pg_class AS c
JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public', 'pgboss', 'rls_internal')
  AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
ORDER BY n.nspname, c.relkind, c.relname;

\echo '=== 6. Existing RLS Policies (public & pgboss) ==='
SELECT
  p.schemaname,
  p.tablename,
  p.policyname,
  p.permissive,
  p.roles,
  p.cmd,
  p.qual,
  p.with_check
FROM pg_catalog.pg_policies AS p
WHERE p.schemaname IN ('public', 'pgboss', 'rls_internal')
ORDER BY p.schemaname, p.tablename, p.policyname;

SELECT
  count(*) AS legacy_raw_guc_policy_count
FROM pg_catalog.pg_policies AS p
WHERE p.schemaname = 'public'
  AND (
    coalesce(p.qual, '') ~ 'app\.(actor_role|current_user_id|current_supplier_id)'
    OR coalesce(p.with_check, '') ~ 'app\.(actor_role|current_user_id|current_supplier_id)'
  );

\echo '=== 7. pg_default_acl Entries & Grantors ==='
SELECT
  pg_catalog.pg_get_userbyid(d.defaclrole) AS grantor_role,
  coalesce(n.nspname, '<GLOBAL>') AS schema_name,
  CASE d.defaclobjtype
    WHEN 'r' THEN 'TABLES'
    WHEN 'S' THEN 'SEQUENCES'
    WHEN 'f' THEN 'FUNCTIONS'
    WHEN 'T' THEN 'TYPES'
    WHEN 'n' THEN 'SCHEMAS'
    ELSE d.defaclobjtype::text
  END AS object_type,
  d.defaclacl::text AS acl_list
FROM pg_catalog.pg_default_acl AS d
LEFT JOIN pg_catalog.pg_namespace AS n ON n.oid = d.defaclnamespace
ORDER BY grantor_role, schema_name, object_type;

\echo '=== 8. Function Owners & EXECUTE ACLs (public, pgboss, rls_internal) ==='
SELECT
  n.nspname AS schema_name,
  p.proname AS function_name,
  pg_catalog.pg_get_function_identity_arguments(p.oid) AS identity_args,
  pg_catalog.pg_get_userbyid(p.proowner) AS owner_name,
  p.prosecdef AS is_security_definer,
  CASE p.provolatile
    WHEN 'i' THEN 'IMMUTABLE'
    WHEN 's' THEN 'STABLE'
    WHEN 'v' THEN 'VOLATILE'
  END AS volatility,
  p.proconfig AS function_config,
  p.proacl::text AS execute_acl
FROM pg_catalog.pg_proc AS p
JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public', 'pgboss', 'rls_internal')
ORDER BY n.nspname, p.proname;

\echo '=== 9. pg-boss Object Inventory ==='
SELECT
  n.nspname AS schema_name,
  t.typname AS type_name,
  t.typtype,
  pg_catalog.pg_get_userbyid(t.typowner) AS owner_name
FROM pg_catalog.pg_type AS t
JOIN pg_catalog.pg_namespace AS n ON n.oid = t.typnamespace
WHERE n.nspname = 'pgboss'
  AND t.typtype = 'e'
ORDER BY t.typname;

\echo '=== 10. v10.1 Schema Presence Check ==='
SELECT
  tbl AS expected_v10_1_table,
  (to_regclass('public.' || tbl) IS NOT NULL) AS exists_in_db
FROM unnest(ARRAY[
  'ai_approval_operations',
  'ai_approval_private_payloads',
  'ai_approval_attempts',
  'ai_escalation_confirmations',
  'ai_escalation_confirmation_attempts',
  'ai_availability_intents',
  'ai_planner_states',
  'ai_safety_acknowledgments',
  'ai_quota_config',
  'ai_pdf_circuit_state',
  'ai_monthly_usage',
  'ai_pdf_reservations',
  'curated_route_corridors'
]) AS tbl
ORDER BY tbl;

SELECT
  enumlabel AS ai_editorial_status_label
FROM pg_catalog.pg_enum AS e
JOIN pg_catalog.pg_type AS t ON t.oid = e.enumtypid
JOIN pg_catalog.pg_namespace AS n ON n.oid = t.typnamespace
WHERE n.nspname = 'public'
  AND t.typname = 'ai_editorial_status'
ORDER BY e.enumsortorder;

\echo '=== 11. Active Legacy app_runtime Connections ==='
SELECT
  pid,
  usename,
  application_name,
  client_addr,
  state,
  backend_start,
  state_change
FROM pg_catalog.pg_stat_activity
WHERE datname = current_database()
  AND usename = 'app_runtime'
ORDER BY backend_start;
