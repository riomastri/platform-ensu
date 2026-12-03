import {
  availabilitySchedules,
  bookingStatusAuditLogs,
  bookings,
  inventoryHoldSchedules,
  inventoryHolds,
  itineraryOrders,
  ledgerEntries,
  notificationsOutbox,
  payments,
  type DbClient,
} from '@encounter/db'
import { describe, expect, it, vi } from 'vitest'

import { reconcileWiseManualCore } from './wise-reconciliation.server'

const FIXED_NOW = new Date('2026-12-02T10:00:00.000Z')

type PaymentRow = {
  id: string
  bookingId: string | null
  itineraryOrderId: string | null
  provider: 'doku' | 'wise' | 'midtrans_port'
  paymentChannel: string
  gatewayReference: string | null
  wiseRefCode: string | null
  idempotencyKey: string
  dokuRequestId: string | null
  splitSettlementStatus:
    | 'NOT_APPLICABLE'
    | 'PENDING_CONFIG'
    | 'APPLIED'
    | 'FALLBACK_DEFAULT_ACCOUNT'
    | 'RECONCILED'
  expectedIdr: number
  actualReceivedIdr: number | null
  paymentReconciliationStatus: 'PENDING' | 'MATCHED' | 'MANUAL_REVIEW' | 'REJECTED'
  paymentStatus: string
  paidAt: Date | null
}

type BookingRow = {
  id: string
  bookingCode: string
  userId: string
  supplierId: string
  operatorTier: '1P' | '3P'
  grossTotalIdr: number
  pdfCreditAppliedIdr: number
  netPayableIdr: number
  platformCommissionIdr: number
  supplierNetIdr: number
  communityShareIdr: number
  bookingStatus: string
  settlementStatus: string
  webVoucherCode: string | null
  webVoucherToken: string | null
}

type HoldRow = {
  id: string
  bookingId: string
  holdStatus: 'ACTIVE' | 'COMMITTED' | 'RELEASED'
  expiresAt: Date
  releasedAt: Date | null
}

type HoldScheduleRow = {
  id: string
  holdId: string
  scheduleId: string
  quantity: number
}

type ScheduleRow = {
  id: string
  committedCapacity: number
  totalCapacity: number
}

type ItineraryOrderRow = {
  id: string
  creditedToBookingId: string | null
  creditStatus: 'UNREDEEMED' | 'RESERVED' | 'REDEEMED'
  orderStatus: string
}

function createWiseHarness(initial: {
  payments: PaymentRow[]
  bookings: BookingRow[]
  holds?: HoldRow[]
  holdSchedules?: HoldScheduleRow[]
  schedules?: ScheduleRow[]
  itineraryOrders?: ItineraryOrderRow[]
}) {
  const state = {
    payments: initial.payments.map((p) => ({ ...p })),
    bookings: initial.bookings.map((b) => ({ ...b })),
    holds: (initial.holds ?? []).map((h) => ({ ...h })),
    holdSchedules: (initial.holdSchedules ?? []).map((hs) => ({ ...hs })),
    schedules: (initial.schedules ?? []).map((s) => ({ ...s })),
    itineraryOrders: (initial.itineraryOrders ?? []).map((o) => ({ ...o })),
    auditLogs: [] as Record<string, unknown>[],
    ledgerRows: [] as Record<string, unknown>[],
    outboxRows: [] as Record<string, unknown>[],
    enqueuedJobs: [] as { queue: string; data: object }[],
  }

  function extractStrings(cond: unknown): string[] {
    const out: string[] = []
    const walk = (node: unknown) => {
      if (!node) return
      if (Array.isArray(node)) {
        for (const item of node) walk(item)
        return
      }
      if (typeof node !== 'object') return
      if ('value' in node) {
        const val = (node as { value: unknown }).value
        if (typeof val === 'string') out.push(val)
        else if (Array.isArray(val)) walk(val)
      }
      if ('queryChunks' in node && Array.isArray((node as { queryChunks: unknown[] }).queryChunks)) {
        for (const chunk of (node as { queryChunks: unknown[] }).queryChunks) {
          walk(chunk)
        }
      }
    }
    walk(cond)
    return out
  }

  function extractArrayStrings(cond: unknown): string[] {
    const out: string[] = []
    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object') return
      if ('value' in node && Array.isArray((node as { value: unknown }).value)) {
        for (const item of (node as { value: unknown[] }).value) {
          if (typeof item === 'string') out.push(item)
        }
      }
      if ('queryChunks' in node && Array.isArray((node as { queryChunks: unknown[] }).queryChunks)) {
        for (const chunk of (node as { queryChunks: unknown[] }).queryChunks) {
          walk(chunk)
        }
      }
    }
    walk(cond)
    return out
  }

  const dbClient = {
    transaction: async (cb: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        execute: async () => ({ rows: [{ current_time: FIXED_NOW }] }),
        select: () => ({
          from: (table: unknown) => {
            const makeQuery = (rows: unknown[]) => {
              const result = rows as Record<string, unknown>[]
              return {
                for: () => ({
                  limit: async (n: number) => result.slice(0, n),
                  then: (resolve: (v: unknown[]) => void) => resolve(result),
                }),
                orderBy: () => ({
                  for: () => ({
                    limit: async (n: number) => result.slice(0, n),
                    then: (resolve: (v: unknown[]) => void) => resolve(result),
                  }),
                  then: (resolve: (v: unknown[]) => void) => resolve(result),
                }),
                limit: async (n: number) => result.slice(0, n),
                then: (resolve: (v: unknown[]) => void) => resolve(result),
              }
            }

            return {
              where: (cond: unknown) => {
                const keys = extractStrings(cond)
                const arrKeys = extractArrayStrings(cond)
                if (table === payments) {
                  return makeQuery(
                    state.payments.filter((p) => keys.includes(p.id)),
                  )
                }
                if (table === bookings) {
                  return makeQuery(
                    state.bookings.filter((b) => keys.includes(b.id)),
                  )
                }
                if (table === inventoryHolds) {
                  return makeQuery(
                    state.holds.filter((h) => keys.includes(h.bookingId)),
                  )
                }
                if (table === inventoryHoldSchedules) {
                  return makeQuery(
                    state.holdSchedules.filter((hs) => keys.includes(hs.holdId)),
                  )
                }
                if (table === availabilitySchedules) {
                  return makeQuery(
                    state.schedules.filter(
                      (s) => keys.includes(s.id) || arrKeys.includes(s.id),
                    ),
                  )
                }
                if (table === itineraryOrders) {
                  return makeQuery(
                    state.itineraryOrders.filter(
                      (o) =>
                        o.creditedToBookingId !== null &&
                        keys.includes(o.creditedToBookingId),
                    ),
                  )
                }
                return makeQuery([])
              },
            }
          },
        }),
        update: (table: unknown) => ({
          set: (patch: Record<string, unknown>) => ({
            where: async (cond: unknown) => {
              const keys = extractStrings(cond)
              if (table === payments) {
                for (const p of state.payments) {
                  if (keys.includes(p.id)) Object.assign(p, patch)
                }
              } else if (table === bookings) {
                for (const b of state.bookings) {
                  if (keys.includes(b.id)) Object.assign(b, patch)
                }
              } else if (table === inventoryHolds) {
                for (const h of state.holds) {
                  if (keys.includes(h.id)) Object.assign(h, patch)
                }
              } else if (table === availabilitySchedules) {
                for (const s of state.schedules) {
                  if (keys.includes(s.id)) {
                    if ('committedCapacity' in patch) {
                      const hs = state.holdSchedules.find(
                        (row) => row.scheduleId === s.id,
                      )
                      s.committedCapacity += hs?.quantity ?? 1
                    }
                  }
                }
              } else if (table === itineraryOrders) {
                for (const o of state.itineraryOrders) {
                  if (keys.includes(o.id)) Object.assign(o, patch)
                }
              }
            },
          }),
        }),
        insert: (table: unknown) => ({
          values: (vals: Record<string, unknown> | Record<string, unknown>[]) => {
            const list = Array.isArray(vals) ? vals : [vals]
            if (table === bookingStatusAuditLogs) {
              state.auditLogs.push(...list)
              return Promise.resolve()
            }
            if (table === ledgerEntries) {
              return {
                onConflictDoNothing: async () => {
                  for (const row of list) {
                    const exists = state.ledgerRows.some(
                      (existing) => existing.idempotencyKey === row.idempotencyKey,
                    )
                    if (!exists) state.ledgerRows.push(row)
                  }
                },
              }
            }
            if (table === notificationsOutbox) {
              const inserted = list.map((row, idx) => {
                const full = { id: `outbox-${state.outboxRows.length + idx + 1}`, ...row }
                state.outboxRows.push(full)
                return full
              })
              return {
                returning: async () => inserted.map((r) => ({ id: r.id })),
              }
            }
            return Promise.resolve()
          },
        }),
      }
      return cb(tx)
    },
  } as unknown as DbClient

  const enqueueJob = vi.fn(async (_tx: unknown, queue: string, data: object) => {
    state.enqueuedJobs.push({ queue, data })
    return `job-${state.enqueuedJobs.length}`
  })

  return { state, dbClient, enqueueJob }
}

const ADMIN_ACTOR = { userId: 'admin-1', role: 'admin' }

function makeBooking(overrides?: Partial<BookingRow>): BookingRow {
  return {
    id: 'booking-w1',
    bookingCode: 'ES-2026-W001',
    userId: 'traveler-1',
    supplierId: 'sup-1p',
    operatorTier: '1P',
    grossTotalIdr: 5_000_000,
    pdfCreditAppliedIdr: 200_000,
    netPayableIdr: 4_800_000,
    platformCommissionIdr: 0,
    supplierNetIdr: 0,
    communityShareIdr: 100_000,
    bookingStatus: 'AWAITING_PAYMENT',
    settlementStatus: 'UNPAID',
    webVoucherCode: null,
    webVoucherToken: null,
    ...overrides,
  }
}

function makeWisePayment(overrides?: Partial<PaymentRow>): PaymentRow {
  return {
    id: 'pay-w1',
    bookingId: 'booking-w1',
    itineraryOrderId: null,
    provider: 'wise',
    paymentChannel: 'WISE_BANK_TRANSFER',
    gatewayReference: null,
    wiseRefCode: 'ES-WISE-9988',
    idempotencyKey: 'idem-w1',
    dokuRequestId: null,
    splitSettlementStatus: 'NOT_APPLICABLE',
    expectedIdr: 4_800_000,
    actualReceivedIdr: null,
    paymentReconciliationStatus: 'PENDING',
    paymentStatus: 'PENDING',
    paidAt: null,
    ...overrides,
  }
}

function makeHold(overrides?: Partial<HoldRow>): HoldRow {
  return {
    id: 'hold-w1',
    bookingId: 'booking-w1',
    holdStatus: 'ACTIVE',
    expiresAt: new Date(FIXED_NOW.getTime() + 60 * 60 * 1000),
    releasedAt: null,
    ...overrides,
  }
}

describe('reconcileWiseManualCore', () => {
  it('1. authorized admin reconciles a matched transfer with CASH_WISE_BANK, voucher, credit, audit, outbox, and jobs', async () => {
    const h = createWiseHarness({
      bookings: [makeBooking()],
      payments: [makeWisePayment()],
      holds: [makeHold()],
      holdSchedules: [{ id: 'hs-1', holdId: 'hold-w1', scheduleId: 'sched-1', quantity: 2 }],
      schedules: [{ id: 'sched-1', committedCapacity: 0, totalCapacity: 10 }],
      itineraryOrders: [
        {
          id: 'order-1',
          creditedToBookingId: 'booking-w1',
          creditStatus: 'RESERVED',
          orderStatus: 'PDF_READY',
        },
      ],
    })

    const res = await reconcileWiseManualCore(
      {
        paymentId: 'pay-w1',
        receivedRefCode: 'es-wise-9988',
        actualReceivedIdr: 4_800_000,
      },
      ADMIN_ACTOR,
      { dbClient: h.dbClient, enqueueJob: h.enqueueJob, now: FIXED_NOW },
    )

    expect(res).toMatchObject({
      status: 'MATCHED',
      bookingConfirmed: true,
      bookingId: 'booking-w1',
      voucherCode: 'ES-VCH-2026-W001',
    })
    expect(h.state.bookings[0]?.bookingStatus).toBe('BOOKING_CONFIRMED')
    expect(h.state.bookings[0]?.settlementStatus).toBe('HELD')
    expect(h.state.bookings[0]?.webVoucherToken).toBeTruthy()
    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MATCHED')
    expect(h.state.payments[0]?.paymentStatus).toBe('PAID')
    expect(h.state.holds[0]?.holdStatus).toBe('COMMITTED')
    expect(h.state.schedules[0]?.committedCapacity).toBe(2)
    expect(h.state.itineraryOrders[0]?.creditStatus).toBe('REDEEMED')
    expect(h.state.auditLogs).toHaveLength(1)
    expect(
      h.state.ledgerRows.some(
        (l) => l.accountCode === 'CASH_WISE_BANK' && l.direction === 'DEBIT',
      ),
    ).toBe(true)
    expect(
      h.state.ledgerRows.some((l) => l.accountCode === 'CASH_DOKU_CLEARING'),
    ).toBe(false)
    expect(h.state.outboxRows).toHaveLength(1)
    expect(h.state.enqueuedJobs.map((j) => j.queue)).toEqual([
      'voucher.generate-pdf',
      'notify.dispatch',
    ])
  })

  it.each(['traveler', 'cs', 'travel_ops', 'supplier'])(
    '2. denies non-admin role (%s)',
    async (role) => {
      const h = createWiseHarness({
        bookings: [makeBooking()],
        payments: [makeWisePayment()],
      })

      await expect(
        reconcileWiseManualCore(
          {
            paymentId: 'pay-w1',
            receivedRefCode: 'ES-WISE-9988',
            actualReceivedIdr: 4_800_000,
          },
          { userId: 'user-x', role },
          { dbClient: h.dbClient, enqueueJob: h.enqueueJob, now: FIXED_NOW },
        ),
      ).rejects.toThrow('FORBIDDEN')
    },
  )

  it('3. amount mismatch routes to MANUAL_REVIEW without confirming booking', async () => {
    const h = createWiseHarness({
      bookings: [makeBooking()],
      payments: [makeWisePayment()],
      holds: [makeHold()],
      holdSchedules: [{ id: 'hs-1', holdId: 'hold-w1', scheduleId: 'sched-1', quantity: 2 }],
      schedules: [{ id: 'sched-1', committedCapacity: 0, totalCapacity: 10 }],
    })

    const res = await reconcileWiseManualCore(
      {
        paymentId: 'pay-w1',
        receivedRefCode: 'ES-WISE-9988',
        actualReceivedIdr: 4_750_000,
      },
      ADMIN_ACTOR,
      { dbClient: h.dbClient, enqueueJob: h.enqueueJob, now: FIXED_NOW },
    )

    expect(res).toMatchObject({
      status: 'MANUAL_REVIEW',
      reason: 'AMOUNT_MISMATCH',
    })
    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(h.state.payments[0]?.actualReceivedIdr).toBe(4_750_000)
    expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
    expect(h.state.holds[0]?.holdStatus).toBe('ACTIVE')
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it('4. incorrect Wise reference routes to MANUAL_REVIEW without confirming booking', async () => {
    const h = createWiseHarness({
      bookings: [makeBooking()],
      payments: [makeWisePayment()],
      holds: [makeHold()],
    })

    const res = await reconcileWiseManualCore(
      {
        paymentId: 'pay-w1',
        receivedRefCode: 'ES-WISE-WRONG',
        actualReceivedIdr: 4_800_000,
      },
      ADMIN_ACTOR,
      { dbClient: h.dbClient, enqueueJob: h.enqueueJob, now: FIXED_NOW },
    )

    expect(res).toMatchObject({
      status: 'MANUAL_REVIEW',
      reason: 'REF_CODE_MISMATCH',
    })
    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it('5. expired booking returns durable MANUAL_REVIEW result without throwing', async () => {
    const h = createWiseHarness({
      bookings: [makeBooking({ bookingStatus: 'EXPIRED' })],
      payments: [makeWisePayment()],
      holds: [makeHold({ holdStatus: 'RELEASED' })],
    })

    const res = await reconcileWiseManualCore(
      {
        paymentId: 'pay-w1',
        receivedRefCode: 'ES-WISE-9988',
        actualReceivedIdr: 4_800_000,
      },
      ADMIN_ACTOR,
      { dbClient: h.dbClient, enqueueJob: h.enqueueJob, now: FIXED_NOW },
    )

    expect(res).toMatchObject({
      status: 'MANUAL_REVIEW',
      reason: 'BOOKING_EXPIRED',
      bookingStatus: 'EXPIRED',
    })
    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(h.state.payments[0]?.paymentStatus).toBe('LATE_TRANSFER_POST_EXPIRED')
    expect(h.state.payments[0]?.actualReceivedIdr).toBe(4_800_000)
    expect(h.state.bookings[0]?.bookingStatus).toBe('EXPIRED')
    expect(h.state.ledgerRows).toHaveLength(0)
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it.each([
    { name: 'missing hold', holds: [], reason: 'HOLD_NOT_FOUND' },
    {
      name: 'expired hold',
      holds: [makeHold({ expiresAt: new Date(FIXED_NOW.getTime() - 1000) })],
      reason: 'HOLD_EXPIRED',
    },
  ])('6. $name routes to durable MANUAL_REVIEW', async ({ holds, reason }) => {
    const h = createWiseHarness({
      bookings: [makeBooking()],
      payments: [makeWisePayment()],
      holds,
      holdSchedules: [{ id: 'hs-1', holdId: 'hold-w1', scheduleId: 'sched-1', quantity: 2 }],
      schedules: [{ id: 'sched-1', committedCapacity: 0, totalCapacity: 10 }],
    })

    const res = await reconcileWiseManualCore(
      {
        paymentId: 'pay-w1',
        receivedRefCode: 'ES-WISE-9988',
        actualReceivedIdr: 4_800_000,
      },
      ADMIN_ACTOR,
      { dbClient: h.dbClient, enqueueJob: h.enqueueJob, now: FIXED_NOW },
    )

    expect(res).toMatchObject({
      status: 'MANUAL_REVIEW',
      reason,
    })
    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it('7. already MATCHED payment is idempotent with zero duplicate side effects', async () => {
    const h = createWiseHarness({
      bookings: [
        makeBooking({
          bookingStatus: 'BOOKING_CONFIRMED',
          settlementStatus: 'HELD',
          webVoucherCode: 'ES-VCH-2026-W001',
          webVoucherToken: 'tok-existing',
        }),
      ],
      payments: [
        makeWisePayment({
          paymentReconciliationStatus: 'MATCHED',
          paymentStatus: 'PAID',
          actualReceivedIdr: 4_800_000,
          paidAt: FIXED_NOW,
        }),
      ],
      holds: [makeHold({ holdStatus: 'COMMITTED' })],
      holdSchedules: [{ id: 'hs-1', holdId: 'hold-w1', scheduleId: 'sched-1', quantity: 2 }],
      schedules: [{ id: 'sched-1', committedCapacity: 2, totalCapacity: 10 }],
    })

    const res = await reconcileWiseManualCore(
      {
        paymentId: 'pay-w1',
        receivedRefCode: 'ES-WISE-9988',
        actualReceivedIdr: 4_800_000,
      },
      ADMIN_ACTOR,
      { dbClient: h.dbClient, enqueueJob: h.enqueueJob, now: FIXED_NOW },
    )

    expect(res).toMatchObject({
      status: 'MATCHED',
      idempotent: true,
    })
    expect(h.state.schedules[0]?.committedCapacity).toBe(2)
    expect(h.state.auditLogs).toHaveLength(0)
    expect(h.state.ledgerRows).toHaveLength(0)
    expect(h.state.outboxRows).toHaveLength(0)
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it('8. a second payment cannot overwrite a booking already confirmed by an earlier payment', async () => {
    const h = createWiseHarness({
      bookings: [
        makeBooking({
          bookingStatus: 'BOOKING_CONFIRMED',
          settlementStatus: 'HELD',
          webVoucherCode: 'ES-VCH-2026-W001',
          webVoucherToken: 'tok-first',
        }),
      ],
      payments: [
        makeWisePayment({
          id: 'pay-w2',
          wiseRefCode: 'ES-WISE-SECOND',
        }),
      ],
      holds: [makeHold({ holdStatus: 'COMMITTED' })],
    })

    const res = await reconcileWiseManualCore(
      {
        paymentId: 'pay-w2',
        receivedRefCode: 'ES-WISE-SECOND',
        actualReceivedIdr: 4_800_000,
      },
      ADMIN_ACTOR,
      { dbClient: h.dbClient, enqueueJob: h.enqueueJob, now: FIXED_NOW },
    )

    expect(res).toMatchObject({
      status: 'MANUAL_REVIEW',
      reason: 'BOOKING_NOT_AWAITING_PAYMENT',
      bookingStatus: 'BOOKING_CONFIRMED',
    })
    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(h.state.bookings[0]?.webVoucherToken).toBe('tok-first')
    expect(h.state.ledgerRows).toHaveLength(0)
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })
})
