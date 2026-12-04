# Phase 2 Disposable PostgreSQL 18.7 Validation & Remediation Bundle

> **Target:** Disposable PostgreSQL 18.7 (`platform-ensu-postgres:18-postgis-3.7`) container/snapshot **ONLY**.
> **PROHIBITION:** **DO NOT** execute this mutating bundle against the active development database (`platform-ensu-postgres` / `platform_ensu_dev`) or production without an explicitly authorized Phase 2 cutover plan.

---

## 1. Purpose of Each SQL File & Execution Order

Execute the files in strict numerical order (`00` -> `01` -> `02` -> staged migrations `0009` & `0010` -> `03` -> `04` -> `05` -> `06` -> `07`):

| Step | File | Mutates DB? | Purpose |
| --- | --- | --- | --- |
| 1 | `00-preflight.sql` | No (Read-only) | Baseline inspection: PG version, roles, `app_runtime` memberships (including `app_boss`), schemas, `pgcrypto`, table owners, `pg_policies`, `pg_default_acl`, `pgboss`, v10.1 presence, active `app_runtime` connections. |
| 2 | `01-bootstrap-and-runtime-config.sql` | **Yes** | Superuser bootstrap: creates `NOLOGIN NOINHERIT` definer roles (`rls_ctx_verifier`, `ai_usage_definer`, `booking_preflight_definer`, `rag_sync_definer`, `notification_outbox_definer`, `doku_settlement_definer`, `doku_checkout_definer`) and `LOGIN NOINHERIT` runtime roles (`app_web`, `app_staff`, `app_worker`, `app_auth`, `app_boss`); immediately revokes `app_runtime` from `app_boss`; locks down `public` schema; creates `rls_internal` schema, relocates `pgcrypto`, and seeds `rls_internal.runtime_config` and `rls_internal.signing_keys` with disposable test keys. |
| 3 | `02-signing-context-and-ownership.sql` | **Yes** | Deploys `rls_internal.verified_claims()` (bound to `runtime_config`, `current_database()`, and bare `session_user`) and `public.rls_ctx()`, transfers ownership to `rls_ctx_verifier` and domain definers via temporary `CREATE ON SCHEMA public` + `SET ROLE`, and immediately revokes temporary privileges/memberships. |
| 4 | `../migrations/0009_suppliers_settlement_isolation.up.sql` | **Yes** | Staged migration: revokes table-level `suppliers` grants, enforces column-level `suppliers` grants (`app_web`/`app_staff` cannot read settlement columns), creates `public.get_doku_settlement_for_booking(uuid)` owned by `doku_settlement_definer`. |
| 5 | `../migrations/0010_doku_checkout_definer.up.sql` | **Yes** | Staged migration: creates `public.prepare_doku_booking_checkout(...)`, `public.persist_doku_checkout_response(...)`, and `public.compensate_definitive_doku_failure(...)` owned by `doku_checkout_definer` (`EXECUTE` granted only to `app_web`), plus narrow `FORCE RLS` policies. |
| 6 | `03-security-definer-grants-and-rls.sql` | **Yes** | Exact column-level `GRANT`s, `FORCE RLS` policies, `pg_temp`-last `search_path`, and `EXECUTE` ACLs for `booking_preflight_definer` (`0005`) and `ai_usage_definer` (`v10.1 §15.2`, hardened to `public.rls_ctx()`). |
| 7 | `04-runtime-policies.sql` | **Yes** | Least-privilege table/column grants and `FORCE RLS` policies for `app_web`, `app_staff`, `app_worker`, `app_auth`, and `app_boss` across all 36 core tables, 13 v10.1 tables (guarded), and `pgboss` (guarded). Includes hardened `payments_traveler_insert` (blocks direct DOKU booking `INSERT`, restricts Wise and DOKU itinerary `INSERT`s) and `it_orders_web_insert` (enforces `created_at = now()` and active `itinerary_products` version match). |
| 8 | `05-legacy-policy-isolation.sql` | **Yes** | Verifies runtime roles are not members of `app_runtime`, scopes 46 legacy `0002`/`0004` policies to `app_runtime`, sets `ALTER ROLE app_runtime NOLOGIN`, drops all 49 legacy policies, and asserts zero legacy policies remain. |
| 9 | `06-default-privileges-and-role-retirement.sql` | **Yes** | Revokes `app_runtime` default privileges across `TABLES`, `SEQUENCES`, `TYPES`, `FUNCTIONS`, revokes direct grants and `app_boss` membership, verifies `pg_default_acl`/`pg_shdepend`, and runs `DROP ROLE app_runtime`. |
| 10 | `07-negative-security-tests.sql` | No (Read-only assertions / rolled-back subtransactions) | Executes negative security assertions covering signed context, role isolation, Better Auth 7-table isolation, `pgboss` allowlists, supplier settlement isolation, DOKU RPC isolation, and `payments` / `itinerary_orders` `INSERT` boundaries. |

---

## 2. Prerequisites, Database Roles, & PG 18.7 Compatibility

- **PostgreSQL Image & Version:** Tested and compatible with **PostgreSQL 18.7** (`platform-ensu-postgres:18-postgis-3.7`, PostGIS 3.7, `pgvector`, `pg_trgm`, `pgcrypto`). Note: plain `postgres:18.7-alpine` lacks PostGIS and will fail Drizzle `0000`/`0001`.
- **Database Roles:**
  - Bootstrap/migration roles: `postgres` (or superuser), `akaw`, `app_migrator`.
  - Runtime login roles (`LOGIN NOINHERIT`): `app_web`, `app_staff`, `app_worker`, `app_auth`, `app_boss`.
  - Definer/verifier roles (`NOLOGIN NOINHERIT`): `rls_ctx_verifier`, `booking_preflight_definer`, `ai_usage_definer`, `rag_sync_definer`, `notification_outbox_definer`, `doku_settlement_definer`, `doku_checkout_definer`.
- **PostgreSQL 18.7 Compatibility Notes:**
  - Uses bare `session_user` in `rls_internal.verified_claims()` (avoiding `CURRENT_USER` inside `SECURITY DEFINER`).
  - Uses explicit `pg_temp`-last `search_path` (`pg_catalog, public, pg_temp` or `pg_catalog, rls_internal, pg_temp`).
  - Uses `ON_ERROR_STOP=1` and `psql` variable substitution (`:{?var}`) in `01-bootstrap-and-runtime-config.sql`.

---

## 3. Relationship with Staged Migrations `0009` and `0010`

- `../migrations/0009_suppliers_settlement_isolation.{up,down}.sql` and `../migrations/0010_doku_checkout_definer.{up,down}.sql` are **staged** (intentionally **not** registered in `packages/db/drizzle/meta/_journal.json`) because they depend on `public.rls_ctx()`, `rls_internal.*`, and the Phase 2 roles (`app_web`, `app_staff`, `app_worker`, `doku_settlement_definer`, `doku_checkout_definer`).
- They must be applied **after** `02-signing-context-and-ownership.sql` and **before** `03-security-definer-grants-and-rls.sql` / `04-runtime-policies.sql` (which rely on the roles and functions they reference).
- Before production cutover, the v10.1 `0009`/`0010` numbering collision must be resolved and migrations sequenced cleanly into `_journal.json`.

---

## 4. Required Environment Configuration & Execution with `ON_ERROR_STOP=1`

Never hardcode credentials. Pass disposable-only values via `psql -v`:

```powershell
# 1. Apply Drizzle migrations 0000..0008 first (against disposable PG 18.7)
# 2. Run preflight (read-only)
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -f packages/db/phase2-staged/validation/00-preflight.sql

# 3. Bootstrap & runtime config (requires psql variables)
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 `
  -v database_name='platform_ensu_disposable' `
  -v environment='local' `
  -v app_web_password='<disposable>' `
  -v app_staff_password='<disposable>' `
  -v app_worker_password='<disposable>' `
  -v app_auth_password='<disposable>' `
  -v app_boss_password='<disposable>' `
  -v web_hmac_key_hex='<64-hex-disposable>' `
  -v staff_hmac_key_hex='<64-hex-disposable>' `
  -v worker_hmac_key_hex='<64-hex-disposable>' `
  -f packages/db/phase2-staged/validation/01-bootstrap-and-runtime-config.sql

# 4. Signed context, staged migrations 0009/0010, policies, retirement, negative tests
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -f packages/db/phase2-staged/validation/02-signing-context-and-ownership.sql
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -f packages/db/phase2-staged/migrations/0009_suppliers_settlement_isolation.up.sql
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -f packages/db/phase2-staged/migrations/0010_doku_checkout_definer.up.sql
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -f packages/db/phase2-staged/validation/03-security-definer-grants-and-rls.sql
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -f packages/db/phase2-staged/validation/04-runtime-policies.sql
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -f packages/db/phase2-staged/validation/05-legacy-policy-isolation.sql
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -f packages/db/phase2-staged/validation/06-default-privileges-and-role-retirement.sql
psql "$ADMIN_URL" -v ON_ERROR_STOP=1 -f packages/db/phase2-staged/validation/07-negative-security-tests.sql
```

### Running Signed-Context & Integration Tests Against Disposable PG 18.7

Point the test environment variables (`DATABASE_URL`, `DATABASE_WEB_URL`, `DATABASE_STAFF_URL`, `DATABASE_WORKER_URL`, `DATABASE_AUTH_URL`, `RLS_CONTEXT_ENV`, `RLS_WEB_SIGNING_KEY_ID`, `RLS_WEB_SIGNING_KEY_HEX`, etc.) to the **disposable** PG 18.7 instance, then run:

```powershell
bunx --cwd apps/web vitest run src/server/signed-context.test.ts
bunx --cwd apps/web vitest run src/server/doku-checkout-privilege-boundary.rls.integration.test.ts
```

---

## 5. Validation History vs. Artifact Consolidation

### Historical Successful Validation (Prior to Consolidation)
- **Disposable PG 18.7 SQL Bundle & RLS Integration Run:** Executed full Drizzle `0000`–`0008` + Phase 2 bundle (`01`, `02`, `0009.up`, `0010.up`, `03`, `04`, `05`, `06`, `07`) with `ON_ERROR_STOP=1` against disposable `platform-ensu-postgres:18-postgis-3.7` (PG 18.7) -> exit code `0` (`ALL_PHASE2_SQL_APPLIED_OK`).
- **Targeted RLS Integration Suite:** `doku-checkout-privilege-boundary.rls.integration.test.ts` (5/5 tests passed, 0 skipped) against disposable PG 18.7.
- **Unit Suite:** `apps/web` unit tests (27/27 files, 379/379 tests passed, 0 skipped).

### Validation Performed During Artifact Consolidation
- Files were copied verbatim from the canonical validation bundle and verified via **SHA256 hash comparison** (zero SQL edits; mutating SQL was not re-executed during file relocation).
- Active database container `platform-ensu-postgres` and volume `platform_ensu_pg_data` remain **untouched**.

---

## 6. Open Production Cutover Blockers & Deferred Items

1. **Direct Financial DML Outside DOKU Booking Checkout:** `booking_transition_lifecycle(...)` and `post_balanced_ledger_journal(...)` do not yet exist; Wise `initiateWise1PTransferCore` still uses direct table access patterns pending its own RPC cutover.
2. **Direct Outbox Writes by Staff/Worker:** `enqueue_booking_notification(...)` does not yet exist; `app_web` has direct `INSERT` revoked.
3. **`availability_schedules` `INSERT`:** Column-level `INSERT` excludes `committed_capacity` (`WITH CHECK (committed_capacity = 0)`), pending inventory RPCs.
4. **`app_web` Retaining `ai.rag-sync`:** `admin-catalog.functions.ts` remains in `apps/web` until Staff BFF extraction.
5. **`app_boss` `CREATE ON DATABASE`:** Requires deploy-time `pgboss_owner` vs `app_boss` ownership decision.
6. **Complete `pg-boss` Table/Partition ACL Manifest:** Verify full partition/table ACLs in live PG 18.7 testing.
7. **v10.1 `0009`/`0010` Migration Number Collision:** Resolve numbering before registering staged migrations in `_journal.json`.
8. **Snapshot Key Replay Risk:** Any restored snapshot MUST rewrite `rls_internal.runtime_config` and replace all `rls_internal.signing_keys` rows.
