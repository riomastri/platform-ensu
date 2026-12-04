import { randomUUID } from 'node:crypto'

import { bookings } from '@encounter/db'
import type { DbClient } from '@encounter/db'
import * as schema from '@encounter/db/schema'
import { getTableColumns } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pg-proxy'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { initiateDokuCheckoutCore } from './doku-checkout.server'
import type { DokuCheckoutDeps } from './doku-checkout.server'
import {
  loadAdminCatalogTx,
  loadSupplierDashboardTx,
  updateSupplierKybTx,
} from './supplier-projections.server'
import type { TenantTx } from './supplier-projections.server'

const PREV_ENV: Record<string, string | undefined> = {}
const TEST_ENV = {
  RLS_CONTEXT_ENV: 'local',
  RLS_CONTEXT_DATABASE: 'unit_test_db',
  RLS_WEB_SIGNING_KEY_ID: 'web-unit-1',
  RLS_WEB_SIGNING_KEY_HEX: 'a'.repeat(64),
}

beforeAll(() => {
  for (const [k, v] of Object.entries(TEST_ENV)) {
    PREV_ENV[k] = process.env[k]
    process.env[k] = v
  }
})

afterAll(() => {
  for (const [k, prev] of Object.entries(PREV_ENV)) {
    if (prev === undefined) delete process.env[k]
    else process.env[k] = prev
  }
})

/**
 * No-database unit tests (drizzle pg-proxy). They capture the SQL that the application
 * actually emits and the shape it returns, proving that:
 *  - browser-facing supplier projections never select/return settlement credentials;
 *  - DOKU checkout never reads public.suppliers directly and obtains settlement data only
 *    through public.get_doku_settlement_for_booking(), in both settlement modes.
 * The database-side privilege/signed-context guarantees are verified in
 * 07-negative-security-tests.sql (Part D) against the disposable PostgreSQL 18 container.
 */

const SETTLEMENT_COLUMNS = ['bank_account_settlement_id', 'doku_sub_account_profile_id']
const SETTLEMENT_KEYS = ['bankAccountSettlementId', 'dokuSubAccountProfileId']

interface Captured {
  sql: string
  method: string
}

function expectNoSettlement(value: unknown) {
  const json = JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
  for (const key of [...SETTLEMENT_KEYS, ...SETTLEMENT_COLUMNS, 'pksSignedAt']) {
    expect(json).not.toContain(key)
  }
}

function selectColumnCount(sqlText: string): number {
  const m = /^select (.*?) from /is.exec(sqlText)
  return m ? m[1].split(',').length : 0
}

describe('supplier response minimization', () => {
  function makeProxyTx(supplierRowFor: (sqlText: string) => unknown[] | null) {
    const captured: Captured[] = []
    const proxyDb = drizzle(
      async (sqlText, _params, method) => {
        captured.push({ sql: sqlText, method })
        const lower = sqlText.toLowerCase()
        if (/(^select .* from "suppliers"|^update "suppliers")/s.test(lower)) {
          const row = supplierRowFor(sqlText)
          return { rows: row ? [row] : [] }
        }
        return { rows: [] }
      },
      { schema },
    )
    return { tx: proxyDb as unknown as TenantTx, captured }
  }

  const fakeRow = (sqlText: string) =>
    Array.from({ length: selectColumnCount(sqlText) }, (_v, i) =>
      i === 0 ? randomUUID() : 'v',
    )

  it('supplier dashboard selects and returns only the minimal supplier projection', async () => {
    const { tx, captured } = makeProxyTx((s) => {
      const row = fakeRow(s)
      // Booleans / enum positions are irrelevant here; only key set matters.
      return row
    })
    const result = await loadSupplierDashboardTx(tx, randomUUID())

    const supplierSql = captured.find((c) => /from "suppliers"/i.test(c.sql))!.sql
    for (const col of SETTLEMENT_COLUMNS) expect(supplierSql).not.toContain(col)
    expect(supplierSql).not.toContain('pks_signed_at')
    expect(supplierSql).not.toContain('"organization_id"')
    expect(Object.keys(result.supplier ?? {}).sort()).toEqual(
      ['displayName', 'id', 'isActive', 'isUrgentApproved', 'kybStatus'].sort(),
    )
    expectNoSettlement(result)
  })

  it('admin catalog selects only id/displayName/kybStatus/isActive/isUrgentApproved and uses createdAt for ordering only', async () => {
    const { tx, captured } = makeProxyTx(fakeRow)
    const result = await loadAdminCatalogTx(tx)

    const supplierSql = captured.find((c) => /from "suppliers"/i.test(c.sql))!.sql
    const selectList = /^select (.*?) from /is.exec(supplierSql)![1]
    for (const col of SETTLEMENT_COLUMNS) expect(supplierSql).not.toContain(col)
    expect(selectList).not.toContain('created_at')
    expect(selectList).not.toContain('pks_signed_at')
    expect(supplierSql).toMatch(/order by "suppliers"\."created_at" desc/i)
    expect(result.suppliers).toHaveLength(1)
    expect(Object.keys(result.suppliers[0]).sort()).toEqual(
      ['displayName', 'id', 'isActive', 'isUrgentApproved', 'kybStatus'].sort(),
    )
    expectNoSettlement(result.suppliers)
  })

  it('KYB mutation touches only the three KYB columns and returns only { id }', async () => {
    const id = randomUUID()
    const { tx, captured } = makeProxyTx(() => [id])
    const result = await updateSupplierKybTx(tx, {
      supplierId: id,
      kybStatus: 'APPROVED',
      isActive: true,
      isUrgentApproved: true,
    })

    const updateSql = captured.find((c) => /^update "suppliers"/i.test(c.sql))!.sql
    expect(updateSql).toMatch(/set "kyb_status" = \$\d+, "is_active" = \$\d+, "is_urgent_approved" = \$\d+ where/i)
    expect(updateSql).toMatch(/returning "id"$/i)
    for (const col of SETTLEMENT_COLUMNS) expect(updateSql).not.toContain(col)
    expect(result).toEqual({ id })
    expectNoSettlement(result)
  })
})

describe('DOKU checkout settlement access via definer function', () => {
  const travelerId = 'traveler-unit'
  const bookingId = randomUUID()

  function bookingRowFor(operatorTier: '1P' | '3P') {
    const obj: Record<string, unknown> = {
      id: bookingId,
      bookingCode: 'ES-UNIT-1',
      userId: travelerId,
      experienceId: randomUUID(),
      supplierId: randomUUID(),
      serviceStartDate: '2026-12-20',
      serviceEndDate: '2026-12-21',
      scheduledEndAt: new Date('2026-12-21T10:00:00Z').toISOString(),
      operatorTier,
      bookedPaxCount: 2,
      bookedUnitCount: 1,
      unitPriceIdr: 1_500_000,
      grossTotalIdr: 3_000_000,
      pdfCreditAppliedIdr: 0,
      netPayableIdr: 3_000_000,
      commissionRateBps: 1000,
      platformCommissionIdr: 300_000,
      supplierNetIdr: 2_700_000,
      communityShareIdr: 0,
      assumedMdrCeilingIdr: 0,
      affiliateCommissionIdr: 0,
      cancelPolicySnapshotJson: {},
      productPolicyVersion: 1,
      bookingStatus: 'AWAITING_PAYMENT',
      settlementStatus: 'UNPAID',
      reviewStatus: 'NOT_ELIGIBLE',
      createdAt: new Date('2026-12-01T00:00:00Z').toISOString(),
    }
    return Object.keys(getTableColumns(bookings)).map((k) => obj[k] ?? null)
  }

  function makeHarness(opts: {
    tier: '1P' | '3P'
    settlement?: { bank: string | null; sub: string | null }
    functionError?: Error
  }) {
    const captured: Captured[] = []
    const proxyDb = drizzle(
      async (sqlText, _params, method) => {
        captured.push({ sql: sqlText, method })
        const lower = sqlText.toLowerCase()
        if (lower.includes('prepare_doku_booking_checkout')) {
          const paymentId = randomUUID()
          const fnRows = [
            {
              mode: 'CALL_DOKU',
              payment_id: paymentId,
              gateway_reference: `DOKU-${paymentId}`,
              idempotency_key: `doku-chk:${paymentId}`,
              net_payable_idr: 3_000_000,
              existing_checkout_url: null,
              checkout_url: null,
              operator_tier: opts.tier,
              supplier_net_idr: 2_700_000,
            },
          ]
          return { rows: Object.assign(fnRows, { rows: fnRows }) }
        }
        if (lower.includes('persist_doku_checkout_response')) {
          return { rows: [] }
        }
        if (lower.includes('get_doku_settlement_for_booking')) {
          if (opts.functionError) throw opts.functionError
          const fnRows = opts.settlement
            ? [
                {
                  bank_account_settlement_id: opts.settlement.bank,
                  doku_sub_account_profile_id: opts.settlement.sub,
                },
              ]
            : []
          // drizzle pg-proxy returns the bare rows array for raw `tx.execute`, whereas
          // node-postgres (production) returns a QueryResult with `.rows`. Mimic QueryResult.
          return { rows: Object.assign(fnRows, { rows: fnRows }) }
        }
        if (/^select .* from "bookings"/s.test(lower)) {
          return { rows: [bookingRowFor(opts.tier)] }
        }
        return { rows: [] }
      },
      { schema },
    )
    const dbClient = {
      transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(proxyDb),
    } as unknown as DbClient
    const gateway = {
      createHostedCheckout: vi.fn(async () => ({
        checkoutUrl: 'https://sandbox.doku.test/checkout/abc',
        checkoutExpiresAt: new Date('2026-12-05T00:00:00Z'),
      })),
      queryTransactionStatus: vi.fn(),
    }
    return { captured, dbClient, gateway }
  }

  function deps(h: ReturnType<typeof makeHarness>, mode: DokuCheckoutDeps['settlementMode']): DokuCheckoutDeps {
    return {
      dbClient: h.dbClient,
      gateway: h.gateway as unknown as DokuCheckoutDeps['gateway'],
      settlementMode: mode,
      skipRateLimit: true,
      now: () => new Date('2026-12-04T00:00:00Z'),
    }
  }

  const actor = { userId: travelerId, name: 'T', email: 't@example.com' }
  const settlementCalls = (c: Captured[]) =>
    c.filter((x) => x.sql.toLowerCase().includes('get_doku_settlement_for_booking'))

  it('SUB_ACCOUNT_V2: resolves the sub-account profile through the definer function, never from public.suppliers', async () => {
    const h = makeHarness({ tier: '1P', settlement: { bank: 'BANK-1', sub: 'SUBACC-1' } })
    const out = await initiateDokuCheckoutCore({ bookingId }, actor, deps(h, 'SUB_ACCOUNT_V2'))

    expect(out.checkoutUrl).toBe('https://sandbox.doku.test/checkout/abc')
    expect(h.captured.some((c) => /from "suppliers"/i.test(c.sql))).toBe(false)
    expect(settlementCalls(h.captured)).toHaveLength(1)
    expect(settlementCalls(h.captured)[0].sql).toContain('public.get_doku_settlement_for_booking(')
    // Function is called after prepare_doku_booking_checkout, before the DOKU call.
    const idx = (re: RegExp) => h.captured.findIndex((c) => re.test(c.sql.toLowerCase()))
    expect(idx(/prepare_doku_booking_checkout/)).toBeGreaterThanOrEqual(0)
    expect(idx(/prepare_doku_booking_checkout/)).toBeLessThan(idx(/get_doku_settlement_for_booking/))

    expect(h.gateway.createHostedCheckout).toHaveBeenCalledTimes(1)
    const arg = (h.gateway.createHostedCheckout.mock.calls as unknown as Array<[Record<string, unknown>]>)[0][0]
    expect(arg.subAccountProfileId).toBe('SUBACC-1')
    expect(arg.holdSettlement).toBe(false)
    expect(arg.splitFixTarget).toBeUndefined()
    expect(out).toEqual({
      paymentId: expect.any(String),
      checkoutUrl: 'https://sandbox.doku.test/checkout/abc',
    })
    expectNoSettlement(out)
  })

  it('HOLD_RELEASE + 3P: split-fix target uses the function result and no sub-account profile is sent', async () => {
    const h = makeHarness({ tier: '3P', settlement: { bank: 'BANK-3P', sub: 'SUBACC-3P' } })
    const out = await initiateDokuCheckoutCore({ bookingId }, actor, deps(h, 'HOLD_RELEASE'))

    expect(h.captured.some((c) => /from "suppliers"/i.test(c.sql))).toBe(false)
    expect(settlementCalls(h.captured)).toHaveLength(1)
    const arg = (h.gateway.createHostedCheckout.mock.calls as unknown as Array<[Record<string, unknown>]>)[0][0]
    expect(arg.holdSettlement).toBe(true)
    expect(arg.subAccountProfileId).toBeUndefined()
    expect(arg.splitFixTarget).toEqual({ accountId: 'BANK-3P', amountIdr: 2_700_000n })
    expectNoSettlement(out)
  })

  it('HOLD_RELEASE + 1P: settlement credentials are not fetched at all (least privilege)', async () => {
    const h = makeHarness({ tier: '1P', settlement: { bank: 'BANK-1P', sub: 'SUBACC-1P' } })
    await initiateDokuCheckoutCore({ bookingId }, actor, deps(h, 'HOLD_RELEASE'))

    expect(settlementCalls(h.captured)).toHaveLength(0)
    expect(h.captured.some((c) => /from "suppliers"/i.test(c.sql))).toBe(false)
    const arg = (h.gateway.createHostedCheckout.mock.calls as unknown as Array<[Record<string, unknown>]>)[0][0]
    expect(arg.holdSettlement).toBe(true)
    expect(arg.subAccountProfileId).toBeUndefined()
    expect(arg.splitFixTarget).toBeUndefined()
  })

  it('SUB_ACCOUNT_V2 with a NULL sub-account profile omits it from the DOKU payload', async () => {
    const h = makeHarness({ tier: '1P', settlement: { bank: 'BANK-1', sub: null } })
    await initiateDokuCheckoutCore({ bookingId }, actor, deps(h, 'SUB_ACCOUNT_V2'))
    const arg = (h.gateway.createHostedCheckout.mock.calls as unknown as Array<[Record<string, unknown>]>)[0][0]
    expect(arg.subAccountProfileId).toBeUndefined()
  })

  it('fails closed: a denied/unavailable settlement function aborts checkout before any DOKU call', async () => {
    const denied = Object.assign(new Error('DOKU_SETTLEMENT_UNAVAILABLE'), { code: '42501' })
    const h = makeHarness({ tier: '3P', functionError: denied })
    await expect(
      initiateDokuCheckoutCore({ bookingId }, actor, deps(h, 'SUB_ACCOUNT_V2')),
    ).rejects.toThrow()
    expect(h.gateway.createHostedCheckout).not.toHaveBeenCalled()
  })

  it('fails closed: an empty function result aborts checkout before any DOKU call', async () => {
    const h = makeHarness({ tier: '3P' })
    await expect(
      initiateDokuCheckoutCore({ bookingId }, actor, deps(h, 'HOLD_RELEASE')),
    ).rejects.toThrow('DOKU settlement target is unavailable.')
    expect(h.gateway.createHostedCheckout).not.toHaveBeenCalled()
  })
})
