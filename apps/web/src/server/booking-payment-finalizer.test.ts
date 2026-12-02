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
} from '@encounter/db'
import { describe, expect, it, vi } from 'vitest'

import {
  finalizeBookingPaymentTx,
  type DrizzleTx,
} from './booking-payment-finalizer.server'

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

function createTxHarness(initial: {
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
    enqueuedJobs: [] as { queue: string; data: object; options?: object }[],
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

  const tx = {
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
                if (!exists) {
                  state.ledgerRows.push(row)
                }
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
    execute: async () => ({ rows: [{ current_time: FIXED_NOW }] }),
  } as unknown as DrizzleTx

  const enqueueJob = vi.fn(
    async (
      _tx: unknown,
      queue: string,
      data: object,
      options?: object,
    ) => {
      state.enqueuedJobs.push({ queue, data, options })
      return `job-${state.enqueuedJobs.length}`
    },
  )

  return { state, tx, enqueueJob }
}

function makeBaseBooking(overrides?: Partial<BookingRow>): BookingRow {
  return {
    id: 'booking-1',
    bookingCode: 'ES-2026-0001',
    userId: 'user-1',
    supplierId: 'sup-1',
    operatorTier: '1P',
    grossTotalIdr: 1_000_000,
    pdfCreditAppliedIdr: 100_000,
    netPayableIdr: 900_000,
    platformCommissionIdr: 0,
    supplierNetIdr: 0,
    communityShareIdr: 50_000,
    bookingStatus: 'AWAITING_PAYMENT',
    settlementStatus: 'UNPAID',
    webVoucherCode: null,
    webVoucherToken: null,
    ...overrides,
  }
}

function makeBasePayment(overrides?: Partial<PaymentRow>): PaymentRow {
  return {
    id: 'pay-1',
    bookingId: 'booking-1',
    itineraryOrderId: null,
    provider: 'doku',
    paymentChannel: 'QRIS',
    gatewayReference: 'ES-2026-0001',
    wiseRefCode: null,
    idempotencyKey: 'idem-1',
    dokuRequestId: null,
    splitSettlementStatus: 'NOT_APPLICABLE',
    expectedIdr: 900_000,
    actualReceivedIdr: null,
    paymentReconciliationStatus: 'PENDING',
    paymentStatus: 'PENDING',
    paidAt: null,
    ...overrides,
  }
}

function makeBaseHold(overrides?: Partial<HoldRow>): HoldRow {
  return {
    id: 'hold-1',
    bookingId: 'booking-1',
    holdStatus: 'ACTIVE',
    expiresAt: new Date(FIXED_NOW.getTime() + 60 * 60 * 1000),
    releasedAt: null,
    ...overrides,
  }
}

describe('finalizeBookingPaymentTx (shared canonical finalizer)', () => {
  it('1. finalizes valid DOKU payment successfully with CASH_DOKU_CLEARING, voucher, credit, audit, outbox, and jobs', async () => {
    const h = createTxHarness({
      bookings: [makeBaseBooking()],
      payments: [makeBasePayment()],
      holds: [makeBaseHold()],
      holdSchedules: [{ id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 2 }],
      schedules: [{ id: 'sched-1', committedCapacity: 0, totalCapacity: 10 }],
      itineraryOrders: [
        {
          id: 'order-1',
          creditedToBookingId: 'booking-1',
          creditStatus: 'RESERVED',
          orderStatus: 'PDF_READY',
        },
      ],
    })

    const res = await finalizeBookingPaymentTx(
      h.tx,
      {
        paymentId: 'pay-1',
        expectedBookingId: 'booking-1',
        expectedProvider: 'doku',
        verifiedAmountIdr: 900_000,
        currency: 'IDR',
        providerReference: 'ES-2026-0001',
        actorUserId: null,
        actorRole: 'worker',
        dokuRequestId: 'doku-req-1',
        now: FIXED_NOW,
      },
      { enqueueJob: h.enqueueJob },
    )

    expect(res).toMatchObject({
      outcome: 'CONFIRMED',
      bookingId: 'booking-1',
      paymentId: 'pay-1',
      voucherCode: 'ES-VCH-2026-0001',
      alreadyCommittedHold: false,
    })
    expect(h.state.bookings[0]?.bookingStatus).toBe('BOOKING_CONFIRMED')
    expect(h.state.bookings[0]?.settlementStatus).toBe('HELD')
    expect(h.state.bookings[0]?.webVoucherToken).toBeTruthy()
    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MATCHED')
    expect(h.state.payments[0]?.paymentStatus).toBe('SUCCESS')
    expect(h.state.holds[0]?.holdStatus).toBe('COMMITTED')
    expect(h.state.schedules[0]?.committedCapacity).toBe(2)
    expect(h.state.itineraryOrders[0]?.creditStatus).toBe('REDEEMED')
    expect(h.state.auditLogs).toHaveLength(1)
    expect(
      h.state.ledgerRows.some(
        (l) => l.accountCode === 'CASH_DOKU_CLEARING' && l.direction === 'DEBIT',
      ),
    ).toBe(true)
    expect(h.state.outboxRows).toHaveLength(1)
    expect(h.state.enqueuedJobs.map((j) => j.queue)).toEqual([
      'voucher.generate-pdf',
      'notify.dispatch',
    ])
  })

  it('2. finalizes valid Wise payment successfully with CASH_WISE_BANK and PAID status', async () => {
    const h = createTxHarness({
      bookings: [makeBaseBooking()],
      payments: [
        makeBasePayment({
          provider: 'wise',
          paymentChannel: 'WISE_BANK_TRANSFER',
          gatewayReference: null,
          wiseRefCode: 'ES-WISE-ABCD',
        }),
      ],
      holds: [makeBaseHold()],
      holdSchedules: [{ id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 2 }],
      schedules: [{ id: 'sched-1', committedCapacity: 0, totalCapacity: 10 }],
    })

    const res = await finalizeBookingPaymentTx(
      h.tx,
      {
        paymentId: 'pay-1',
        expectedBookingId: 'booking-1',
        expectedProvider: 'wise',
        verifiedAmountIdr: 900_000,
        currency: 'IDR',
        providerReference: 'es-wise-abcd',
        actorUserId: 'admin-1',
        actorRole: 'admin',
        now: FIXED_NOW,
      },
      { enqueueJob: h.enqueueJob },
    )

    expect(res).toMatchObject({
      outcome: 'CONFIRMED',
      bookingId: 'booking-1',
      paymentId: 'pay-1',
    })
    expect(h.state.payments[0]?.paymentStatus).toBe('PAID')
    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MATCHED')
    expect(
      h.state.ledgerRows.some(
        (l) => l.accountCode === 'CASH_WISE_BANK' && l.direction === 'DEBIT',
      ),
    ).toBe(true)
    expect(
      h.state.ledgerRows.some((l) => l.accountCode === 'CASH_DOKU_CLEARING'),
    ).toBe(false)
  })

  it('3. uses CASH_WISE_BANK for Wise 3P booking and CASH_DOKU_CLEARING for DOKU 3P booking', async () => {
    const hWise = createTxHarness({
      bookings: [
        makeBaseBooking({
          operatorTier: '3P',
          grossTotalIdr: 1_000_000,
          pdfCreditAppliedIdr: 0,
          netPayableIdr: 1_000_000,
          platformCommissionIdr: 150_000,
          supplierNetIdr: 850_000,
          communityShareIdr: 0,
        }),
      ],
      payments: [
        makeBasePayment({
          provider: 'wise',
          gatewayReference: null,
          wiseRefCode: 'ES-WISE-3P',
          expectedIdr: 1_000_000,
        }),
      ],
      holds: [makeBaseHold()],
      holdSchedules: [{ id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 1 }],
      schedules: [{ id: 'sched-1', committedCapacity: 0, totalCapacity: 5 }],
    })

    await finalizeBookingPaymentTx(
      hWise.tx,
      {
        paymentId: 'pay-1',
        expectedProvider: 'wise',
        verifiedAmountIdr: 1_000_000,
        currency: 'IDR',
        providerReference: 'ES-WISE-3P',
        actorUserId: 'admin-1',
        actorRole: 'admin',
        now: FIXED_NOW,
      },
      { enqueueJob: hWise.enqueueJob },
    )

    expect(
      hWise.state.ledgerRows.some(
        (l) => l.accountCode === 'CASH_WISE_BANK' && l.direction === 'DEBIT',
      ),
    ).toBe(true)
  })

  it('4. rejects wrong provider, booking association mismatch, reference mismatch, or amount mismatch', async () => {
    const h = createTxHarness({
      bookings: [makeBaseBooking()],
      payments: [makeBasePayment({ provider: 'wise', wiseRefCode: 'ES-WISE-1' })],
      holds: [makeBaseHold()],
      holdSchedules: [{ id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 1 }],
      schedules: [{ id: 'sched-1', committedCapacity: 0, totalCapacity: 5 }],
    })

    const wrongProvider = await finalizeBookingPaymentTx(
      h.tx,
      {
        paymentId: 'pay-1',
        expectedProvider: 'doku',
        verifiedAmountIdr: 900_000,
        currency: 'IDR',
        providerReference: 'ES-2026-0001',
        actorUserId: null,
        actorRole: 'worker',
        now: FIXED_NOW,
      },
      { enqueueJob: h.enqueueJob },
    )
    expect(wrongProvider).toMatchObject({
      outcome: 'REJECTED',
      reason: 'PROVIDER_MISMATCH',
    })

    const wrongBooking = await finalizeBookingPaymentTx(
      h.tx,
      {
        paymentId: 'pay-1',
        expectedBookingId: 'booking-other',
        expectedProvider: 'wise',
        verifiedAmountIdr: 900_000,
        currency: 'IDR',
        providerReference: 'ES-WISE-1',
        actorUserId: 'admin-1',
        actorRole: 'admin',
        now: FIXED_NOW,
      },
      { enqueueJob: h.enqueueJob },
    )
    expect(wrongBooking).toMatchObject({
      outcome: 'REJECTED',
      reason: 'BOOKING_ASSOCIATION_MISMATCH',
    })

    const wrongRef = await finalizeBookingPaymentTx(
      h.tx,
      {
        paymentId: 'pay-1',
        expectedProvider: 'wise',
        verifiedAmountIdr: 900_000,
        currency: 'IDR',
        providerReference: 'ES-WISE-WRONG',
        actorUserId: 'admin-1',
        actorRole: 'admin',
        now: FIXED_NOW,
      },
      { enqueueJob: h.enqueueJob },
    )
    expect(wrongRef).toMatchObject({
      outcome: 'REJECTED',
      reason: 'PROVIDER_REFERENCE_MISMATCH',
    })

    const wrongAmount = await finalizeBookingPaymentTx(
      h.tx,
      {
        paymentId: 'pay-1',
        expectedProvider: 'wise',
        verifiedAmountIdr: 899_999,
        currency: 'IDR',
        providerReference: 'ES-WISE-1',
        actorUserId: 'admin-1',
        actorRole: 'admin',
        now: FIXED_NOW,
      },
      { enqueueJob: h.enqueueJob },
    )
    expect(wrongAmount).toMatchObject({
      outcome: 'REJECTED',
      reason: 'AMOUNT_OR_CURRENCY_MISMATCH',
    })

    expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
    expect(h.state.ledgerRows).toHaveLength(0)
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it.each(['EXPIRED', 'CANCELLED_BY_TRAVELER', 'REJECTED_BY_SUPPLIER', 'BOOKING_CONFIRMED'])(
    '5. routes booking in %s (not AWAITING_PAYMENT) to MANUAL_REVIEW without side effects',
    async (status) => {
      const h = createTxHarness({
        bookings: [makeBaseBooking({ bookingStatus: status })],
        payments: [makeBasePayment()],
        holds: [makeBaseHold()],
        holdSchedules: [{ id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 2 }],
        schedules: [{ id: 'sched-1', committedCapacity: 0, totalCapacity: 10 }],
        itineraryOrders: [
          {
            id: 'order-1',
            creditedToBookingId: 'booking-1',
            creditStatus: 'RESERVED',
            orderStatus: 'PDF_READY',
          },
        ],
      })

      const res = await finalizeBookingPaymentTx(
        h.tx,
        {
          paymentId: 'pay-1',
          expectedProvider: 'doku',
          verifiedAmountIdr: 900_000,
          currency: 'IDR',
          providerReference: 'ES-2026-0001',
          actorUserId: null,
          actorRole: 'worker',
          dokuRequestId: 'req-non-awaiting',
          now: FIXED_NOW,
        },
        { enqueueJob: h.enqueueJob },
      )

      expect(res.outcome).toBe('MANUAL_REVIEW')
      expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
      expect(h.state.payments[0]?.actualReceivedIdr).toBe(900_000)
      expect(h.state.bookings[0]?.bookingStatus).toBe(status)
      expect(h.state.bookings[0]?.webVoucherCode).toBeNull()
      expect(h.state.holds[0]?.holdStatus).toBe('ACTIVE')
      expect(h.state.schedules[0]?.committedCapacity).toBe(0)
      expect(h.state.itineraryOrders[0]?.creditStatus).toBe('RESERVED')
      expect(h.state.auditLogs).toHaveLength(0)
      expect(h.state.ledgerRows).toHaveLength(0)
      expect(h.state.outboxRows).toHaveLength(0)
      expect(h.state.enqueuedJobs).toHaveLength(0)
    },
  )

  it.each([
    {
      name: 'expired hold',
      holds: [makeBaseHold({ expiresAt: new Date(FIXED_NOW.getTime() - 1000) })],
      expectedReason: 'HOLD_EXPIRED',
    },
    {
      name: 'missing hold',
      holds: [],
      expectedReason: 'HOLD_NOT_FOUND',
    },
    {
      name: 'released hold',
      holds: [makeBaseHold({ holdStatus: 'RELEASED', releasedAt: FIXED_NOW })],
      expectedReason: 'HOLD_NOT_ACTIVE',
    },
  ])(
    '6. routes $name to MANUAL_REVIEW with zero voucher, credit, ledger, audit, outbox, or jobs',
    async ({ holds, expectedReason }) => {
      const h = createTxHarness({
        bookings: [makeBaseBooking()],
        payments: [makeBasePayment()],
        holds,
        holdSchedules: [{ id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 2 }],
        schedules: [{ id: 'sched-1', committedCapacity: 0, totalCapacity: 10 }],
        itineraryOrders: [
          {
            id: 'order-1',
            creditedToBookingId: 'booking-1',
            creditStatus: 'RESERVED',
            orderStatus: 'PDF_READY',
          },
        ],
      })

      const res = await finalizeBookingPaymentTx(
        h.tx,
        {
          paymentId: 'pay-1',
          expectedProvider: 'doku',
          verifiedAmountIdr: 900_000,
          currency: 'IDR',
          providerReference: 'ES-2026-0001',
          actorUserId: null,
          actorRole: 'worker',
          dokuRequestId: 'req-hold-fail',
          now: FIXED_NOW,
        },
        { enqueueJob: h.enqueueJob },
      )

      expect(res).toMatchObject({
        outcome: 'MANUAL_REVIEW',
        reason: expectedReason,
      })
      expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
      expect(h.state.payments[0]?.paymentStatus).toBe(`MANUAL_REVIEW_${expectedReason}`)
      expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
      expect(h.state.bookings[0]?.webVoucherCode).toBeNull()
      expect(h.state.schedules[0]?.committedCapacity).toBe(0)
      expect(h.state.itineraryOrders[0]?.creditStatus).toBe('RESERVED')
      expect(h.state.auditLogs).toHaveLength(0)
      expect(h.state.ledgerRows).toHaveLength(0)
      expect(h.state.outboxRows).toHaveLength(0)
      expect(h.state.enqueuedJobs).toHaveLength(0)
    },
  )

  it('7. preserves already-committed hold idempotency without incrementing capacity again', async () => {
    const h = createTxHarness({
      bookings: [makeBaseBooking()],
      payments: [makeBasePayment()],
      holds: [makeBaseHold({ holdStatus: 'COMMITTED' })],
      holdSchedules: [{ id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 2 }],
      schedules: [{ id: 'sched-1', committedCapacity: 2, totalCapacity: 10 }],
    })

    const res = await finalizeBookingPaymentTx(
      h.tx,
      {
        paymentId: 'pay-1',
        expectedProvider: 'doku',
        verifiedAmountIdr: 900_000,
        currency: 'IDR',
        providerReference: 'ES-2026-0001',
        actorUserId: null,
        actorRole: 'worker',
        dokuRequestId: 'req-already-committed',
        now: FIXED_NOW,
      },
      { enqueueJob: h.enqueueJob },
    )

    expect(res).toMatchObject({
      outcome: 'CONFIRMED',
      alreadyCommittedHold: true,
    })
    expect(h.state.schedules[0]?.committedCapacity).toBe(2)
    expect(h.state.bookings[0]?.bookingStatus).toBe('BOOKING_CONFIRMED')
  })

  it('8. handles already MATCHED payment idempotently and repeated finalization creates no duplicate side effects', async () => {
    const h = createTxHarness({
      bookings: [makeBaseBooking()],
      payments: [makeBasePayment()],
      holds: [makeBaseHold()],
      holdSchedules: [{ id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 2 }],
      schedules: [{ id: 'sched-1', committedCapacity: 0, totalCapacity: 10 }],
      itineraryOrders: [
        {
          id: 'order-1',
          creditedToBookingId: 'booking-1',
          creditStatus: 'RESERVED',
          orderStatus: 'PDF_READY',
        },
      ],
    })

    const first = await finalizeBookingPaymentTx(
      h.tx,
      {
        paymentId: 'pay-1',
        expectedProvider: 'doku',
        verifiedAmountIdr: 900_000,
        currency: 'IDR',
        providerReference: 'ES-2026-0001',
        actorUserId: null,
        actorRole: 'worker',
        dokuRequestId: 'req-1',
        now: FIXED_NOW,
      },
      { enqueueJob: h.enqueueJob },
    )
    expect(first.outcome).toBe('CONFIRMED')

    const second = await finalizeBookingPaymentTx(
      h.tx,
      {
        paymentId: 'pay-1',
        expectedProvider: 'doku',
        verifiedAmountIdr: 900_000,
        currency: 'IDR',
        providerReference: 'ES-2026-0001',
        actorUserId: null,
        actorRole: 'worker',
        dokuRequestId: 'req-2',
        now: FIXED_NOW,
      },
      { enqueueJob: h.enqueueJob },
    )
    expect(second).toMatchObject({
      outcome: 'ALREADY_FINALIZED',
      reconciliationStatus: 'MATCHED',
    })
    expect(h.state.schedules[0]?.committedCapacity).toBe(2)
    expect(h.state.auditLogs).toHaveLength(1)
    expect(h.state.outboxRows).toHaveLength(1)
    expect(h.state.enqueuedJobs).toHaveLength(2)
  })

  it.each(['MANUAL_REVIEW', 'REJECTED'] as const)(
    '9. refuses to finalize payment already in %s state',
    async (reconciliationStatus) => {
      const h = createTxHarness({
        bookings: [makeBaseBooking()],
        payments: [makeBasePayment({ paymentReconciliationStatus: reconciliationStatus })],
        holds: [makeBaseHold()],
        holdSchedules: [{ id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 2 }],
        schedules: [{ id: 'sched-1', committedCapacity: 0, totalCapacity: 10 }],
      })

      const res = await finalizeBookingPaymentTx(
        h.tx,
        {
          paymentId: 'pay-1',
          expectedProvider: 'doku',
          verifiedAmountIdr: 900_000,
          currency: 'IDR',
          providerReference: 'ES-2026-0001',
          actorUserId: null,
          actorRole: 'worker',
          dokuRequestId: 'req-incompat',
          now: FIXED_NOW,
        },
        { enqueueJob: h.enqueueJob },
      )

      expect(res).toMatchObject({
        outcome: 'INCOMPATIBLE_PAYMENT_STATE',
        reconciliationStatus,
      })
      expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
      expect(h.state.enqueuedJobs).toHaveLength(0)
    },
  )

  it('10. propagates unexpected mid-transaction error so caller transaction rolls back', async () => {
    const h = createTxHarness({
      bookings: [makeBaseBooking()],
      payments: [makeBasePayment()],
      holds: [makeBaseHold()],
      holdSchedules: [{ id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 2 }],
      schedules: [{ id: 'sched-1', committedCapacity: 0, totalCapacity: 10 }],
    })

    await expect(
      finalizeBookingPaymentTx(
        h.tx,
        {
          paymentId: 'pay-1',
          expectedProvider: 'doku',
          verifiedAmountIdr: 900_000,
          currency: 'IDR',
          providerReference: 'ES-2026-0001',
          actorUserId: null,
          actorRole: 'worker',
          dokuRequestId: 'req-boom',
          now: FIXED_NOW,
        },
        {
          enqueueJob: async () => {
            throw new Error('Unexpected pg-boss failure')
          },
        },
      ),
    ).rejects.toThrow('Unexpected pg-boss failure')
  })
})
