# Phase 2 Staged RLS & Signed-Context Developer Guide

This directory contains the staged Phase 2 PostgreSQL RLS trust-boundary artifacts:

- `migrations/`: Staged SQL migrations (`0009_suppliers_settlement_isolation`, `0010_doku_checkout_definer`) intentionally **excluded** from `packages/db/drizzle/meta/_journal.json` until the Phase 2 cutover sequence and v10.1 numbering collision are resolved.
- `validation/`: Canonical disposable PostgreSQL 18.7 bootstrap, policy, retirement, and negative-security-test bundle (`00`–`07`).

---

## 1. How Role-Specific Database Connections Work

`packages/db/src/index.ts` routes queries to dedicated `pg.Pool` instances per PostgreSQL login role (`LOGIN NOINHERIT`), avoiding `SET ROLE` or `SET SESSION AUTHORIZATION` on shared pools:

| Pool / Helper | Env Var | PostgreSQL Role | Purpose |
| --- | --- | --- | --- |
| `getWebDb()` | `DATABASE_WEB_URL` (fallback `DATABASE_URL`) | `app_web` | Traveler, supplier, and anonymous web requests |
| `getStaffDb()` | `DATABASE_STAFF_URL` | `app_staff` | CS, travel ops, and admin staff requests |
| `getWorkerDb()` | `DATABASE_WORKER_URL` | `app_worker` | Background worker jobs |
| `getAuthDb()` | `DATABASE_AUTH_URL` (fallback `DATABASE_URL`) | `app_auth` | Better Auth 7-table authentication pool |
| `createBossInstance()` | `DIRECT_DATABASE_URL` | `app_boss` | `pg-boss` queue management |

When `withTenantContext(db, ctx, fn)` is called with the default `db` proxy, it resolves `service = resolveServiceForActorRole(ctx.actorRole)` (`anonymous`/`traveler`/`supplier` -> `web`, `cs`/`travel_ops`/`admin` -> `staff`, `worker` -> `worker`) and selects the matching role pool.

---

## 2. How Signed Context Is Generated and Bound Transaction-Locally

1. `loadSigningKeyFromEnv(service, connectionString)` (`packages/db/src/signed-context.ts`) reads:
   - `RLS_<SERVICE>_SIGNING_KEY_ID` (1–64 chars matching `[a-z0-9_-]`)
   - `RLS_<SERVICE>_SIGNING_KEY_HEX` (`>= 64` hex chars / `>= 32` bytes, even length)
   - `RLS_CONTEXT_ENV` (`local | ci | staging | production`, falling back to `APP_DEPLOYMENT_ENVIRONMENT` with `preview` -> `staging`)
   - `RLS_CONTEXT_DATABASE` (or parsed from the pool connection string pathname)
2. `signTenantContextToken(ctx, keyConfig)` validates `ctx` against `service`, builds a short-lived payload (`ttlSeconds` default `30`, max `60`), binds `aud = "platform-ensu:<environment>:<databaseName>:<service>"`, and signs `v1:<kid>:<base64urlPayload>` with HMAC-SHA256.
3. `withTenantContext(...)` opens a PostgreSQL transaction and executes:
   `SELECT set_config('app.ctx_token', $token, true)` (`is_local = true` / `SET LOCAL`).
   Because it is transaction-local, pooled connections cannot leak tenant context across transactions.

---

## 3. Why `session_user` Must Match Signing-Key Authorization

Inside PostgreSQL, `rls_internal.verified_claims()` (owned by `rls_ctx_verifier`, `SECURITY DEFINER`) looks up `rls_internal.signing_keys` joined with `rls_internal.runtime_config` (`id = 1`) and requires:

- `k.kid = v_kid`
- `k.status IN ('active', 'verify_only')` and not expired (`valid_until`)
- `k.environment = cfg.environment`
- `k.database_name = current_database()` and `cfg.database_name = current_database()`
- `k.allowed_session_user = session_user`

Because `allowed_session_user` is checked against bare PostgreSQL `session_user`, a token signed with a `web` key (`app_web`) cannot be replayed on an `app_staff` or `app_worker` connection, and a `staff` key cannot be used on `app_web`.

---

## 4. How to Provision Environment-Specific Signing Keys Securely

- Never share signing keys across `local`, `ci`, `staging`, and `production`, and never commit real hex keys to `.env.example` or Git.
- Generate a distinct 32+ byte (64+ hex char) random secret per service (`web`, `staff`, `worker`) per environment.
- Insert matching rows into `rls_internal.signing_keys` (`kid`, `allowed_session_user`, `environment`, `database_name`, `status`, `hmac_key`) and configure `rls_internal.runtime_config` (`environment`, `database_name`) in the target database.
- Setting `RLS_*_SIGNING_KEY_ID` and `RLS_*_SIGNING_KEY_HEX` in `.env.local` alone does **not** provision the database — the corresponding `rls_internal.signing_keys` rows must exist in the connected PostgreSQL database.

---

## 5. Why a Missing Signing Key Must Fail Closed

`withTenantContext` never falls back to legacy unsigned GUCs (`app.user_id`, etc.) and never disables verification. If `RLS_<SERVICE>_SIGNING_KEY_ID` or `RLS_<SERVICE>_SIGNING_KEY_HEX` is missing/invalid, or if `rls_internal.verified_claims()` cannot verify the signature, audience, expiry, or `session_user` binding, `public.rls_ctx()` returns `NULL` / denies access so RLS policies and `SECURITY DEFINER` RPCs fail closed rather than running with unauthenticated or cross-tenant privileges.

---

## 6. Distinguishing an Environment Config Error from an Incomplete Phase 2 Cutover

- **Environment configuration error (Node/Bun side):** `loadSigningKeyFromEnv` throws immediately before opening a DB transaction, e.g.:
  `[db/rls] RLS_WEB_SIGNING_KEY_ID is missing or invalid (expected 1-64 chars of [a-z0-9_-]).`
  This means `.env.local` (or process env) lacks the required `RLS_*` variables.
- **Incomplete Phase 2 DB cutover (PostgreSQL side):** Even with valid `RLS_*` env vars set, connecting to a legacy `app_runtime` database that has not run Phase 2 cutover (`validation/01`–`06` and `migrations/0009`–`0010`) will fail because `rls_internal.signing_keys`, `public.rls_ctx()`, and roles `app_web`/`app_staff`/`app_worker`/`app_auth` do not exist in that database.
- **Do not** run the mutating `validation/` scripts against the active `platform-ensu-postgres` (`platform_ensu_dev`) container. Use a separate disposable PostgreSQL 18.7 instance for Phase 2 testing until the official cutover.
