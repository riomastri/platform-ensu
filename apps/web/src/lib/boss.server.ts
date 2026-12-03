import '@tanstack/react-start/server-only'

import { asPgBossDb } from '@encounter/db'
import { PgBoss } from 'pg-boss'

type DrizzleTx = Parameters<typeof asPgBossDb>[0]

let cachedBoss: PgBoss | null = null

export function getWebBoss(): PgBoss {
  if (!cachedBoss) {
    const connectionString =
      process.env.DIRECT_DATABASE_URL?.trim() ||
      process.env.DATABASE_URL?.trim()
    if (!connectionString) {
      throw new Error(
        '[web/boss] DATABASE_URL or DIRECT_DATABASE_URL is required.',
      )
    }
    cachedBoss = new PgBoss({
      connectionString,
      max: 2,
    })
  }
  return cachedBoss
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
  const boss = getWebBoss()
  return boss.send(queueName, data, {
    ...options,
    db: asPgBossDb(tx as DrizzleTx),
  })
}
