import { db, provinces, regions, withTenantContext } from '@encounter/db'
import { and, eq, ilike, or } from 'drizzle-orm'

import { resolveAnonymousVisitorHash } from './visitor-session.server'

export type DestinationSearchParams = {
  query?: string
  wave?: number
  locale?: 'id' | 'en'
}

export type DestinationSearchResult = {
  id: string
  slug: string
  name: string
  wave: number
}

export function normalizeDestinationQuery(query?: string): string | undefined {
  const trimmed = query?.trim()
  if (!trimmed) return undefined
  // Strip only an explicit trailing ", Indonesia" country qualifier; preserve other comma-separated terms.
  const withoutCountry = trimmed.replace(/,\s*indonesia$/i, '').trim()
  return withoutCountry || trimmed
}

export async function searchDestinations(
  { query, wave, locale }: DestinationSearchParams,
  deps: {
    dbClient?: typeof db
    runWithTenantContext?: typeof withTenantContext
  } = {},
): Promise<DestinationSearchResult[]> {
  const normalizedQuery = normalizeDestinationQuery(query)
  const dbClient = deps.dbClient ?? db
  const runWithTenantContext = deps.runWithTenantContext ?? withTenantContext

  const rows = await runWithTenantContext(
    dbClient,
    {
      actorRole: 'anonymous',
      visitorSessionHash: resolveAnonymousVisitorHash(),
    },
    async (tx) => {
      const pattern = normalizedQuery ? `%${normalizedQuery}%` : undefined
      return tx
        .select({
          id: regions.id,
          slug: regions.slug,
          nameId: regions.nameId,
          nameEn: regions.nameEn,
          expansionWave: regions.expansionWave,
        })
        .from(regions)
        .innerJoin(provinces, eq(regions.provinceId, provinces.id))
        .where(
          and(
            wave ? eq(regions.expansionWave, wave) : undefined,
            pattern
              ? or(
                  ilike(regions.nameId, pattern),
                  ilike(regions.nameEn, pattern),
                  ilike(regions.slug, pattern),
                  ilike(provinces.nameId, pattern),
                  ilike(provinces.nameEn, pattern),
                  ilike(provinces.slug, pattern),
                )
              : undefined,
          ),
        )
        .limit(12)
    },
  )

  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    name: locale === 'id' ? r.nameId : r.nameEn,
    wave: r.expansionWave,
  }))
}
