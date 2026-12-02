import { provinces, regions } from '@encounter/db'
import { searchDestinationsDef } from '@encounter/domain/ai-guardrails'
import type { SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it, vi } from 'vitest'

import {
  normalizeDestinationQuery,
  searchDestinations,
} from '#/server/destination-search.server'

type ProvinceFixture = {
  id: string
  slug: string
  nameId: string
  nameEn: string
  expansionWave: number
  isBookable: boolean
}

type RegionFixture = {
  id: string
  provinceId: string
  slug: string
  nameId: string
  nameEn: string
  expansionWave: number
}

const PROVINCE_FIXTURES: ProvinceFixture[] = [
  {
    id: 'prov-sumbar',
    slug: 'west-sumatra',
    nameId: 'Sumatera Barat',
    nameEn: 'West Sumatra',
    expansionWave: 1,
    isBookable: true,
  },
  {
    id: 'prov-aceh',
    slug: 'aceh',
    nameId: 'Aceh',
    nameEn: 'Aceh',
    expansionWave: 2,
    isBookable: false,
  },
]

const REGION_FIXTURES: RegionFixture[] = [
  {
    id: 'reg-bukittinggi',
    provinceId: 'prov-sumbar',
    slug: 'bukittinggi',
    nameId: 'Bukittinggi',
    nameEn: 'Bukittinggi',
    expansionWave: 1,
  },
  {
    id: 'reg-tanah-datar',
    provinceId: 'prov-sumbar',
    slug: 'tanah-datar',
    nameId: 'Tanah Datar',
    nameEn: 'Tanah Datar',
    expansionWave: 1,
  },
  {
    id: 'reg-mentawai',
    provinceId: 'prov-sumbar',
    slug: 'mentawai',
    nameId: 'Kepulauan Mentawai',
    nameEn: 'Mentawai Islands',
    expansionWave: 2,
  },
  {
    id: 'reg-aceh-besar',
    provinceId: 'prov-aceh',
    slug: 'aceh-besar',
    nameId: 'Aceh Besar',
    nameEn: 'Aceh Besar',
    expansionWave: 1,
  },
]

const dialect = new PgDialect()

function resolveFixtureColumn(
  table: string,
  column: string,
  row: { regions: RegionFixture; provinces: ProvinceFixture },
): unknown {
  const source =
    table === 'regions'
      ? row.regions
      : table === 'provinces'
        ? row.provinces
        : undefined
  if (!source) {
    throw new Error(`Unexpected table in query: ${table}`)
  }

  const camelKey = column.replace(/_([a-z])/g, (_, c: string) =>
    c.toUpperCase(),
  )
  if (!(camelKey in source)) {
    throw new Error(`Unexpected column ${table}.${column}`)
  }
  return source[camelKey as keyof typeof source]
}

function ilikeMatch(value: unknown, pattern: unknown): boolean {
  if (typeof value !== 'string' || typeof pattern !== 'string') return false
  const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const regexStr = `^${escaped.replace(/%/g, '.*').replace(/_/g, '.')}$`
  return new RegExp(regexStr, 'i').test(value)
}

function evaluateSqlPredicate(
  sqlExpr: SQL | undefined,
  row: { regions: RegionFixture; provinces: ProvinceFixture },
): boolean {
  if (!sqlExpr) return true
  const { sql, params } = dialect.sqlToQuery(sqlExpr)
  let pos = 0

  function skipWs() {
    while (pos < sql.length && /\s/.test(sql[pos]!)) pos++
  }

  function parseIdent(): string {
    skipWs()
    if (sql[pos] !== '"') {
      throw new Error(`Expected quoted identifier at ${pos} in: ${sql}`)
    }
    pos++
    const start = pos
    while (pos < sql.length && sql[pos] !== '"') pos++
    const ident = sql.slice(start, pos)
    pos++
    return ident
  }

  function parseParam(): unknown {
    skipWs()
    if (sql[pos] !== '$') {
      throw new Error(`Expected $param at ${pos} in: ${sql}`)
    }
    pos++
    const start = pos
    while (pos < sql.length && /\d/.test(sql[pos]!)) pos++
    const index = Number(sql.slice(start, pos)) - 1
    return params[index]
  }

  function parseOr(): boolean {
    let result = parseAnd()
    while (true) {
      skipWs()
      if (sql.slice(pos, pos + 2).toLowerCase() === 'or' && /\s|\(/.test(sql[pos + 2] ?? '')) {
        pos += 2
        const rhs = parseAnd()
        result = result || rhs
      } else {
        break
      }
    }
    return result
  }

  function parseAnd(): boolean {
    let result = parseAtom()
    while (true) {
      skipWs()
      if (
        sql.slice(pos, pos + 3).toLowerCase() === 'and' &&
        /\s|\(/.test(sql[pos + 3] ?? '')
      ) {
        pos += 3
        const rhs = parseAtom()
        result = result && rhs
      } else {
        break
      }
    }
    return result
  }

  function parseAtom(): boolean {
    skipWs()
    if (sql[pos] === '(') {
      pos++
      const inner = parseOr()
      skipWs()
      if (sql[pos] !== ')') {
        throw new Error(`Expected ) at ${pos} in: ${sql}`)
      }
      pos++
      return inner
    }

    const table = parseIdent()
    skipWs()
    if (sql[pos] !== '.') {
      throw new Error(`Expected . at ${pos} in: ${sql}`)
    }
    pos++
    const column = parseIdent()
    const colValue = resolveFixtureColumn(table, column, row)

    skipWs()
    if (sql[pos] === '=') {
      pos++
      const expected = parseParam()
      return colValue === expected
    }
    if (sql.slice(pos, pos + 5).toLowerCase() === 'ilike') {
      pos += 5
      const pattern = parseParam()
      return ilikeMatch(colValue, pattern)
    }

    throw new Error(`Unsupported operator at ${pos} in: ${sql}`)
  }

  return parseOr()
}

function createFixtureTenantRunner(
  provinceRows: ProvinceFixture[] = PROVINCE_FIXTURES,
  regionRows: RegionFixture[] = REGION_FIXTURES,
) {
  const recorded = {
    actorRole: undefined as string | undefined,
    joinSql: '',
    whereSql: '',
    selectKeys: [] as string[],
    limitValue: undefined as number | undefined,
  }

  const runWithTenantContext = vi.fn(
    async (
      _dbClient: unknown,
      ctx: { actorRole: string },
      fn: (tx: never) => Promise<unknown>,
    ) => {
      recorded.actorRole = ctx.actorRole
      const fakeTx = {
        select(fields: Record<string, unknown>) {
          recorded.selectKeys = Object.keys(fields)
          return {
            from(fromTable: unknown) {
              expect(fromTable).toBe(regions)
              return {
                innerJoin(joinTable: unknown, joinOn: SQL) {
                  expect(joinTable).toBe(provinces)
                  recorded.joinSql = dialect.sqlToQuery(joinOn).sql
                  return {
                    where(whereExpr: SQL | undefined) {
                      recorded.whereSql = whereExpr
                        ? dialect.sqlToQuery(whereExpr).sql
                        : ''
                      return {
                        async limit(maxRows: number) {
                          recorded.limitValue = maxRows
                          const joined = regionRows
                            .map((r) => ({
                              regions: r,
                              provinces: provinceRows.find(
                                (p) => p.id === r.provinceId,
                              )!,
                            }))
                            .filter((pair) => Boolean(pair.provinces))

                          const matched = joined.filter((pair) =>
                            evaluateSqlPredicate(whereExpr, pair),
                          )

                          return matched.slice(0, maxRows).map(({ regions: r }) => ({
                            id: r.id,
                            slug: r.slug,
                            nameId: r.nameId,
                            nameEn: r.nameEn,
                            expansionWave: r.expansionWave,
                          }))
                        },
                      }
                    },
                  }
                },
              }
            },
          }
        },
      }
      return fn(fakeTx as never)
    },
  )

  return { runWithTenantContext, recorded }
}

describe('searchDestinations province-aware query', () => {
  it('matches parent province by nameEn and returns child regions only', async () => {
    const { runWithTenantContext, recorded } = createFixtureTenantRunner()

    const results = await searchDestinations(
      { query: 'West Sumatra', locale: 'en' },
      { runWithTenantContext: runWithTenantContext as never },
    )

    expect(recorded.actorRole).toBe('anonymous')
    expect(recorded.joinSql).toBe(
      '"regions"."province_id" = "provinces"."id"',
    )
    expect(recorded.limitValue).toBe(12)
    expect(results.map((r) => r.slug)).toEqual([
      'bukittinggi',
      'tanah-datar',
      'mentawai',
    ])
    expect(results.some((r) => r.slug === 'west-sumatra')).toBe(false)
    expect(results.some((r) => r.id === 'prov-sumbar')).toBe(false)
    expect(searchDestinationsDef.outputSchema.parse(results)).toEqual(results)
  })

  it('matches parent province by nameId with Indonesian region names', async () => {
    const { runWithTenantContext } = createFixtureTenantRunner()

    const results = await searchDestinations(
      { query: 'Sumatera Barat', locale: 'id' },
      { runWithTenantContext: runWithTenantContext as never },
    )

    expect(results).toEqual([
      { id: 'reg-bukittinggi', slug: 'bukittinggi', name: 'Bukittinggi', wave: 1 },
      { id: 'reg-tanah-datar', slug: 'tanah-datar', name: 'Tanah Datar', wave: 1 },
      {
        id: 'reg-mentawai',
        slug: 'mentawai',
        name: 'Kepulauan Mentawai',
        wave: 2,
      },
    ])
  })

  it('matches parent province by slug', async () => {
    const { runWithTenantContext } = createFixtureTenantRunner()

    const results = await searchDestinations(
      { query: 'west-sumatra', locale: 'en' },
      { runWithTenantContext: runWithTenantContext as never },
    )

    expect(results.map((r) => r.slug)).toEqual([
      'bukittinggi',
      'tanah-datar',
      'mentawai',
    ])
  })

  it('supports direct region name matching for Bukittinggi and Tanah Datar', async () => {
    const { runWithTenantContext } = createFixtureTenantRunner()

    const bukittinggi = await searchDestinations(
      { query: 'Bukittinggi', locale: 'en' },
      { runWithTenantContext: runWithTenantContext as never },
    )
    const tanahDatar = await searchDestinations(
      { query: 'Tanah Datar', locale: 'en' },
      { runWithTenantContext: runWithTenantContext as never },
    )

    expect(bukittinggi).toEqual([
      { id: 'reg-bukittinggi', slug: 'bukittinggi', name: 'Bukittinggi', wave: 1 },
    ])
    expect(tanahDatar).toEqual([
      { id: 'reg-tanah-datar', slug: 'tanah-datar', name: 'Tanah Datar', wave: 1 },
    ])
  })

  it('supports direct region slug matching', async () => {
    const { runWithTenantContext } = createFixtureTenantRunner()

    const results = await searchDestinations(
      { query: 'tanah-datar', locale: 'en' },
      { runWithTenantContext: runWithTenantContext as never },
    )

    expect(results).toEqual([
      { id: 'reg-tanah-datar', slug: 'tanah-datar', name: 'Tanah Datar', wave: 1 },
    ])
  })

  it('applies wave filter to child region expansionWave rather than province wave', async () => {
    const { runWithTenantContext, recorded } = createFixtureTenantRunner()

    const wave1InSumbar = await searchDestinations(
      { query: 'West Sumatra', wave: 1, locale: 'en' },
      { runWithTenantContext: runWithTenantContext as never },
    )
    expect(recorded.whereSql).toContain('"regions"."expansion_wave" = $1')
    expect(recorded.whereSql).not.toContain('"provinces"."expansion_wave"')
    expect(wave1InSumbar.map((r) => r.slug)).toEqual([
      'bukittinggi',
      'tanah-datar',
    ])

    // Aceh province is wave 2, while child Aceh Besar is wave 1 -> wave 1 must still return Aceh Besar.
    const wave1InAceh = await searchDestinations(
      { query: 'Aceh', wave: 1, locale: 'en' },
      { runWithTenantContext: runWithTenantContext as never },
    )
    expect(wave1InAceh.map((r) => r.slug)).toEqual(['aceh-besar'])
  })

  it('returns no duplicate regions when direct region and parent province matches overlap', async () => {
    const { runWithTenantContext } = createFixtureTenantRunner()

    const results = await searchDestinations(
      { query: 'Aceh', locale: 'en' },
      { runWithTenantContext: runWithTenantContext as never },
    )

    expect(results).toHaveLength(1)
    expect(results[0]?.slug).toBe('aceh-besar')
  })

  it('never exposes isBookable in geographic output', async () => {
    const { runWithTenantContext, recorded } = createFixtureTenantRunner()

    const results = await searchDestinations(
      { query: 'West Sumatra', locale: 'en' },
      { runWithTenantContext: runWithTenantContext as never },
    )

    expect(recorded.selectKeys).not.toContain('isBookable')
    for (const item of results) {
      expect(Object.keys(item).sort()).toEqual(['id', 'name', 'slug', 'wave'])
      expect('isBookable' in item).toBe(false)
    }
  })

  it('normalizes trailing ", Indonesia" country qualifier without discarding other terms', async () => {
    const { runWithTenantContext } = createFixtureTenantRunner()

    const results = await searchDestinations(
      { query: 'West Sumatra, Indonesia', locale: 'en' },
      { runWithTenantContext: runWithTenantContext as never },
    )

    expect(results.map((r) => r.slug)).toEqual([
      'bukittinggi',
      'tanah-datar',
      'mentawai',
    ])
    expect(normalizeDestinationQuery('Padang, West Sumatra')).toBe(
      'Padang, West Sumatra',
    )
    expect(normalizeDestinationQuery('   ')).toBeUndefined()
  })

  it('preserves omitted query behavior and enforces limit 12', async () => {
    const manyRegions: RegionFixture[] = Array.from({ length: 15 }, (_, i) => ({
      id: `reg-${i + 1}`,
      provinceId: 'prov-sumbar',
      slug: `region-${i + 1}`,
      nameId: `Wilayah ${i + 1}`,
      nameEn: `Region ${i + 1}`,
      expansionWave: 1,
    }))
    const { runWithTenantContext } = createFixtureTenantRunner(
      PROVINCE_FIXTURES,
      manyRegions,
    )

    const results = await searchDestinations(
      { locale: 'en' },
      { runWithTenantContext: runWithTenantContext as never },
    )

    expect(results).toHaveLength(12)
  })
})
