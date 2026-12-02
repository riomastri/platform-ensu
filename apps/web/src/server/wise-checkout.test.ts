import { bookings, payments, rateLimitBuckets, type DbClient } from '@encounter/db'
import { generateWiseReferenceCode } from '@encounter/integrations/wise'
import { describe, expect, it, vi } from 'vitest'

import {
  CheckoutConflictError,
  CheckoutEligibilityError,
  buildWiseAttemptIdempotencyKey,
  initiateWise1pTransferCore,
} from './wise-checkout.server'

const FIXED_NOW = new Date('2026-12-02T10:00:00.000Z')

type BookingRow = {
  id: string
  bookingCode: string
  userId: string
  supplierId: string
  operatorTier: '1P' | '3P'
  grossTotalIdr: number
  pdfCreditAppliedIdr: number
  netPayableIdr: number
  bookingStatus: string
}

type PaymentRow = {
  id: string
  bookingId: string | null
  itineraryOrderId: string | null
  provider: 'doku' | 'wise' | 'midtrans_port'
  paymentChannel: string
  gatewayReference: string | null
  idempotencyKey: string
  wiseRefCode: string | null
  wiseQuoteExpiresAt: Date | null
  expectedIdr: number
  actualReceivedIdr: number | null
  paymentReconciliationStatus: 'PENDING' | 'MATCHED' | 'MANUAL_REVIEW' | 'REJECTED'
  paymentStatus: string
  paidAt: Date | null
}

function createWiseCheckoutMockDb(initial: {
  bookings: BookingRow[]
  payments?: PaymentRow[]
  rateLimitAllowed?: boolean
}) {
  const state = {
    bookings: initial.bookings.map((b) => ({ ...b })),
    payments: (initial.payments ?? []).map((p) => ({ ...p })),
    lockOrder: [] as string[],
  }

  let nextId = 1

  const dbClient = {
    transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        execute: vi.fn(async () => ({ rows: [] })),
        select: vi.fn(() => ({
          from: (table: unknown) => {
            const chain = {
              _forUpdate: false,
              where: vi.fn(() => chain),
              orderBy: vi.fn(() => chain),
              limit: vi.fn(() => chain),
              for: vi.fn(() => {
                chain._forUpdate = true
                return chain
              }),
              then: (
                resolve: (value: unknown) => unknown,
                reject?: (reason: unknown) => unknown,
              ) => {
                let result: unknown[] = []
                if (table === payments) {
                  if (chain._forUpdate) state.lockOrder.push('payments')
                  result = state.payments
                } else if (table === bookings) {
                  if (chain._forUpdate) state.lockOrder.push('bookings')
                  result = state.bookings
                }
                return Promise.resolve(result).then(resolve, reject)
              },
            }
            return chain
          },
        })),
        insert: vi.fn((table: unknown) => ({
          values: (vals: Record<string, unknown>) => {
            if (table === rateLimitBuckets) {
              return {
                onConflictDoUpdate: vi.fn(() => ({
                  returning: vi.fn(async () => [
                    {
                      windowStartedAt: FIXED_NOW,
                      requestCount:
                        initial.rateLimitAllowed === false ? 4 : 1,
                      blockedUntil: null,
                    },
                  ]),
                })),
              }
            }
            if (table === payments) {
              return {
                returning: vi.fn(async () => {
                  const row: PaymentRow = {
                    id: String(vals.id ?? `pay-${nextId++}`),
                    bookingId: (vals.bookingId as string | null) ?? null,
                    itineraryOrderId: null,
                    provider: vals.provider as PaymentRow['provider'],
                    paymentChannel: String(vals.paymentChannel),
                    gatewayReference: null,
                    idempotencyKey: String(vals.idempotencyKey),
                    wiseRefCode: (vals.wiseRefCode as string | null) ?? null,
                    wiseQuoteExpiresAt:
                      (vals.wiseQuoteExpiresAt as Date | null) ?? null,
                    expectedIdr: Number(vals.expectedIdr),
                    actualReceivedIdr: null,
                    paymentReconciliationStatus:
                      (vals.paymentReconciliationStatus as PaymentRow['paymentReconciliationStatus']) ??
                      'PENDING',
                    paymentStatus: String(vals.paymentStatus),
                    paidAt: null,
                  }
                  state.payments.push(row)
                  return [row]
                }),
              }
            }
            return { returning: vi.fn(async () => []) }
          },
        })),
      }
      return fn(tx)
    }),
  } as unknown as DbClient

  return { dbClient, state }
}

function makeEligibleBooking(overrides: Partial<BookingRow> = {}): BookingRow {
  return {
    id: '01937a1b-0000-7000-8000-000000000001',
    bookingCode: 'ES-2601-ABC123',
    userId: 'user-traveler-1',
    supplierId: 'sup-1p-1',
    operatorTier: '1P',
    grossTotalIdr: 20_000_000,
    pdfCreditAppliedIdr: 0,
    netPayableIdr: 20_000_000,
    bookingStatus: 'AWAITING_PAYMENT',
    ...overrides,
  }
}

describe('Wise 1P initiation hardening (TASK 25.4.3)', () => {
  it('derives attempt-specific idempotency key and CSV-compatible unique Wise reference', () => {
    const p1 = '01937a1b-2c3d-7e4f-8a5b-111111111111'
    const p2 = '01937a1b-2c3d-7e4f-8a5b-222222222222'

    const ref1 = generateWiseReferenceCode('ES-2601-ABC123', p1)
    const ref2 = generateWiseReferenceCode('ES-2601-ABC123', p2)

    expect(buildWiseAttemptIdempotencyKey(p1)).toBe(`wise-init:${p1}`)
    expect(ref1).not.toBe(ref2)
    expect(ref1).toMatch(/^ES-WISE-[A-Z0-9]+$/)
    expect(ref2).toMatch(/^ES-WISE-[A-Z0-9]+$/)
  })

  it('rejects unauthenticated actor', async () => {
    const { dbClient } = createWiseCheckoutMockDb({
      bookings: [makeEligibleBooking()],
    })

    await expect(
      initiateWise1pTransferCore(
        { bookingId: '01937a1b-0000-7000-8000-000000000001' },
        null,
        { dbClient, skipRateLimit: true },
      ),
    ).rejects.toThrow('Unauthorized.')
  })

  it('enforces checkout rate limit', async () => {
    const { dbClient } = createWiseCheckoutMockDb({
      bookings: [makeEligibleBooking()],
      rateLimitAllowed: false,
    })

    await expect(
      initiateWise1pTransferCore(
        { bookingId: '01937a1b-0000-7000-8000-000000000001' },
        { userId: 'user-traveler-1' },
        { dbClient, now: () => FIXED_NOW },
      ),
    ).rejects.toThrow('Too many checkout attempts')
  })

  it('locks payments before bookings and persists new Wise attempt', async () => {
    const { dbClient, state } = createWiseCheckoutMockDb({
      bookings: [makeEligibleBooking()],
    })

    const result = await initiateWise1pTransferCore(
      { bookingId: '01937a1b-0000-7000-8000-000000000001' },
      { userId: 'user-traveler-1' },
      { dbClient, now: () => FIXED_NOW, skipRateLimit: true },
    )

    expect(state.lockOrder).toEqual(['payments', 'bookings'])
    expect(result.payment.provider).toBe('wise')
    expect(result.payment.paymentStatus).toBe('AWAITING_WISE_TRANSFER')
    expect(result.payment.paymentReconciliationStatus).toBe('PENDING')
    expect(result.payment.idempotencyKey).toBe(
      `wise-init:${result.payment.id}`,
    )
    expect(result.payment.wiseRefCode).toMatch(/^ES-WISE-[A-Z0-9]+$/)
    expect(result.payment.wiseQuoteExpiresAt?.toISOString()).toBe(
      new Date(FIXED_NOW.getTime() + 30 * 60 * 1000).toISOString(),
    )
  })

  it('rejects ineligible 1P <= 15M, 3P bookings, and non-AWAITING_PAYMENT bookings', async () => {
    const lowAmount = createWiseCheckoutMockDb({
      bookings: [makeEligibleBooking({ netPayableIdr: 15_000_000 })],
    })
    await expect(
      initiateWise1pTransferCore(
        { bookingId: '01937a1b-0000-7000-8000-000000000001' },
        { userId: 'user-traveler-1' },
        { dbClient: lowAmount.dbClient, skipRateLimit: true },
      ),
    ).rejects.toBeInstanceOf(CheckoutEligibilityError)

    const tier3p = createWiseCheckoutMockDb({
      bookings: [makeEligibleBooking({ operatorTier: '3P' })],
    })
    await expect(
      initiateWise1pTransferCore(
        { bookingId: '01937a1b-0000-7000-8000-000000000001' },
        { userId: 'user-traveler-1' },
        { dbClient: tier3p.dbClient, skipRateLimit: true },
      ),
    ).rejects.toBeInstanceOf(CheckoutEligibilityError)

    const expiredBooking = createWiseCheckoutMockDb({
      bookings: [makeEligibleBooking({ bookingStatus: 'EXPIRED' })],
    })
    await expect(
      initiateWise1pTransferCore(
        { bookingId: '01937a1b-0000-7000-8000-000000000001' },
        { userId: 'user-traveler-1' },
        { dbClient: expiredBooking.dbClient, skipRateLimit: true },
      ),
    ).rejects.toBeInstanceOf(CheckoutEligibilityError)
  })

  it('reuses existing Wise PENDING attempt without regenerating ref or extending quote expiry', async () => {
    const originalExpiry = new Date('2026-12-02T10:15:00.000Z')
    const laterNow = new Date('2026-12-02T10:25:00.000Z')
    const { dbClient, state } = createWiseCheckoutMockDb({
      bookings: [makeEligibleBooking()],
      payments: [
        {
          id: 'pay-existing-wise',
          bookingId: '01937a1b-0000-7000-8000-000000000001',
          itineraryOrderId: null,
          provider: 'wise',
          paymentChannel: 'WISE_IDR_BANK_TRANSFER',
          gatewayReference: null,
          idempotencyKey: 'wise-init:pay-existing-wise',
          wiseRefCode: 'ES-WISE-EXISTING1',
          wiseQuoteExpiresAt: originalExpiry,
          expectedIdr: 20_000_000,
          actualReceivedIdr: null,
          paymentReconciliationStatus: 'PENDING',
          paymentStatus: 'AWAITING_WISE_TRANSFER',
          paidAt: null,
        },
      ],
    })

    const res = await initiateWise1pTransferCore(
      { bookingId: '01937a1b-0000-7000-8000-000000000001' },
      { userId: 'user-traveler-1' },
      { dbClient, now: () => laterNow, skipRateLimit: true },
    )

    expect(state.payments).toHaveLength(1)
    expect(res.payment.id).toBe('pay-existing-wise')
    expect(res.payment.wiseRefCode).toBe('ES-WISE-EXISTING1')
    expect(res.payment.wiseQuoteExpiresAt?.toISOString()).toBe(
      originalExpiry.toISOString(),
    )
  })

  it.each([
    ['DOKU PENDING', { provider: 'doku' as const, paymentReconciliationStatus: 'PENDING' as const, paymentStatus: 'INITIATED' }],
    ['DOKU CREATING_SESSION', { provider: 'doku' as const, paymentReconciliationStatus: 'PENDING' as const, paymentStatus: 'CREATING_SESSION' }],
    ['MATCHED', { provider: 'wise' as const, paymentReconciliationStatus: 'MATCHED' as const, paymentStatus: 'PAID' }],
    ['MANUAL_REVIEW', { provider: 'doku' as const, paymentReconciliationStatus: 'MANUAL_REVIEW' as const, paymentStatus: 'LATE_SUCCESS_AFTER_EXPIRED' }],
    ['REJECTED + EXPIRED', { provider: 'doku' as const, paymentReconciliationStatus: 'REJECTED' as const, paymentStatus: 'EXPIRED' }],
    ['Wise REJECTED + FAILED', { provider: 'wise' as const, paymentReconciliationStatus: 'REJECTED' as const, paymentStatus: 'FAILED' }],
  ])('blocks Wise initiation when existing payment is %s', async (_label, paymentOverride) => {
    const { dbClient, state } = createWiseCheckoutMockDb({
      bookings: [makeEligibleBooking()],
      payments: [
        {
          id: 'pay-blocking',
          bookingId: '01937a1b-0000-7000-8000-000000000001',
          itineraryOrderId: null,
          paymentChannel: 'DOKU_VA',
          gatewayReference: null,
          idempotencyKey: 'key-blocking',
          wiseRefCode: paymentOverride.provider === 'wise' ? 'ES-WISE-BLOCK1' : null,
          wiseQuoteExpiresAt: null,
          expectedIdr: 20_000_000,
          actualReceivedIdr: null,
          paidAt: null,
          ...paymentOverride,
        },
      ],
    })

    await expect(
      initiateWise1pTransferCore(
        { bookingId: '01937a1b-0000-7000-8000-000000000001' },
        { userId: 'user-traveler-1' },
        { dbClient, now: () => FIXED_NOW, skipRateLimit: true },
      ),
    ).rejects.toBeInstanceOf(CheckoutConflictError)

    expect(state.payments).toHaveLength(1)
  })

  it('allows new Wise attempt after DOKU REJECTED + FAILED while preserving failed row', async () => {
    const { dbClient, state } = createWiseCheckoutMockDb({
      bookings: [makeEligibleBooking()],
      payments: [
        {
          id: 'pay-doku-failed',
          bookingId: '01937a1b-0000-7000-8000-000000000001',
          itineraryOrderId: null,
          provider: 'doku',
          paymentChannel: 'DOKU_CHECKOUT',
          gatewayReference: 'DOKU-FAILED-1',
          idempotencyKey: 'doku-chk:pay-doku-failed',
          wiseRefCode: null,
          wiseQuoteExpiresAt: null,
          expectedIdr: 20_000_000,
          actualReceivedIdr: null,
          paymentReconciliationStatus: 'REJECTED',
          paymentStatus: 'FAILED',
          paidAt: null,
        },
      ],
    })

    const res = await initiateWise1pTransferCore(
      { bookingId: '01937a1b-0000-7000-8000-000000000001' },
      { userId: 'user-traveler-1' },
      { dbClient, now: () => FIXED_NOW, skipRateLimit: true },
    )

    expect(state.payments).toHaveLength(2)
    expect(state.payments[0]?.paymentStatus).toBe('FAILED')
    expect(res.payment.provider).toBe('wise')
    expect(res.payment.paymentReconciliationStatus).toBe('PENDING')
  })
})
