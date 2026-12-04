import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import * as schema from './schema'
import {
  loadSigningKeyFromEnv,
  resolveServiceForActorRole,
  signTenantContextToken,
} from './signed-context'
import type {
  DbServiceRole,
  TenantActorRole,
  TenantContext,
} from './signed-context'

export type DbClient = NodePgDatabase<typeof schema>

export type {
  DbServiceRole,
  RlsRuntimeEnvironment,
  SignTenantContextOptions,
  SigningKeyConfig,
  TenantActorRole,
  TenantContext,
} from './signed-context'
export {
  getExpectedSessionUserForService,
  loadSigningKeyFromEnv,
  resolveDatabaseNameFromUrl,
  resolveRlsEnvironment,
  resolveServiceForActorRole,
  signTenantContextToken,
  validateTenantContextForService,
} from './signed-context'

export interface WithTenantContextOptions {
  ttlSeconds?: number
}

const globalForDb = globalThis as unknown as {
  pgPool?: Pool
  drizzleDb?: DbClient
  authPool?: Pool
  authDb?: DbClient
  rolePools?: Partial<Record<DbServiceRole, Pool>>
  roleDbs?: Partial<Record<DbServiceRole, DbClient>>
}

const dbConnectionStrings = new WeakMap<DbClient, string>()

function getDatabaseUrl(): string {
  const databaseUrl = process.env.DATABASE_URL?.trim()

  if (!databaseUrl) {
    throw new Error(
      'DATABASE_URL is not configured. Set DATABASE_URL in the environment (or root .env.local for local development).',
    )
  }

  return databaseUrl
}

export function getServiceDatabaseUrl(service: DbServiceRole): string {
  switch (service) {
    case 'web': {
      const url =
        process.env.DATABASE_WEB_URL?.trim() || process.env.DATABASE_URL?.trim()
      if (!url) {
        throw new Error(
          'DATABASE_WEB_URL (or DATABASE_URL) is not configured for the app_web pool.',
        )
      }
      return url
    }
    case 'staff': {
      const url = process.env.DATABASE_STAFF_URL?.trim()
      if (!url) {
        throw new Error(
          'DATABASE_STAFF_URL is not configured for the app_staff pool.',
        )
      }
      return url
    }
    case 'worker': {
      const url = process.env.DATABASE_WORKER_URL?.trim()
      if (!url) {
        throw new Error(
          'DATABASE_WORKER_URL is not configured for the app_worker pool.',
        )
      }
      return url
    }
  }
}

function resolveDefaultPoolMax(service?: DbServiceRole): number {
  const envVar =
    service === 'worker'
      ? process.env.DB_POOL_MAX_WORKER?.trim()
      : service === 'staff'
        ? process.env.DB_POOL_MAX_STAFF?.trim()
        : process.env.DB_POOL_MAX_WEB?.trim()
  const fallback = service === 'staff' ? 10 : service === 'worker' ? 15 : 20
  const parsed = envVar ? Number.parseInt(envVar, 10) : fallback
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export function createDbPool(max?: number, connectionString?: string): Pool {
  const newPool = new Pool({
    connectionString: connectionString ?? getDatabaseUrl(),
    max: max ?? resolveDefaultPoolMax(),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  })

  newPool.on('error', (error) => {
    console.error('[db] Unexpected error on idle PostgreSQL client:', error)
  })

  return newPool
}

export function createRoleDb(
  service: DbServiceRole,
  connectionString?: string,
  max?: number,
): { pool: Pool; db: DbClient } {
  const resolvedUrl = connectionString ?? getServiceDatabaseUrl(service)
  const pool = createDbPool(max ?? resolveDefaultPoolMax(service), resolvedUrl)
  const client = drizzle({ client: pool, schema })
  dbConnectionStrings.set(client, resolvedUrl)
  return { pool, db: client }
}

export function getAuthDatabaseUrl(): string {
  const url =
    process.env.DATABASE_AUTH_URL?.trim() || process.env.DATABASE_URL?.trim()
  if (!url) {
    throw new Error(
      'DATABASE_AUTH_URL (or DATABASE_URL) is not configured for the app_auth pool.',
    )
  }
  return url
}

export function createAuthDb(
  connectionString?: string,
  max?: number,
): { pool: Pool; db: DbClient } {
  const resolvedUrl = connectionString ?? getAuthDatabaseUrl()
  const envMax = process.env.DB_POOL_MAX_AUTH?.trim()
  const parsedMax = envMax ? Number.parseInt(envMax, 10) : 15
  const poolMax = max ?? (Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : 15)
  const pool = createDbPool(poolMax, resolvedUrl)
  const client = drizzle({ client: pool, schema })
  dbConnectionStrings.set(client, resolvedUrl)
  return { pool, db: client }
}

export function getAuthDb(): DbClient {
  if (!globalForDb.authDb) {
    const { pool, db: client } = createAuthDb()
    if (process.env.NODE_ENV !== 'production') {
      globalForDb.authPool = pool
    }
    globalForDb.authDb = client
  }
  return globalForDb.authDb
}

export function getDbForService(service: DbServiceRole): DbClient {
  if (!globalForDb.roleDbs) {
    globalForDb.roleDbs = {}
  }
  if (!globalForDb.rolePools) {
    globalForDb.rolePools = {}
  }

  const existing = globalForDb.roleDbs[service]
  if (existing) {
    return existing
  }

  const { pool, db: client } = createRoleDb(service)
  if (process.env.NODE_ENV !== 'production') {
    globalForDb.rolePools[service] = pool
  }
  globalForDb.roleDbs[service] = client
  return client
}

export function getWebDb(): DbClient {
  return getDbForService('web')
}

export function getStaffDb(): DbClient {
  return getDbForService('staff')
}

export function getWorkerDb(): DbClient {
  return getDbForService('worker')
}

export function getDbForActorRole(actorRole: TenantActorRole): DbClient {
  return getDbForService(resolveServiceForActorRole(actorRole))
}

export function getDb(): DbClient {
  if (!globalForDb.drizzleDb) {
    const connectionString = getDatabaseUrl()
    const pool = globalForDb.pgPool ?? createDbPool(undefined, connectionString)
    if (process.env.NODE_ENV !== 'production') {
      globalForDb.pgPool = pool
    }
    const client = drizzle({ client: pool, schema })
    dbConnectionStrings.set(client, connectionString)
    globalForDb.drizzleDb = client
  }
  return globalForDb.drizzleDb
}

export const db: DbClient = new Proxy({} as DbClient, {
  get(_target, prop, receiver) {
    const instance = getDb()
    const value = Reflect.get(instance, prop, receiver)
    return typeof value === 'function' ? value.bind(instance) : value
  },
})

function resolveOptionalConnectionString(
  targetDb: DbClient,
  service: DbServiceRole,
): string | undefined {
  const mapped = dbConnectionStrings.get(targetDb)
  if (mapped) {
    return mapped
  }
  try {
    return getServiceDatabaseUrl(service)
  } catch {
    return process.env.DATABASE_URL?.trim() || undefined
  }
}

/**
 * Executes a callback inside a PostgreSQL transaction bound to a short-lived,
 * HMAC-SHA256 signed `app.ctx_token` (`SET LOCAL` via `set_config(..., true)`).
 *
 * - Never falls back to legacy unsigned GUCs.
 * - Never uses `SET ROLE` or `SET SESSION AUTHORIZATION`; when called with the
 *   default `db` proxy, routes to the role-authenticated pool (`app_web`,
 *   `app_staff`, or `app_worker`) matching `ctx.actorRole`.
 * - Transaction-local `set_config` ensures pooled connections cannot leak
 *   context across transactions.
 */
export async function withTenantContext<T>(
  dbInstance: DbClient,
  ctx: TenantContext,
  fn: (tx: Parameters<Parameters<DbClient['transaction']>[0]>[0]) => Promise<T>,
  options?: WithTenantContextOptions,
): Promise<T> {
  const service = resolveServiceForActorRole(ctx.actorRole)
  const targetDb = dbInstance === db ? getDbForService(service) : dbInstance

  const keyConfig = loadSigningKeyFromEnv(
    service,
    resolveOptionalConnectionString(targetDb, service),
  )
  const token = signTenantContextToken(ctx, keyConfig, {
    ttlSeconds: options?.ttlSeconds,
  })

  return targetDb.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.ctx_token', ${token}, true)`)
    return fn(tx)
  })
}

export * from './schema'
export * from './boss-adapter'
