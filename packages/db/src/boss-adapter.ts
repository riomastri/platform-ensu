export interface PgBossDb {
  executeSql: (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }>
}

interface DrizzleTxWithClient {
  $client?: {
    query: (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }>
  }
}

/**
 * Mengadaptasi transaksi Drizzle node-postgres agar dapat dipakai langsung oleh pg-boss v12
 * (`boss.send(..., { db: asPgBossDb(tx) })`) dalam transaksi atomik yang sama.
 */
export function asPgBossDb(tx: DrizzleTxWithClient): PgBossDb {
  return {
    async executeSql(text: string, values?: unknown[]) {
      if (!tx.$client || typeof tx.$client.query !== 'function') {
        throw new Error(
          '[db/boss-adapter] Drizzle transaction does not expose $client.query for pg-boss.',
        )
      }
      const result = await tx.$client.query(text, values ?? [])
      return { rows: result.rows }
    },
  }
}
