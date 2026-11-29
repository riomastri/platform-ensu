import { sql } from 'drizzle-orm'
import { drizzle  } from 'drizzle-orm/node-postgres'
import type {NodePgDatabase} from 'drizzle-orm/node-postgres';
import { Pool } from 'pg'
import * as schema from './schema'

export type DbClient = NodePgDatabase<typeof schema>

export type TenantActorRole =
  | 'traveler'
  | 'supplier'
  | 'cs'
  | 'travel_ops'
  | 'admin'
  | 'worker'
  | 'anonymous'

export interface TenantContext {
  actorRole: TenantActorRole
  userId?: string | null
  supplierId?: string | null
}

const globalForDb = globalThis as unknown as {
  pgPool?: Pool
  drizzleDb?: DbClient
}

function getDatabaseUrl(): string {
  const databaseUrl = process.env.DATABASE_URL?.trim()

  if (!databaseUrl) {
    throw new Error(
      'DATABASE_URL is not configured. Set DATABASE_URL in the environment (or root .env.local for local development).',
    )
  }

  return databaseUrl
}

function resolveDefaultPoolMax(): number {
  const raw = process.env.DB_POOL_MAX_WEB?.trim()
  const parsed = raw ? Number.parseInt(raw, 10) : 20
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 20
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

export function getDb(): DbClient {
  if (!globalForDb.drizzleDb) {
    const pool = globalForDb.pgPool ?? createDbPool()
    if (process.env.NODE_ENV !== 'production') {
      globalForDb.pgPool = pool
    }
    globalForDb.drizzleDb = drizzle({ client: pool, schema })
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

/**
 * Menjalankan callback dalam transaksi PostgreSQL dengan konteks RLS lokal (`SET LOCAL`).
 * Nilai `app.actor_role`, `app.current_user_id`, dan `app.current_supplier_id`
 * otomatis ter-reset ketika transaksi selesai dan koneksi dikembalikan ke pg.Pool.
 */
export async function withTenantContext<T>(
  dbInstance: DbClient,
  ctx: TenantContext,
  fn: (tx: Parameters<Parameters<DbClient['transaction']>[0]>[0]) => Promise<T>,
): Promise<T> {
  return dbInstance.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.actor_role', ${ctx.actorRole}, true), set_config('app.current_user_id', ${ctx.userId ?? ''}, true), set_config('app.current_supplier_id', ${ctx.supplierId ?? ''}, true)`,
    )
    return fn(tx)
  })
}

export * from './schema'
export * from './boss-adapter'
