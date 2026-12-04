import { asPgBossDb, createDbPool } from '@encounter/db'
import * as schema from '@encounter/db/schema'
import { drizzle } from 'drizzle-orm/node-postgres'
import { PgBoss } from 'pg-boss'
import type { DbClient } from '@encounter/db'
import type { EnqueueJobInTxFn } from '@encounter/domain/payments'

export const WORKER_QUEUES = {
  BOOKING_REVIEW_TIMEOUT: 'booking.review-timeout',
  BOOKING_PAYMENT_TIMEOUT: 'booking.payment-timeout',
  VOUCHER_GENERATE_PDF: 'voucher.generate-pdf',
  ITINERARY_GENERATE_PDF: 'itinerary.generate-pdf',
  NOTIFY_DISPATCH: 'notify.dispatch',
  DOKU_RECONCILE: 'doku.reconcile',
  WISE_POLL_MUTATIONS: 'wise.poll-mutations',
  COMPLAINT_WINDOW_ELAPSED: 'settlement.complaint-window-elapsed',
  AI_RAG_SYNC: 'ai.rag-sync',
} as const

export function createWorkerPool() {
  const rawMax = process.env.DB_POOL_MAX_WORKER?.trim()
  const max = rawMax ? Number.parseInt(rawMax, 10) : 15
  const connectionString =
    process.env.DATABASE_WORKER_URL?.trim() || process.env.DATABASE_URL?.trim()
  return createDbPool(
    Number.isFinite(max) && max > 0 ? max : 15,
    connectionString,
  )
}

export function createWorkerDb(
  pool: ReturnType<typeof createWorkerPool>,
): DbClient {
  return drizzle({ client: pool, schema })
}

export function createBossInstance(): PgBoss {
  const connectionString =
    process.env.DIRECT_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim()

  if (!connectionString) {
    throw new Error(
      '[worker] DATABASE_URL or DIRECT_DATABASE_URL is required for pg-boss.',
    )
  }

  return new PgBoss({
    connectionString,
    max: 5,
  })
}

type PgBossTx = Parameters<typeof asPgBossDb>[0]

let cachedWorkerBoss: PgBoss | null = null

export function createBossEnqueueJob(boss: PgBoss): EnqueueJobInTxFn {
  return async (tx, queueName, data, options) => {
    return boss.send(queueName, data, {
      ...options,
      db: asPgBossDb(tx as PgBossTx),
    })
  }
}

export async function enqueueJobInTx(
  tx: unknown,
  queueName: string,
  data: object,
  options?: {
    singletonKey?: string
    startAfter?: Date | number | string
    retryLimit?: number
    retryBackoff?: boolean
  },
): Promise<string | null> {
  if (!cachedWorkerBoss) {
    cachedWorkerBoss = createBossInstance()
  }
  return cachedWorkerBoss.send(queueName, data, {
    ...options,
    db: asPgBossDb(tx as PgBossTx),
  })
}
