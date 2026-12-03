import {
  bookingStatusAuditLogs,
  bookings,
  inventoryHolds,
  itineraryOrders,
  notificationsOutbox,
  payments,
  type DbClient,
} from '@encounter/db'
import { describe, expect, it, vi } from 'vitest'

import { handlePaymentTimeoutJob } from '../../../worker/src/jobs/payment-timeout'

type BookingRow = {
  id: string
  bookingCode: string
  userId: string
  bookingStatus: string
}

type PaymentRow = {
  id: string
  bookingId: string | null
  provider: 'doku' | 'wise' | 'midtrans_port'
  paymentReconciliationStatus: 'PENDING' | 'MATCHED' | 'MANUAL_REVIEW' | 'REJECTED'
  paymentStatus: string
  actualReceivedIdr: number | null
}

type HoldRow = {
  id: string
  bookingId: string
  holdStatus: 'ACTIVE' | 'COMMITTED' | 'RELEASED'
  releasedAt: Date | null
}

type OrderRow = {
  id: string
  creditedToBookingId: string | null
  creditStatus: 'UNREDEEMED' | 'RESERVED' | 'REDEEMED'
}

function createTimeoutMockDb(initial: {
  booking: BookingRow
  payments?: PaymentRow[]
  hold?: HoldRow | null
  order?: OrderRow | null
}) {
  const state = {
    booking: { ...initial.booking },
    payments: (initial.payments ?? []).map((p) => ({ ...p })),
    hold: initial.hold ? { ...initial.hold } : null,
    order: initial.order ? { ...initial.order } : null,
    audits: [] as Record<string, unknown>[],
    outbox: [] as Record<string, unknown>[],
    lockOrder: [] as string[],
  }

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
                  result = [state.booking]
                } else if (table === inventoryHolds) {
                  if (chain._forUpdate) state.lockOrder.push('inventory_holds')
                  result = state.hold ? [state.hold] : []
                } else if (table === itineraryOrders) {
                  if (chain._forUpdate) state.lockOrder.push('itinerary_orders')
                  result = state.order ? [state.order] : []
                }
                return Promise.resolve(result).then(resolve, reject)
              },
            }
            return chain
          },
        })),
        update: vi.fn((table: unknown) => ({
          set: (vals: Record<string, unknown>) => ({
            where: vi.fn(async () => {
              if (table === bookings) {
                Object.assign(state.booking, vals)
              } else if (table === inventoryHolds && state.hold) {
                Object.assign(state.hold, vals)
              } else if (table === itineraryOrders && state.order) {
                Object.assign(state.order, vals)
              }
              return []
            }),
          }),
        })),
        insert: vi.fn((table: unknown) => ({
          values: vi.fn(async (vals: Record<string, unknown>) => {
            if (table === bookingStatusAuditLogs) {
              state.audits.push(vals)
            } else if (table === notificationsOutbox) {
              state.outbox.push(vals)
            }
            return []
          }),
        })),
      }
      return fn(tx)
    }),
  } as unknown as DbClient

  return { dbClient, state }
}

describe('Payment timeout credit protection (TASK 25.4.3)', () => {
  const bookingId = '01937a1b-0000-7000-8000-000000000010'

  it('expires ordinary unpaid booking, releases hold and credit, and is idempotent on duplicate run', async () => {
    const { dbClient, state } = createTimeoutMockDb({
      booking: {
        id: bookingId,
        bookingCode: 'ES-TO-01',
        userId: 'user-1',
        bookingStatus: 'AWAITING_PAYMENT',
      },
      payments: [
        {
          id: 'pay-pending',
          bookingId,
          provider: 'doku',
          paymentReconciliationStatus: 'PENDING',
          paymentStatus: 'INITIATED',
          actualReceivedIdr: null,
        },
      ],
      hold: {
        id: 'hold-1',
        bookingId,
        holdStatus: 'ACTIVE',
        releasedAt: null,
      },
      order: {
        id: 'order-1',
        creditedToBookingId: bookingId,
        creditStatus: 'RESERVED',
      },
    })

    await handlePaymentTimeoutJob(dbClient, { bookingId })
    await handlePaymentTimeoutJob(dbClient, { bookingId })

    expect(state.lockOrder.slice(0, 2)).toEqual(['payments', 'bookings'])
    expect(state.booking.bookingStatus).toBe('EXPIRED')
    expect(state.hold?.holdStatus).toBe('RELEASED')
    expect(state.order?.creditStatus).toBe('UNREDEEMED')
    expect(state.order?.creditedToBookingId).toBeNull()
    expect(state.audits).toHaveLength(1)
    expect(state.outbox).toHaveLength(1)
  })

  it('prevents credit release and booking expiry when payment is MATCHED', async () => {
    const { dbClient, state } = createTimeoutMockDb({
      booking: {
        id: bookingId,
        bookingCode: 'ES-TO-02',
        userId: 'user-1',
        bookingStatus: 'AWAITING_PAYMENT',
      },
      payments: [
        {
          id: 'pay-matched',
          bookingId,
          provider: 'doku',
          paymentReconciliationStatus: 'MATCHED',
          paymentStatus: 'SUCCESS',
          actualReceivedIdr: 5_000_000,
        },
      ],
      hold: {
        id: 'hold-2',
        bookingId,
        holdStatus: 'ACTIVE',
        releasedAt: null,
      },
      order: {
        id: 'order-2',
        creditedToBookingId: bookingId,
        creditStatus: 'RESERVED',
      },
    })

    await handlePaymentTimeoutJob(dbClient, { bookingId })

    expect(state.booking.bookingStatus).toBe('AWAITING_PAYMENT')
    expect(state.hold?.holdStatus).toBe('ACTIVE')
    expect(state.order?.creditStatus).toBe('RESERVED')
    expect(state.order?.creditedToBookingId).toBe(bookingId)
    expect(state.payments[0]?.paymentReconciliationStatus).toBe('MATCHED')
    expect(state.audits).toHaveLength(0)
  })

  it('prevents credit release when payment is MANUAL_REVIEW with actualReceivedIdr (IDR)', async () => {
    const { dbClient, state } = createTimeoutMockDb({
      booking: {
        id: bookingId,
        bookingCode: 'ES-TO-03',
        userId: 'user-1',
        bookingStatus: 'AWAITING_PAYMENT',
      },
      payments: [
        {
          id: 'pay-mr-idr',
          bookingId,
          provider: 'doku',
          paymentReconciliationStatus: 'MANUAL_REVIEW',
          paymentStatus: 'MANUAL_REVIEW_AMOUNT_MISMATCH',
          actualReceivedIdr: 4_500_000,
        },
      ],
      hold: {
        id: 'hold-3',
        bookingId,
        holdStatus: 'ACTIVE',
        releasedAt: null,
      },
      order: {
        id: 'order-3',
        creditedToBookingId: bookingId,
        creditStatus: 'RESERVED',
      },
    })

    await handlePaymentTimeoutJob(dbClient, { bookingId })

    expect(state.booking.bookingStatus).toBe('EXPIRED')
    expect(state.hold?.holdStatus).toBe('RELEASED')
    expect(state.order?.creditStatus).toBe('RESERVED')
    expect(state.order?.creditedToBookingId).toBe(bookingId)
    expect(state.payments[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(state.payments[0]?.actualReceivedIdr).toBe(4_500_000)
  })

  it('prevents credit release when payment is MANUAL_REVIEW with actualReceivedIdr === null (non-IDR)', async () => {
    const { dbClient, state } = createTimeoutMockDb({
      booking: {
        id: bookingId,
        bookingCode: 'ES-TO-04',
        userId: 'user-1',
        bookingStatus: 'AWAITING_PAYMENT',
      },
      payments: [
        {
          id: 'pay-mr-non-idr',
          bookingId,
          provider: 'doku',
          paymentReconciliationStatus: 'MANUAL_REVIEW',
          paymentStatus: 'MANUAL_REVIEW_CURRENCY_MISMATCH',
          actualReceivedIdr: null,
        },
      ],
      hold: {
        id: 'hold-4',
        bookingId,
        holdStatus: 'ACTIVE',
        releasedAt: null,
      },
      order: {
        id: 'order-4',
        creditedToBookingId: bookingId,
        creditStatus: 'RESERVED',
      },
    })

    await handlePaymentTimeoutJob(dbClient, { bookingId })

    expect(state.booking.bookingStatus).toBe('EXPIRED')
    expect(state.hold?.holdStatus).toBe('RELEASED')
    expect(state.order?.creditStatus).toBe('RESERVED')
    expect(state.order?.creditedToBookingId).toBe(bookingId)
    expect(state.payments[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(state.payments[0]?.paymentStatus).toBe(
      'MANUAL_REVIEW_CURRENCY_MISMATCH',
    )
    expect(state.payments[0]?.actualReceivedIdr).toBeNull()
  })
})
