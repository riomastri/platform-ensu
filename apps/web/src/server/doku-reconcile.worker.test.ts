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
import {
  queryDokuTransactionStatus,
  signDokuRequest,
  verifyDokuWebhook,
} from '@encounter/integrations/doku'
import { describe, expect, it, vi } from 'vitest'

import { handleDokuWebhookPost } from './doku-webhook.server'
import {
  DOKU_CREATING_SESSION_GRACE_MS,
  handleDokuReconcileJob,
} from '../../../worker/src/jobs/doku-reconcile'

const FIXED_NOW = new Date('2026-12-02T10:00:00.000Z')
const TEST_CLIENT_ID = 'BRN-WORKER-TEST'
const TEST_SECRET = 'SK-WORKER-TEST-SECRET'

type PaymentRow = {
  id: string
  bookingId: string | null
  itineraryOrderId: string | null
  provider: 'doku' | 'wise' | 'midtrans_port'
  paymentChannel: string
  gatewayReference: string | null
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
  createdAt?: Date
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
  userId: string
  itineraryProductId: string
  orderStatus: 'PENDING_PAYMENT' | 'PAID' | 'PDF_READY' | 'PDF_FAILED' | 'REFUNDED'
  creditStatus: 'UNREDEEMED' | 'RESERVED' | 'REDEEMED'
  creditedToBookingId: string | null
  pdfR2Key: string | null
  pdfVersion: number
  createdAt: Date
}

function createWorkerHarness(initial: {
  payments: PaymentRow[]
  bookings: BookingRow[]
  itineraryOrders?: ItineraryOrderRow[]
  holds?: HoldRow[]
  holdSchedules?: HoldScheduleRow[]
  schedules?: ScheduleRow[]
}) {
  const state = {
    payments: initial.payments.map((p) => ({ ...p })),
    bookings: initial.bookings.map((b) => ({ ...b })),
    itineraryOrders: (initial.itineraryOrders ?? []).map((o) => ({ ...o })),
    holds: (initial.holds ?? []).map((h) => ({ ...h })),
    holdSchedules: (initial.holdSchedules ?? []).map((hs) => ({ ...hs })),
    schedules: (initial.schedules ?? []).map((s) => ({ ...s })),
    auditLogs: [] as Record<string, unknown>[],
    ledgerRows: [] as Record<string, unknown>[],
    outboxRows: [] as Record<string, unknown>[],
    enqueuedJobs: [] as { queue: string; data: object }[],
  }

  function extractStrings(cond: unknown): string[] {
    const out: string[] = []
    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object') return
      if ('value' in node && typeof (node as { value: unknown }).value === 'string') {
        out.push((node as { value: string }).value)
      }
      if (
        'queryChunks' in node &&
        Array.isArray((node as { queryChunks: unknown[] }).queryChunks)
      ) {
        for (const chunk of (node as { queryChunks: unknown[] }).queryChunks) {
          walk(chunk)
        }
      }
    }
    walk(cond)
    return out
  }

  function extractColName(cond: unknown): string | null {
    const chunks = (cond as { queryChunks?: unknown[] })?.queryChunks ?? []
    for (const c of chunks) {
      if (
        c &&
        typeof c === 'object' &&
        'name' in c &&
        typeof (c as { name: unknown }).name === 'string'
      ) {
        return (c as { name: string }).name
      }
    }
    return null
  }

  let txChain: Promise<unknown> = Promise.resolve()

  const dbClient = {
    transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      const run = txChain.then(() => {
      const tx = {
        execute: async () => ({ rows: [{ current_time: FIXED_NOW }] }),
        select: () => ({
          from: (table: unknown) => {
            if (table === payments) {
              return {
                where: (cond: unknown) => {
                  const col = extractColName(cond)
                  const vals = extractStrings(cond)
                  let matched: PaymentRow[]
                  if (vals.includes('doku') && vals.includes('PENDING')) {
                    matched = state.payments.filter(
                      (p) =>
                        p.provider === 'doku' &&
                        p.paymentReconciliationStatus === 'PENDING',
                    )
                  } else if (col === 'doku_request_id') {
                    matched = state.payments.filter(
                      (p) => p.dokuRequestId === vals[0],
                    )
                  } else if (col === 'gateway_reference') {
                    matched = state.payments.filter(
                      (p) => p.gatewayReference === vals[0],
                    )
                  } else {
                    matched = state.payments.filter((p) => p.id === vals[0])
                  }
                  return {
                    limit: async (n: number) => matched.slice(0, n),
                    for: () => ({
                      limit: async (n: number) => matched.slice(0, n),
                    }),
                  }
                },
              }
            }
            if (table === bookings) {
              return {
                where: (cond: unknown) => {
                  const val = extractStrings(cond)[0]
                  const matched = state.bookings.filter((b) => b.id === val)
                  return {
                    for: () => ({
                      limit: async (n: number) => matched.slice(0, n),
                    }),
                  }
                },
              }
            }
            if (table === itineraryOrders) {
              return {
                where: (cond: unknown) => {
                  const col = extractColName(cond)
                  const val = extractStrings(cond)[0]
                  const matched =
                    col === 'credited_to_booking_id'
                      ? state.itineraryOrders.filter(
                          (o) => o.creditedToBookingId === val,
                        )
                      : state.itineraryOrders.filter((o) => o.id === val)
                  return {
                    for: () =>
                      Object.assign(Promise.resolve(matched), {
                        limit: async (n: number) => matched.slice(0, n),
                      }),
                  }
                },
              }
            }
            if (table === inventoryHolds) {
              return {
                where: (cond: unknown) => {
                  const val = extractStrings(cond)[0]
                  const matched = state.holds.filter((h) => h.bookingId === val)
                  return {
                    for: async () => matched,
                  }
                },
              }
            }
            if (table === inventoryHoldSchedules) {
              return {
                where: (cond: unknown) => {
                  const val = extractStrings(cond)[0]
                  const matched = state.holdSchedules.filter(
                    (hs) => hs.holdId === val,
                  )
                  return {
                    orderBy: async () => matched,
                  }
                },
              }
            }
            if (table === availabilitySchedules) {
              return {
                where: () => ({
                  orderBy: () => ({
                    for: async () => state.schedules,
                  }),
                }),
              }
            }
            return {
              where: () => ({
                for: async () => [],
              }),
            }
          },
        }),
        update: (table: unknown) => ({
          set: (values: Record<string, unknown>) => ({
            where: async (cond: unknown) => {
              const val = extractStrings(cond)[0]
              if (table === payments) {
                const row = state.payments.find((p) => p.id === val)
                if (row) Object.assign(row, values)
              } else if (table === bookings) {
                const row = state.bookings.find((b) => b.id === val)
                if (row) Object.assign(row, values)
              } else if (table === itineraryOrders) {
                const row = state.itineraryOrders.find((o) => o.id === val)
                if (row) Object.assign(row, values)
              } else if (table === inventoryHolds) {
                const row = state.holds.find((h) => h.id === val)
                if (row) Object.assign(row, values)
              } else if (table === availabilitySchedules) {
                const sched = state.schedules.find((s) => s.id === val)
                const hs = state.holdSchedules.find(
                  (item) => item.scheduleId === val,
                )
                if (sched && hs) sched.committedCapacity += hs.quantity
              }
            },
          }),
        }),
        insert: (table: unknown) => ({
          values: (
            vals: Record<string, unknown> | Record<string, unknown>[],
          ) => {
            if (table === bookingStatusAuditLogs) {
              state.auditLogs.push(vals as Record<string, unknown>)
              return Promise.resolve()
            }
            if (table === ledgerEntries) {
              const arr = Array.isArray(vals) ? vals : [vals]
              return {
                onConflictDoNothing: async () => {
                  state.ledgerRows.push(...arr)
                },
              }
            }
            if (table === notificationsOutbox) {
              const row = {
                id: `outbox-${state.outboxRows.length + 1}`,
                ...(vals as object),
              }
              state.outboxRows.push(row)
              return {
                returning: async () => [{ id: row.id }],
              }
            }
            throw new Error('Unexpected insert table')
          },
        }),
      }
      return fn(tx)
      })
      txChain = run.catch(() => undefined)
      return run as Promise<T>
    },
  } as unknown as DbClient

  const enqueueJob = vi.fn(
    async (_tx: unknown, queue: string, data: object) => {
      state.enqueuedJobs.push({ queue, data })
      return `job-${state.enqueuedJobs.length}`
    },
  )

  return { state, dbClient, enqueueJob }
}

function makeBaseBooking(overrides?: Partial<BookingRow>): BookingRow {
  return {
    id: 'booking-1',
    bookingCode: 'ES-BK-1001',
    userId: 'user-1',
    supplierId: 'sup-1',
    operatorTier: '1P',
    grossTotalIdr: 1_000_000,
    pdfCreditAppliedIdr: 0,
    netPayableIdr: 1_000_000,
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
    gatewayReference: 'ES-BK-1001',
    idempotencyKey: 'idem-1',
    dokuRequestId: null,
    splitSettlementStatus: 'NOT_APPLICABLE',
    expectedIdr: 1_000_000,
    actualReceivedIdr: null,
    paymentReconciliationStatus: 'PENDING',
    paymentStatus: 'PENDING',
    paidAt: null,
    ...overrides,
  }
}

function makeBaseItineraryOrder(
  overrides?: Partial<ItineraryOrderRow>,
): ItineraryOrderRow {
  return {
    id: 'itin-order-1',
    userId: 'user-1',
    itineraryProductId: 'itin-prod-1',
    orderStatus: 'PENDING_PAYMENT',
    creditStatus: 'UNREDEEMED',
    creditedToBookingId: null,
    pdfR2Key: null,
    pdfVersion: 1,
    createdAt: FIXED_NOW,
    ...overrides,
  }
}

function makeActiveHold() {
  return {
    holds: [
      {
        id: 'hold-1',
        bookingId: 'booking-1',
        holdStatus: 'ACTIVE' as const,
        expiresAt: new Date('2026-12-02T11:00:00.000Z'),
        releasedAt: null,
      },
    ],
    holdSchedules: [
      { id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 2 },
    ],
    schedules: [{ id: 'sched-1', committedCapacity: 0, totalCapacity: 10 }],
  }
}

describe('handleDokuReconcileJob', () => {
  it('1/13. verified SUCCESS + exact amount + valid booking/hold invokes shared finalizer once without duplicates', async () => {
    const h = createWorkerHarness({
      payments: [makeBasePayment()],
      bookings: [makeBaseBooking()],
      ...makeActiveHold(),
    })

    const queryTransactionStatus = vi.fn(async (ref: string) => ({
      gatewayReference: ref,
      paymentStatus: 'SUCCESS' as const,
      amountIdr: 1_000_000n,
      currency: 'IDR',
      paymentChannel: 'QRIS',
      splitSettlementStatus: 'APPLIED' as const,
    }))

    await handleDokuReconcileJob(h.dbClient, {
      queryTransactionStatus,
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(queryTransactionStatus).toHaveBeenCalledWith('ES-BK-1001')
    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MATCHED')
    expect(h.state.payments[0]?.paymentStatus).toBe('SUCCESS')
    expect(h.state.payments[0]?.actualReceivedIdr).toBe(1_000_000)
    expect(h.state.payments[0]?.splitSettlementStatus).toBe('APPLIED')
    expect(h.state.bookings[0]?.bookingStatus).toBe('BOOKING_CONFIRMED')
    expect(h.state.bookings[0]?.settlementStatus).toBe('HELD')
    expect(h.state.bookings[0]?.webVoucherCode).toBe('ES-VCH-BK-1001')
    expect(h.state.bookings[0]?.webVoucherToken).toBeTruthy()
    expect(h.state.holds[0]?.holdStatus).toBe('COMMITTED')
    expect(h.state.schedules[0]?.committedCapacity).toBe(2)
    expect(h.state.auditLogs).toHaveLength(1)
    expect(h.state.ledgerRows.some((r) => r.accountCode === 'CASH_DOKU_CLEARING')).toBe(
      true,
    )
    expect(h.state.outboxRows).toHaveLength(1)
    expect(h.state.enqueuedJobs).toHaveLength(2)

    // Duplicate run must be a no-op
    await handleDokuReconcileJob(h.dbClient, {
      queryTransactionStatus,
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })
    expect(queryTransactionStatus).toHaveBeenCalledTimes(1)
    expect(h.state.auditLogs).toHaveLength(1)
    expect(h.state.enqueuedJobs).toHaveLength(2)
  })

  it('2/3. missing, zero, or malformed provider amount never falls back to expectedIdr', async () => {
    for (const amountIdr of [0n, -500n, undefined as unknown as bigint]) {
      const h = createWorkerHarness({
        payments: [makeBasePayment()],
        bookings: [makeBaseBooking()],
        ...makeActiveHold(),
      })

      await handleDokuReconcileJob(h.dbClient, {
        queryTransactionStatus: async (ref) => ({
          gatewayReference: ref,
          paymentStatus: 'SUCCESS',
          amountIdr,
          currency: 'IDR',
          splitSettlementStatus: 'NOT_APPLICABLE',
        }),
        enqueueJob: h.enqueueJob,
        now: FIXED_NOW,
      })

      expect(h.state.payments[0]?.paymentReconciliationStatus).toBe(
        'MANUAL_REVIEW',
      )
      expect(h.state.payments[0]?.paymentStatus).toBe(
        'MANUAL_REVIEW_INVALID_AMOUNT',
      )
      expect(h.state.payments[0]?.actualReceivedIdr).toBeNull()
      expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
      expect(h.state.holds[0]?.holdStatus).toBe('ACTIVE')
      expect(h.state.enqueuedJobs).toHaveLength(0)
    }
  })

  it('4. wrong amount routes to MANUAL_REVIEW without confirming', async () => {
    const h = createWorkerHarness({
      payments: [makeBasePayment({ expectedIdr: 1_000_000 })],
      bookings: [makeBaseBooking()],
      ...makeActiveHold(),
    })

    await handleDokuReconcileJob(h.dbClient, {
      queryTransactionStatus: async (ref) => ({
        gatewayReference: ref,
        paymentStatus: 'SUCCESS',
        amountIdr: 750_000n,
        currency: 'IDR',
        splitSettlementStatus: 'NOT_APPLICABLE',
      }),
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(h.state.payments[0]?.paymentStatus).toBe(
      'MANUAL_REVIEW_AMOUNT_MISMATCH',
    )
    expect(h.state.payments[0]?.actualReceivedIdr).toBe(750_000)
    expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
    expect(h.state.schedules[0]?.committedCapacity).toBe(0)
  })

  it('5. wrong currency is not finalized and routes to MANUAL_REVIEW', async () => {
    const h = createWorkerHarness({
      payments: [makeBasePayment()],
      bookings: [makeBaseBooking()],
      ...makeActiveHold(),
    })

    await handleDokuReconcileJob(h.dbClient, {
      queryTransactionStatus: async (ref) => ({
        gatewayReference: ref,
        paymentStatus: 'SUCCESS',
        amountIdr: 1_000_000n,
        currency: 'USD',
        splitSettlementStatus: 'NOT_APPLICABLE',
      }),
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(h.state.payments[0]?.paymentStatus).toBe(
      'MANUAL_REVIEW_CURRENCY_MISMATCH',
    )
    expect(h.state.payments[0]?.actualReceivedIdr).toBeNull()
    expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it('6. provider EXPIRED maps to EXPIRED terminal state (stops infinite polling) and does not finalize', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          transaction: { status: 'EXPIRED' },
          order: { amount: 0, currency: 'IDR' },
        }),
        { status: 200 },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    try {
      const parsed = await queryDokuTransactionStatus('ES-BK-1001', {
        clientId: TEST_CLIENT_ID,
        secretKey: TEST_SECRET,
        baseUrl: 'https://api-sandbox.doku.com',
      })
      expect(parsed.paymentStatus).toBe('EXPIRED')
      expect(parsed.amountIdr).toBe(0n)
    } finally {
      vi.unstubAllGlobals()
    }

    const h = createWorkerHarness({
      payments: [makeBasePayment()],
      bookings: [makeBaseBooking()],
      ...makeActiveHold(),
    })

    await handleDokuReconcileJob(h.dbClient, {
      queryTransactionStatus: async (ref) => ({
        gatewayReference: ref,
        paymentStatus: 'EXPIRED',
        amountIdr: 0n,
        splitSettlementStatus: 'NOT_APPLICABLE',
      }),
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('REJECTED')
    expect(h.state.payments[0]?.paymentStatus).toBe('EXPIRED')
    expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
    expect(h.state.holds[0]?.holdStatus).toBe('ACTIVE')
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it('7. temporary query failure leaves payment PENDING (retryable) without aborting other candidates', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const h = createWorkerHarness({
      payments: [
        makeBasePayment({ id: 'pay-1', gatewayReference: 'ES-BK-1001' }),
        makeBasePayment({
          id: 'pay-2',
          bookingId: 'booking-2',
          gatewayReference: 'ES-BK-1002',
          idempotencyKey: 'idem-2',
        }),
      ],
      bookings: [
        makeBaseBooking({ id: 'booking-1', bookingCode: 'ES-BK-1001' }),
        makeBaseBooking({ id: 'booking-2', bookingCode: 'ES-BK-1002' }),
      ],
      holds: [
        ...makeActiveHold().holds,
        {
          id: 'hold-2',
          bookingId: 'booking-2',
          holdStatus: 'ACTIVE',
          expiresAt: new Date('2026-12-02T11:00:00.000Z'),
          releasedAt: null,
        },
      ],
      holdSchedules: [
        ...makeActiveHold().holdSchedules,
        { id: 'hs-2', holdId: 'hold-2', scheduleId: 'sched-1', quantity: 1 },
      ],
      schedules: [{ id: 'sched-1', committedCapacity: 0, totalCapacity: 10 }],
    })

    try {
      await handleDokuReconcileJob(h.dbClient, {
        queryTransactionStatus: async (ref) => {
          if (ref === 'ES-BK-1001') {
            throw new Error('Network timeout')
          }
          return {
            gatewayReference: ref,
            paymentStatus: 'SUCCESS',
            amountIdr: 1_000_000n,
            currency: 'IDR',
            splitSettlementStatus: 'NOT_APPLICABLE',
          }
        },
        enqueueJob: h.enqueueJob,
        now: FIXED_NOW,
      })
    } finally {
      warnSpy.mockRestore()
    }

    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('PENDING')
    expect(h.state.payments[1]?.paymentReconciliationStatus).toBe('MATCHED')
    expect(h.state.bookings[1]?.bookingStatus).toBe('BOOKING_CONFIRMED')
  })

  it('8. FALLBACK_DEFAULT_ACCOUNT with SUCCESS finalizes booking and preserves fallback flag for admin ops', async () => {
    const h = createWorkerHarness({
      payments: [makeBasePayment()],
      bookings: [makeBaseBooking()],
      ...makeActiveHold(),
    })

    await handleDokuReconcileJob(h.dbClient, {
      queryTransactionStatus: async (ref) => ({
        gatewayReference: ref,
        paymentStatus: 'SUCCESS',
        amountIdr: 1_000_000n,
        currency: 'IDR',
        splitSettlementStatus: 'FALLBACK_DEFAULT_ACCOUNT',
      }),
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MATCHED')
    expect(h.state.payments[0]?.splitSettlementStatus).toBe(
      'FALLBACK_DEFAULT_ACCOUNT',
    )
    expect(h.state.bookings[0]?.bookingStatus).toBe('BOOKING_CONFIRMED')
  })

  it('9/11. webhook wins race or payment already MATCHED/MANUAL_REVIEW/REJECTED: worker does not overwrite', async () => {
    for (const terminalStatus of [
      'MATCHED',
      'MANUAL_REVIEW',
      'REJECTED',
    ] as const) {
      const h = createWorkerHarness({
        payments: [makeBasePayment()],
        bookings: [makeBaseBooking()],
        ...makeActiveHold(),
      })

      await handleDokuReconcileJob(h.dbClient, {
        queryTransactionStatus: async (ref) => {
          // Simulate concurrent webhook/admin updating payment before worker acquires FOR UPDATE
          h.state.payments[0]!.paymentReconciliationStatus = terminalStatus
          h.state.payments[0]!.paymentStatus =
            terminalStatus === 'MATCHED' ? 'SUCCESS' : terminalStatus
          return {
            gatewayReference: ref,
            paymentStatus: 'SUCCESS',
            amountIdr: 1_000_000n,
            currency: 'IDR',
            splitSettlementStatus: 'NOT_APPLICABLE',
          }
        },
        enqueueJob: h.enqueueJob,
        now: FIXED_NOW,
      })

      expect(h.state.payments[0]?.paymentReconciliationStatus).toBe(
        terminalStatus,
      )
      expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
      expect(h.state.enqueuedJobs).toHaveLength(0)
    }
  })

  it('10. worker wins race: subsequent DOKU webhook observes MATCHED safely without duplicate effects', async () => {
    const h = createWorkerHarness({
      payments: [makeBasePayment()],
      bookings: [makeBaseBooking()],
      ...makeActiveHold(),
    })

    await handleDokuReconcileJob(h.dbClient, {
      queryTransactionStatus: async (ref) => ({
        gatewayReference: ref,
        paymentStatus: 'SUCCESS',
        amountIdr: 1_000_000n,
        currency: 'IDR',
        splitSettlementStatus: 'NOT_APPLICABLE',
      }),
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    const requestId = 'doku-req-after-worker'
    const requestTimestamp = FIXED_NOW.toISOString().replace(/\.\d{3}Z$/, 'Z')
    const rawBody = JSON.stringify({
      order: { invoice_number: 'ES-BK-1001', amount: 1_000_000, currency: 'IDR' },
      transaction: { status: 'SUCCESS' },
      channel: { id: 'QRIS' },
    })
    const signature = signDokuRequest({
      clientId: TEST_CLIENT_ID,
      requestId,
      requestTimestamp,
      requestTarget: '/api/webhooks/doku',
      rawBody,
      secretKey: TEST_SECRET,
    })
    const req = new Request('https://example.test/api/webhooks/doku', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'client-id': TEST_CLIENT_ID,
        'request-id': requestId,
        'request-timestamp': requestTimestamp,
        signature,
      },
      body: rawBody,
    })

    const res = await handleDokuWebhookPost(req, {
      dbClient: h.dbClient,
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
      verifyWebhook: (input) =>
        verifyDokuWebhook(input, {
          config: {
            clientId: TEST_CLIENT_ID,
            secretKey: TEST_SECRET,
            baseUrl: 'https://api-sandbox.doku.com',
          },
          now: FIXED_NOW,
        }),
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, idempotent: true })
    expect(h.state.schedules[0]?.committedCapacity).toBe(2)
    expect(h.state.auditLogs).toHaveLength(1)
    expect(h.state.enqueuedJobs).toHaveLength(2)
  })

  it('12. late verified payment after booking expiry remains MANUAL_REVIEW', async () => {
    const h = createWorkerHarness({
      payments: [makeBasePayment()],
      bookings: [makeBaseBooking({ bookingStatus: 'EXPIRED' })],
      holds: [
        {
          id: 'hold-1',
          bookingId: 'booking-1',
          holdStatus: 'RELEASED',
          expiresAt: new Date('2026-12-02T09:00:00.000Z'),
          releasedAt: new Date('2026-12-02T09:05:00.000Z'),
        },
      ],
    })

    await handleDokuReconcileJob(h.dbClient, {
      queryTransactionStatus: async (ref) => ({
        gatewayReference: ref,
        paymentStatus: 'SUCCESS',
        amountIdr: 1_000_000n,
        currency: 'IDR',
        splitSettlementStatus: 'NOT_APPLICABLE',
      }),
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(h.state.payments[0]?.paymentStatus).toBe('LATE_WEBHOOK_POST_EXPIRED')
    expect(h.state.bookings[0]?.bookingStatus).toBe('EXPIRED')
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it('14. itinerary-order payment uses finalizeItineraryOrderPaymentTx and does not invoke booking finalizer', async () => {
    const h = createWorkerHarness({
      payments: [
        makeBasePayment({
          id: 'pay-itin-1',
          bookingId: null,
          itineraryOrderId: 'itin-order-1',
          gatewayReference: 'ES-ITIN-1001',
          expectedIdr: 210_000,
        }),
      ],
      bookings: [],
      itineraryOrders: [makeBaseItineraryOrder()],
    })

    const queryTransactionStatus = vi.fn(async (ref: string) => ({
      gatewayReference: ref,
      paymentStatus: 'SUCCESS' as const,
      amountIdr: 210_000n,
      currency: 'IDR',
      paymentChannel: 'QRIS',
      splitSettlementStatus: 'APPLIED' as const,
    }))

    await handleDokuReconcileJob(h.dbClient, {
      queryTransactionStatus,
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(queryTransactionStatus).toHaveBeenCalledWith('ES-ITIN-1001')
    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MATCHED')
    expect(h.state.payments[0]?.paymentStatus).toBe('SUCCESS')
    expect(h.state.payments[0]?.actualReceivedIdr).toBe(210_000)
    expect(h.state.payments[0]?.dokuRequestId).toBeNull()
    expect(h.state.payments[0]?.paidAt).toEqual(FIXED_NOW)
    expect(h.state.payments[0]?.paymentChannel).toBe('QRIS')
    expect(h.state.payments[0]?.splitSettlementStatus).toBe('APPLIED')
    expect(h.state.payments[0]?.gatewayReference).toBe('ES-ITIN-1001')
    expect(h.state.itineraryOrders[0]?.orderStatus).toBe('PAID')
    expect(h.state.ledgerRows).toHaveLength(2)
    expect(
      h.state.ledgerRows.some((r) => r.accountCode === 'ITINERARY_DIGITAL_REV'),
    ).toBe(true)
    expect(h.state.auditLogs).toHaveLength(0)
    expect(h.state.outboxRows).toHaveLength(0)
    expect(h.state.enqueuedJobs).toEqual([
      { queue: 'itinerary.generate-pdf', data: { orderId: 'itin-order-1' } },
    ])
  })

  it('15. worker records EXPIRED then verified SUCCESS webhook routes to MANUAL_REVIEW without confirming booking', async () => {
    const h = createWorkerHarness({
      payments: [makeBasePayment()],
      bookings: [makeBaseBooking({ bookingStatus: 'EXPIRED' })],
      holds: [
        {
          id: 'hold-1',
          bookingId: 'booking-1',
          holdStatus: 'RELEASED',
          expiresAt: new Date('2026-12-02T09:00:00.000Z'),
          releasedAt: new Date('2026-12-02T09:05:00.000Z'),
        },
      ],
      holdSchedules: [
        { id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 2 },
      ],
      schedules: [{ id: 'sched-1', committedCapacity: 0, totalCapacity: 10 }],
    })

    await handleDokuReconcileJob(h.dbClient, {
      queryTransactionStatus: async (ref) => ({
        gatewayReference: ref,
        paymentStatus: 'EXPIRED',
        amountIdr: 0n,
        splitSettlementStatus: 'NOT_APPLICABLE',
      }),
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('REJECTED')
    expect(h.state.payments[0]?.paymentStatus).toBe('EXPIRED')

    const requestId = 'doku-req-after-worker-expired'
    const requestTimestamp = FIXED_NOW.toISOString().replace(/\.\d{3}Z$/, 'Z')
    const rawBody = JSON.stringify({
      order: { invoice_number: 'ES-BK-1001', amount: 1_000_000, currency: 'IDR' },
      transaction: { status: 'SUCCESS' },
      channel: { id: 'QRIS' },
    })
    const signature = signDokuRequest({
      clientId: TEST_CLIENT_ID,
      requestId,
      requestTimestamp,
      requestTarget: '/api/webhooks/doku',
      rawBody,
      secretKey: TEST_SECRET,
    })
    const req = new Request('https://example.test/api/webhooks/doku', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'client-id': TEST_CLIENT_ID,
        'request-id': requestId,
        'request-timestamp': requestTimestamp,
        signature,
      },
      body: rawBody,
    })

    const res = await handleDokuWebhookPost(req, {
      dbClient: h.dbClient,
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
      verifyWebhook: (input) =>
        verifyDokuWebhook(input, {
          config: {
            clientId: TEST_CLIENT_ID,
            secretKey: TEST_SECRET,
            baseUrl: 'https://api-sandbox.doku.com',
          },
          now: FIXED_NOW,
        }),
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      ok: true,
      manualReview: true,
      reason: 'LATE_SUCCESS_AFTER_EXPIRED',
    })
    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(h.state.payments[0]?.paymentStatus).toBe('LATE_SUCCESS_AFTER_EXPIRED')
    expect(h.state.payments[0]?.actualReceivedIdr).toBe(1_000_000)
    expect(h.state.payments[0]?.dokuRequestId).toBe(requestId)
    expect(h.state.bookings[0]?.bookingStatus).toBe('EXPIRED')
    expect(h.state.schedules[0]?.committedCapacity).toBe(0)
    expect(h.state.ledgerRows).toHaveLength(0)
    expect(h.state.auditLogs).toHaveLength(0)
    expect(h.state.outboxRows).toHaveLength(0)
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it('16. worker querying EXPIRED concurrently does not overwrite MANUAL_REVIEW recorded by webhook first', async () => {
    const h = createWorkerHarness({
      payments: [makeBasePayment()],
      bookings: [makeBaseBooking({ bookingStatus: 'EXPIRED' })],
      holds: [
        {
          id: 'hold-1',
          bookingId: 'booking-1',
          holdStatus: 'RELEASED',
          expiresAt: new Date('2026-12-02T09:00:00.000Z'),
          releasedAt: new Date('2026-12-02T09:05:00.000Z'),
        },
      ],
    })

    const requestId = 'doku-req-webhook-first'
    const requestTimestamp = FIXED_NOW.toISOString().replace(/\.\d{3}Z$/, 'Z')
    const rawBody = JSON.stringify({
      order: { invoice_number: 'ES-BK-1001', amount: 1_000_000, currency: 'IDR' },
      transaction: { status: 'SUCCESS' },
      channel: { id: 'QRIS' },
    })
    const signature = signDokuRequest({
      clientId: TEST_CLIENT_ID,
      requestId,
      requestTimestamp,
      requestTarget: '/api/webhooks/doku',
      rawBody,
      secretKey: TEST_SECRET,
    })
    const req = new Request('https://example.test/api/webhooks/doku', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'client-id': TEST_CLIENT_ID,
        'request-id': requestId,
        'request-timestamp': requestTimestamp,
        signature,
      },
      body: rawBody,
    })

    await handleDokuReconcileJob(h.dbClient, {
      queryTransactionStatus: async (ref) => {
        // Simulate webhook winning the race while worker is querying DOKU status
        await handleDokuWebhookPost(req, {
          dbClient: h.dbClient,
          enqueueJob: h.enqueueJob,
          now: FIXED_NOW,
          verifyWebhook: (input) =>
            verifyDokuWebhook(input, {
              config: {
                clientId: TEST_CLIENT_ID,
                secretKey: TEST_SECRET,
                baseUrl: 'https://api-sandbox.doku.com',
              },
              now: FIXED_NOW,
            }),
        })
        return {
          gatewayReference: ref,
          paymentStatus: 'EXPIRED',
          amountIdr: 0n,
          splitSettlementStatus: 'NOT_APPLICABLE',
        }
      },
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(h.state.payments[0]?.paymentStatus).toBe('LATE_WEBHOOK_POST_EXPIRED')
    expect(h.state.payments[0]?.actualReceivedIdr).toBe(1_000_000)
    expect(h.state.payments[0]?.dokuRequestId).toBe(requestId)
  })

  it('does not poll or finalize a fresh CREATING_SESSION attempt within the grace period', async () => {
    const h = createWorkerHarness({
      payments: [
        {
          id: 'pay-creating-fresh',
          bookingId: 'bk-creating-fresh',
          itineraryOrderId: null,
          provider: 'doku',
          paymentChannel: 'QRIS',
          gatewayReference: 'DOKU-01937a1b-0000-7000-8000-000000000001',
          idempotencyKey: 'doku-chk:01937a1b-0000-7000-8000-000000000001',
          dokuRequestId: null,
          splitSettlementStatus: 'NOT_APPLICABLE',
          expectedIdr: 1_000_000,
          actualReceivedIdr: null,
          paymentReconciliationStatus: 'PENDING',
          paymentStatus: 'CREATING_SESSION',
          paidAt: null,
          createdAt: new Date(FIXED_NOW.getTime() - 30_000),
        },
      ],
      bookings: [],
    })

    const queryStatus = vi.fn()
    await handleDokuReconcileJob(h.dbClient, {
      queryTransactionStatus: queryStatus,
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(queryStatus).not.toHaveBeenCalled()
    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('PENDING')
    expect(h.state.payments[0]?.paymentStatus).toBe('CREATING_SESSION')
  })

  it('queries stale CREATING_SESSION attempts using persisted gatewayReference after grace period and keeps NOT_FOUND retryable', async () => {
    const gwRef = 'DOKU-01937a1b-0000-7000-8000-000000000002'
    const h = createWorkerHarness({
      payments: [
        {
          id: 'pay-creating-stale',
          bookingId: 'bk-creating-stale',
          itineraryOrderId: null,
          provider: 'doku',
          paymentChannel: 'QRIS',
          gatewayReference: gwRef,
          idempotencyKey: 'doku-chk:01937a1b-0000-7000-8000-000000000002',
          dokuRequestId: null,
          splitSettlementStatus: 'NOT_APPLICABLE',
          expectedIdr: 1_000_000,
          actualReceivedIdr: null,
          paymentReconciliationStatus: 'PENDING',
          paymentStatus: 'CREATING_SESSION',
          paidAt: null,
          createdAt: new Date(
            FIXED_NOW.getTime() - DOKU_CREATING_SESSION_GRACE_MS - 1_000,
          ),
        },
      ],
      bookings: [],
    })

    const queryStatus = vi
      .fn()
      .mockRejectedValue(new Error('DOKU status query failed (404).'))

    await handleDokuReconcileJob(h.dbClient, {
      queryTransactionStatus: queryStatus,
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(queryStatus).toHaveBeenCalledWith(gwRef)
    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('PENDING')
    expect(h.state.payments[0]?.paymentStatus).toBe('CREATING_SESSION')
  })
})

describe('handleDokuReconcileJob — itinerary-order reconciliation (TASK 25.4.6)', () => {
  it('routes incompatible itinerary-order statuses (PAID, PDF_READY, PDF_FAILED, REFUNDED) to MANUAL_REVIEW as a completed outcome', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      for (const orderStatus of [
        'PAID',
        'PDF_READY',
        'PDF_FAILED',
        'REFUNDED',
      ] as const) {
        const h = createWorkerHarness({
          payments: [
            makeBasePayment({
              id: `pay-itin-${orderStatus}`,
              bookingId: null,
              itineraryOrderId: 'itin-order-1',
              gatewayReference: `ES-ITIN-${orderStatus}`,
              expectedIdr: 210_000,
            }),
          ],
          bookings: [],
          itineraryOrders: [makeBaseItineraryOrder({ orderStatus })],
        })

        await expect(
          handleDokuReconcileJob(h.dbClient, {
            queryTransactionStatus: async (ref) => ({
              gatewayReference: ref,
              paymentStatus: 'SUCCESS',
              amountIdr: 210_000n,
              currency: 'IDR',
              paymentChannel: 'QRIS',
              splitSettlementStatus: 'NOT_APPLICABLE',
            }),
            enqueueJob: h.enqueueJob,
            now: FIXED_NOW,
          }),
        ).resolves.toBeUndefined()

        expect(h.state.payments[0]?.paymentReconciliationStatus).toBe(
          'MANUAL_REVIEW',
        )
        expect(h.state.payments[0]?.paymentStatus).toBe(
          `MANUAL_REVIEW_ITINERARY_${orderStatus}`,
        )
        expect(h.state.payments[0]?.actualReceivedIdr).toBe(210_000)
        expect(h.state.itineraryOrders[0]?.orderStatus).toBe(orderStatus)
        expect(h.state.ledgerRows).toHaveLength(0)
        expect(h.state.enqueuedJobs).toHaveLength(0)
      }
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('idempotent second run or already MATCHED payment does not trigger duplicate ledger or PDF jobs', async () => {
    const h = createWorkerHarness({
      payments: [
        makeBasePayment({
          id: 'pay-itin-idem',
          bookingId: null,
          itineraryOrderId: 'itin-order-1',
          gatewayReference: 'ES-ITIN-IDEM',
          expectedIdr: 210_000,
        }),
      ],
      bookings: [],
      itineraryOrders: [makeBaseItineraryOrder()],
    })

    const queryTransactionStatus = vi.fn(async (ref: string) => ({
      gatewayReference: ref,
      paymentStatus: 'SUCCESS' as const,
      amountIdr: 210_000n,
      currency: 'IDR',
      splitSettlementStatus: 'NOT_APPLICABLE' as const,
    }))

    await handleDokuReconcileJob(h.dbClient, {
      queryTransactionStatus,
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    // Second run: payment is now MATCHED so it is not even re-selected or re-settled.
    await handleDokuReconcileJob(h.dbClient, {
      queryTransactionStatus,
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(queryTransactionStatus).toHaveBeenCalledTimes(1)
    expect(h.state.ledgerRows).toHaveLength(2)
    expect(h.state.enqueuedJobs).toHaveLength(1)
  })

  it('incompatible payment state (MANUAL_REVIEW or REJECTED) observed after lock is not settled', async () => {
    for (const terminalStatus of ['MANUAL_REVIEW', 'REJECTED'] as const) {
      const h = createWorkerHarness({
        payments: [
          makeBasePayment({
            id: 'pay-itin-incompat',
            bookingId: null,
            itineraryOrderId: 'itin-order-1',
            gatewayReference: 'ES-ITIN-INCOMPAT',
            expectedIdr: 210_000,
          }),
        ],
        bookings: [],
        itineraryOrders: [makeBaseItineraryOrder()],
      })

      await handleDokuReconcileJob(h.dbClient, {
        queryTransactionStatus: async (ref) => {
          h.state.payments[0]!.paymentReconciliationStatus = terminalStatus
          h.state.payments[0]!.paymentStatus = terminalStatus
          return {
            gatewayReference: ref,
            paymentStatus: 'SUCCESS',
            amountIdr: 210_000n,
            currency: 'IDR',
            splitSettlementStatus: 'NOT_APPLICABLE',
          }
        },
        enqueueJob: h.enqueueJob,
        now: FIXED_NOW,
      })

      expect(h.state.payments[0]?.paymentReconciliationStatus).toBe(
        terminalStatus,
      )
      expect(h.state.itineraryOrders[0]?.orderStatus).toBe('PENDING_PAYMENT')
      expect(h.state.ledgerRows).toHaveLength(0)
      expect(h.state.enqueuedJobs).toHaveLength(0)
    }
  })

  it('missing itinerary order (NOT_FOUND) does not settle or throw', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const h = createWorkerHarness({
        payments: [
          makeBasePayment({
            id: 'pay-itin-missing-order',
            bookingId: null,
            itineraryOrderId: 'missing-order-id',
            gatewayReference: 'ES-ITIN-MISSING',
            expectedIdr: 210_000,
          }),
        ],
        bookings: [],
        itineraryOrders: [],
      })

      await expect(
        handleDokuReconcileJob(h.dbClient, {
          queryTransactionStatus: async (ref) => ({
            gatewayReference: ref,
            paymentStatus: 'SUCCESS',
            amountIdr: 210_000n,
            currency: 'IDR',
            splitSettlementStatus: 'NOT_APPLICABLE',
          }),
          enqueueJob: h.enqueueJob,
          now: FIXED_NOW,
        }),
      ).resolves.toBeUndefined()

      expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('PENDING')
      expect(h.state.ledgerRows).toHaveLength(0)
      expect(h.state.enqueuedJobs).toHaveLength(0)
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('skips payments with both bookingId and itineraryOrderId populated without querying DOKU or settling', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const h = createWorkerHarness({
        payments: [
          makeBasePayment({
            id: 'pay-both',
            bookingId: 'booking-1',
            itineraryOrderId: 'itin-order-1',
            gatewayReference: 'ES-BOTH-1',
          }),
        ],
        bookings: [makeBaseBooking()],
        itineraryOrders: [makeBaseItineraryOrder()],
      })

      const queryTransactionStatus = vi.fn()
      await handleDokuReconcileJob(h.dbClient, {
        queryTransactionStatus,
        enqueueJob: h.enqueueJob,
        now: FIXED_NOW,
      })

      expect(queryTransactionStatus).not.toHaveBeenCalled()
      expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('PENDING')
      expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
      expect(h.state.itineraryOrders[0]?.orderStatus).toBe('PENDING_PAYMENT')
      expect(h.state.enqueuedJobs).toHaveLength(0)
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('skips orphan payments with both bookingId and itineraryOrderId null without querying DOKU', async () => {
    const h = createWorkerHarness({
      payments: [
        makeBasePayment({
          id: 'pay-orphan',
          bookingId: null,
          itineraryOrderId: null,
          gatewayReference: 'ES-ORPHAN-1',
        }),
      ],
      bookings: [],
      itineraryOrders: [],
    })

    const queryTransactionStatus = vi.fn()
    await handleDokuReconcileJob(h.dbClient, {
      queryTransactionStatus,
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(queryTransactionStatus).not.toHaveBeenCalled()
    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('PENDING')
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it('amount mismatch on itinerary-order payment routes to MANUAL_REVIEW without settling', async () => {
    const h = createWorkerHarness({
      payments: [
        makeBasePayment({
          id: 'pay-itin-amt',
          bookingId: null,
          itineraryOrderId: 'itin-order-1',
          gatewayReference: 'ES-ITIN-AMT',
          expectedIdr: 210_000,
        }),
      ],
      bookings: [],
      itineraryOrders: [makeBaseItineraryOrder()],
    })

    await handleDokuReconcileJob(h.dbClient, {
      queryTransactionStatus: async (ref) => ({
        gatewayReference: ref,
        paymentStatus: 'SUCCESS',
        amountIdr: 150_000n,
        currency: 'IDR',
        splitSettlementStatus: 'NOT_APPLICABLE',
      }),
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(h.state.payments[0]?.paymentStatus).toBe(
      'MANUAL_REVIEW_AMOUNT_MISMATCH',
    )
    expect(h.state.payments[0]?.actualReceivedIdr).toBe(150_000)
    expect(h.state.itineraryOrders[0]?.orderStatus).toBe('PENDING_PAYMENT')
    expect(h.state.ledgerRows).toHaveLength(0)
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it('currency mismatch on itinerary-order payment routes to MANUAL_REVIEW without settling', async () => {
    const h = createWorkerHarness({
      payments: [
        makeBasePayment({
          id: 'pay-itin-curr',
          bookingId: null,
          itineraryOrderId: 'itin-order-1',
          gatewayReference: 'ES-ITIN-CURR',
          expectedIdr: 210_000,
        }),
      ],
      bookings: [],
      itineraryOrders: [makeBaseItineraryOrder()],
    })

    await handleDokuReconcileJob(h.dbClient, {
      queryTransactionStatus: async (ref) => ({
        gatewayReference: ref,
        paymentStatus: 'SUCCESS',
        amountIdr: 210_000n,
        currency: 'USD',
        splitSettlementStatus: 'NOT_APPLICABLE',
      }),
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(h.state.payments[0]?.paymentStatus).toBe(
      'MANUAL_REVIEW_CURRENCY_MISMATCH',
    )
    expect(h.state.payments[0]?.actualReceivedIdr).toBeNull()
    expect(h.state.itineraryOrders[0]?.orderStatus).toBe('PENDING_PAYMENT')
    expect(h.state.ledgerRows).toHaveLength(0)
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it('missing or invalid provider amount on itinerary-order payment never falls back to expectedIdr', async () => {
    for (const amountIdr of [0n, -100n, undefined as unknown as bigint]) {
      const h = createWorkerHarness({
        payments: [
          makeBasePayment({
            id: 'pay-itin-inv-amt',
            bookingId: null,
            itineraryOrderId: 'itin-order-1',
            gatewayReference: 'ES-ITIN-INV-AMT',
            expectedIdr: 210_000,
          }),
        ],
        bookings: [],
        itineraryOrders: [makeBaseItineraryOrder()],
      })

      await handleDokuReconcileJob(h.dbClient, {
        queryTransactionStatus: async (ref) => ({
          gatewayReference: ref,
          paymentStatus: 'SUCCESS',
          amountIdr,
          currency: 'IDR',
          splitSettlementStatus: 'NOT_APPLICABLE',
        }),
        enqueueJob: h.enqueueJob,
        now: FIXED_NOW,
      })

      expect(h.state.payments[0]?.paymentReconciliationStatus).toBe(
        'MANUAL_REVIEW',
      )
      expect(h.state.payments[0]?.paymentStatus).toBe(
        'MANUAL_REVIEW_INVALID_AMOUNT',
      )
      expect(h.state.payments[0]?.actualReceivedIdr).toBeNull()
      expect(h.state.itineraryOrders[0]?.orderStatus).toBe('PENDING_PAYMENT')
      expect(h.state.ledgerRows).toHaveLength(0)
      expect(h.state.enqueuedJobs).toHaveLength(0)
    }
  })

  it('temporary provider error on itinerary-order payment leaves it PENDING (retryable)', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const h = createWorkerHarness({
        payments: [
          makeBasePayment({
            id: 'pay-itin-err',
            bookingId: null,
            itineraryOrderId: 'itin-order-1',
            gatewayReference: 'ES-ITIN-ERR',
            expectedIdr: 210_000,
          }),
        ],
        bookings: [],
        itineraryOrders: [makeBaseItineraryOrder()],
      })

      await handleDokuReconcileJob(h.dbClient, {
        queryTransactionStatus: async () => {
          throw new Error('DOKU 503 Service Unavailable')
        },
        enqueueJob: h.enqueueJob,
        now: FIXED_NOW,
      })

      expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('PENDING')
      expect(h.state.itineraryOrders[0]?.orderStatus).toBe('PENDING_PAYMENT')
      expect(h.state.enqueuedJobs).toHaveLength(0)
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('EXPIRED marks itinerary-order payment REJECTED/EXPIRED without touching order, and 404 NOT_FOUND stays PENDING', async () => {
    const hExpired = createWorkerHarness({
      payments: [
        makeBasePayment({
          id: 'pay-itin-exp',
          bookingId: null,
          itineraryOrderId: 'itin-order-1',
          gatewayReference: 'ES-ITIN-EXP',
          expectedIdr: 210_000,
        }),
      ],
      bookings: [],
      itineraryOrders: [makeBaseItineraryOrder()],
    })

    await handleDokuReconcileJob(hExpired.dbClient, {
      queryTransactionStatus: async (ref) => ({
        gatewayReference: ref,
        paymentStatus: 'EXPIRED',
        amountIdr: 0n,
        splitSettlementStatus: 'NOT_APPLICABLE',
      }),
      enqueueJob: hExpired.enqueueJob,
      now: FIXED_NOW,
    })

    expect(hExpired.state.payments[0]?.paymentReconciliationStatus).toBe(
      'REJECTED',
    )
    expect(hExpired.state.payments[0]?.paymentStatus).toBe('EXPIRED')
    expect(hExpired.state.itineraryOrders[0]?.orderStatus).toBe(
      'PENDING_PAYMENT',
    )
    expect(hExpired.state.enqueuedJobs).toHaveLength(0)

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const hNotFound = createWorkerHarness({
        payments: [
          makeBasePayment({
            id: 'pay-itin-404',
            bookingId: null,
            itineraryOrderId: 'itin-order-1',
            gatewayReference: 'ES-ITIN-404',
            expectedIdr: 210_000,
          }),
        ],
        bookings: [],
        itineraryOrders: [makeBaseItineraryOrder()],
      })

      await handleDokuReconcileJob(hNotFound.dbClient, {
        queryTransactionStatus: async () => {
          throw new Error('DOKU status query failed (404).')
        },
        enqueueJob: hNotFound.enqueueJob,
        now: FIXED_NOW,
      })

      expect(hNotFound.state.payments[0]?.paymentReconciliationStatus).toBe(
        'PENDING',
      )
      expect(hNotFound.state.itineraryOrders[0]?.orderStatus).toBe(
        'PENDING_PAYMENT',
      )
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('respects CREATING_SESSION grace period for itinerary-order payments', async () => {
    const hFresh = createWorkerHarness({
      payments: [
        makeBasePayment({
          id: 'pay-itin-creating-fresh',
          bookingId: null,
          itineraryOrderId: 'itin-order-1',
          gatewayReference: 'DOKU-ITIN-FRESH',
          paymentStatus: 'CREATING_SESSION',
          expectedIdr: 210_000,
          createdAt: new Date(FIXED_NOW.getTime() - 30_000),
        }),
      ],
      bookings: [],
      itineraryOrders: [makeBaseItineraryOrder()],
    })

    const queryFresh = vi.fn()
    await handleDokuReconcileJob(hFresh.dbClient, {
      queryTransactionStatus: queryFresh,
      enqueueJob: hFresh.enqueueJob,
      now: FIXED_NOW,
    })

    expect(queryFresh).not.toHaveBeenCalled()
    expect(hFresh.state.payments[0]?.paymentStatus).toBe('CREATING_SESSION')

    const hStale = createWorkerHarness({
      payments: [
        makeBasePayment({
          id: 'pay-itin-creating-stale',
          bookingId: null,
          itineraryOrderId: 'itin-order-1',
          gatewayReference: 'DOKU-ITIN-STALE',
          paymentStatus: 'CREATING_SESSION',
          expectedIdr: 210_000,
          createdAt: new Date(
            FIXED_NOW.getTime() - DOKU_CREATING_SESSION_GRACE_MS - 1_000,
          ),
        }),
      ],
      bookings: [],
      itineraryOrders: [makeBaseItineraryOrder()],
    })

    await handleDokuReconcileJob(hStale.dbClient, {
      queryTransactionStatus: async (ref) => ({
        gatewayReference: ref,
        paymentStatus: 'SUCCESS',
        amountIdr: 210_000n,
        currency: 'IDR',
        splitSettlementStatus: 'NOT_APPLICABLE',
      }),
      enqueueJob: hStale.enqueueJob,
      now: FIXED_NOW,
    })

    expect(hStale.state.payments[0]?.paymentReconciliationStatus).toBe('MATCHED')
    expect(hStale.state.itineraryOrders[0]?.orderStatus).toBe('PAID')
    expect(hStale.state.enqueuedJobs).toHaveLength(1)
  })

  it('two concurrent worker runs on the same itinerary-order payment produce only one settlement', async () => {
    const h = createWorkerHarness({
      payments: [
        makeBasePayment({
          id: 'pay-itin-concurrent',
          bookingId: null,
          itineraryOrderId: 'itin-order-1',
          gatewayReference: 'ES-ITIN-CONCURRENT',
          expectedIdr: 210_000,
        }),
      ],
      bookings: [],
      itineraryOrders: [makeBaseItineraryOrder()],
    })

    const runOnce = () =>
      handleDokuReconcileJob(h.dbClient, {
        queryTransactionStatus: async (ref) => ({
          gatewayReference: ref,
          paymentStatus: 'SUCCESS',
          amountIdr: 210_000n,
          currency: 'IDR',
          splitSettlementStatus: 'NOT_APPLICABLE',
        }),
        enqueueJob: h.enqueueJob,
        now: FIXED_NOW,
      })

    await Promise.all([runOnce(), runOnce()])

    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MATCHED')
    expect(h.state.itineraryOrders[0]?.orderStatus).toBe('PAID')
    expect(h.state.ledgerRows).toHaveLength(2)
    expect(h.state.enqueuedJobs).toHaveLength(1)
  })

  it('preserves existing dokuRequestId, paidAt, paymentChannel, splitSettlementStatus, and gatewayReference when status response omits optional fields', async () => {
    const existingPaidAt = new Date('2026-12-01T08:30:00.000Z')
    const h = createWorkerHarness({
      payments: [
        makeBasePayment({
          id: 'pay-itin-preserve',
          bookingId: null,
          itineraryOrderId: 'itin-order-1',
          gatewayReference: 'ES-ITIN-PRESERVE',
          dokuRequestId: 'req-existing-itin-1',
          paidAt: existingPaidAt,
          paymentChannel: 'VA_BCA',
          splitSettlementStatus: 'FALLBACK_DEFAULT_ACCOUNT',
          expectedIdr: 210_000,
        }),
      ],
      bookings: [],
      itineraryOrders: [makeBaseItineraryOrder()],
    })

    await handleDokuReconcileJob(h.dbClient, {
      queryTransactionStatus: async (ref) => ({
        gatewayReference: ref,
        paymentStatus: 'SUCCESS',
        amountIdr: 210_000n,
        currency: 'IDR',
      }),
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(h.state.payments[0]).toMatchObject({
      paymentReconciliationStatus: 'MATCHED',
      paymentStatus: 'SUCCESS',
      actualReceivedIdr: 210_000,
      dokuRequestId: 'req-existing-itin-1',
      paidAt: existingPaidAt,
      paymentChannel: 'VA_BCA',
      splitSettlementStatus: 'FALLBACK_DEFAULT_ACCOUNT',
      gatewayReference: 'ES-ITIN-PRESERVE',
    })
    expect(h.state.itineraryOrders[0]?.orderStatus).toBe('PAID')
  })

  it('does not fabricate dokuRequestId and preserves paymentChannel when status response omits it on fresh itinerary-order payment', async () => {
    const h = createWorkerHarness({
      payments: [
        makeBasePayment({
          id: 'pay-itin-no-reqid',
          bookingId: null,
          itineraryOrderId: 'itin-order-1',
          gatewayReference: 'ES-ITIN-NO-REQID',
          dokuRequestId: null,
          paidAt: null,
          paymentChannel: 'CARD,QRIS,VA,EWALLET',
          splitSettlementStatus: 'NOT_APPLICABLE',
          expectedIdr: 210_000,
        }),
      ],
      bookings: [],
      itineraryOrders: [makeBaseItineraryOrder()],
    })

    await handleDokuReconcileJob(h.dbClient, {
      queryTransactionStatus: async (ref) => ({
        gatewayReference: ref,
        paymentStatus: 'SUCCESS',
        amountIdr: 210_000n,
        currency: 'IDR',
        splitSettlementStatus: 'NOT_APPLICABLE',
      }),
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(h.state.payments[0]).toMatchObject({
      paymentReconciliationStatus: 'MATCHED',
      paymentStatus: 'SUCCESS',
      actualReceivedIdr: 210_000,
      dokuRequestId: null,
      paidAt: FIXED_NOW,
      paymentChannel: 'CARD,QRIS,VA,EWALLET',
      splitSettlementStatus: 'NOT_APPLICABLE',
      gatewayReference: 'ES-ITIN-NO-REQID',
    })
  })

  describe('DOKU status evidence normalization (currency and split_settlement)', () => {
    it('queryDokuTransactionStatus preserves explicit currency and leaves omitted/blank currency undefined', async () => {
      const payloads = [
        {
          desc: 'explicit IDR',
          body: {
            transaction: { status: 'SUCCESS' },
            order: { amount: 1_000_000, currency: 'idr' },
          },
          expectedCurrency: 'IDR',
        },
        {
          desc: 'explicit non-IDR',
          body: {
            transaction: { status: 'SUCCESS' },
            order: { amount: 100, currency: 'USD' },
          },
          expectedCurrency: 'USD',
        },
        {
          desc: 'omitted currency',
          body: {
            transaction: { status: 'SUCCESS' },
            order: { amount: 1_000_000 },
          },
          expectedCurrency: undefined,
        },
        {
          desc: 'blank currency',
          body: {
            transaction: { status: 'SUCCESS' },
            order: { amount: 1_000_000, currency: '   ' },
          },
          expectedCurrency: undefined,
        },
      ]

      for (const tc of payloads) {
        vi.stubGlobal(
          'fetch',
          vi.fn(
            async () =>
              new Response(JSON.stringify(tc.body), { status: 200 }),
          ),
        )
        try {
          const parsed = await queryDokuTransactionStatus('ES-BK-CURR', {
            clientId: TEST_CLIENT_ID,
            secretKey: TEST_SECRET,
            baseUrl: 'https://api-sandbox.doku.com',
          })
          expect(parsed.currency, tc.desc).toBe(tc.expectedCurrency)
        } finally {
          vi.unstubAllGlobals()
        }
      }
    })

    it('queryDokuTransactionStatus distinguishes explicit split_settlement values from omitted or malformed data', async () => {
      const cases = [
        {
          desc: 'explicit APPLIED',
          split_settlement: { status: 'APPLIED', fallback_to_default: false },
          expected: 'APPLIED',
        },
        {
          desc: 'explicit fallback_to_default=true',
          split_settlement: { status: 'APPLIED', fallback_to_default: true },
          expected: 'FALLBACK_DEFAULT_ACCOUNT',
        },
        {
          desc: 'explicit NOT_APPLICABLE',
          split_settlement: { status: 'NOT_APPLICABLE' },
          expected: 'NOT_APPLICABLE',
        },
        {
          desc: 'omitted split_settlement',
          split_settlement: undefined,
          expected: undefined,
        },
        {
          desc: 'empty split_settlement object',
          split_settlement: {},
          expected: undefined,
        },
        {
          desc: 'unrecognized split_settlement status',
          split_settlement: { status: 'UNKNOWN_STATE' },
          expected: undefined,
        },
        {
          desc: 'malformed string split_settlement',
          split_settlement: 'NOT_APPLICABLE',
          expected: undefined,
        },
        {
          desc: 'malformed non-boolean fallback_to_default',
          split_settlement: { status: 'APPLIED', fallback_to_default: 'true' },
          expected: undefined,
        },
      ]

      for (const tc of cases) {
        vi.stubGlobal(
          'fetch',
          vi.fn(
            async () =>
              new Response(
                JSON.stringify({
                  transaction: { status: 'SUCCESS' },
                  order: { amount: 1_000_000, currency: 'IDR' },
                  ...(tc.split_settlement !== undefined
                    ? { split_settlement: tc.split_settlement }
                    : {}),
                }),
                { status: 200 },
              ),
          ),
        )
        try {
          const parsed = await queryDokuTransactionStatus('ES-BK-SPLIT', {
            clientId: TEST_CLIENT_ID,
            secretKey: TEST_SECRET,
            baseUrl: 'https://api-sandbox.doku.com',
          })
          expect(parsed.splitSettlementStatus, tc.desc).toBe(tc.expected)
          if (tc.expected === undefined) {
            expect('splitSettlementStatus' in parsed, tc.desc).toBe(false)
          }
        } finally {
          vi.unstubAllGlobals()
        }
      }
    })

    it('SUCCESS with missing currency never reaches booking or itinerary-order finalizers and stays PENDING for retry', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const h = createWorkerHarness({
          payments: [
            makeBasePayment({
              id: 'pay-bk-no-curr',
              bookingId: 'booking-1',
              gatewayReference: 'ES-BK-NOCURR',
              splitSettlementStatus: 'PENDING_CONFIG',
            }),
            makeBasePayment({
              id: 'pay-itin-no-curr',
              bookingId: null,
              itineraryOrderId: 'itin-order-1',
              gatewayReference: 'ES-ITIN-NOCURR',
              idempotencyKey: 'idem-itin-no-curr',
              expectedIdr: 210_000,
              splitSettlementStatus: 'FALLBACK_DEFAULT_ACCOUNT',
            }),
          ],
          bookings: [makeBaseBooking()],
          itineraryOrders: [makeBaseItineraryOrder()],
          ...makeActiveHold(),
        })

        let attempt = 0
        await handleDokuReconcileJob(h.dbClient, {
          queryTransactionStatus: async (ref) => {
            attempt += 1
            return {
              gatewayReference: ref,
              paymentStatus: 'SUCCESS',
              amountIdr: ref === 'ES-BK-NOCURR' ? 1_000_000n : 210_000n,
              // currency omitted
            }
          },
          enqueueJob: h.enqueueJob,
          now: FIXED_NOW,
        })

        expect(attempt).toBe(2)
        expect(h.state.payments[0]).toMatchObject({
          paymentReconciliationStatus: 'PENDING',
          paymentStatus: 'PENDING',
          actualReceivedIdr: null,
          splitSettlementStatus: 'PENDING_CONFIG',
        })
        expect(h.state.payments[1]).toMatchObject({
          paymentReconciliationStatus: 'PENDING',
          paymentStatus: 'PENDING',
          actualReceivedIdr: null,
          splitSettlementStatus: 'FALLBACK_DEFAULT_ACCOUNT',
        })
        expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
        expect(h.state.itineraryOrders[0]?.orderStatus).toBe('PENDING_PAYMENT')
        expect(h.state.enqueuedJobs).toHaveLength(0)

        // Subsequent poll with explicit IDR succeeds normally
        await handleDokuReconcileJob(h.dbClient, {
          queryTransactionStatus: async (ref) => ({
            gatewayReference: ref,
            paymentStatus: 'SUCCESS',
            amountIdr: ref === 'ES-BK-NOCURR' ? 1_000_000n : 210_000n,
            currency: 'IDR',
            splitSettlementStatus: 'APPLIED',
          }),
          enqueueJob: h.enqueueJob,
          now: FIXED_NOW,
        })

        expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MATCHED')
        expect(h.state.payments[0]?.splitSettlementStatus).toBe('APPLIED')
        expect(h.state.bookings[0]?.bookingStatus).toBe('BOOKING_CONFIRMED')
        expect(h.state.payments[1]?.paymentReconciliationStatus).toBe('MATCHED')
        expect(h.state.payments[1]?.splitSettlementStatus).toBe('APPLIED')
        expect(h.state.itineraryOrders[0]?.orderStatus).toBe('PAID')
      } finally {
        warnSpy.mockRestore()
      }
    })

    it('omitted or malformed split_settlement in raw DOKU response preserves existing booking payment splitSettlementStatus', async () => {
      for (const rawSplit of [undefined, {}, { status: 'UNKNOWN' }, 'bad']) {
        const h = createWorkerHarness({
          payments: [
            makeBasePayment({
              splitSettlementStatus: 'FALLBACK_DEFAULT_ACCOUNT',
            }),
          ],
          bookings: [makeBaseBooking()],
          ...makeActiveHold(),
        })

        vi.stubGlobal(
          'fetch',
          vi.fn(
            async () =>
              new Response(
                JSON.stringify({
                  transaction: { status: 'SUCCESS' },
                  order: { amount: 1_000_000, currency: 'IDR' },
                  ...(rawSplit !== undefined ? { split_settlement: rawSplit } : {}),
                }),
                { status: 200 },
              ),
          ),
        )

        try {
          await handleDokuReconcileJob(h.dbClient, {
            queryTransactionStatus: (ref) =>
              queryDokuTransactionStatus(ref, {
                clientId: TEST_CLIENT_ID,
                secretKey: TEST_SECRET,
                baseUrl: 'https://api-sandbox.doku.com',
              }),
            enqueueJob: h.enqueueJob,
            now: FIXED_NOW,
          })
        } finally {
          vi.unstubAllGlobals()
        }

        expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MATCHED')
        expect(h.state.payments[0]?.splitSettlementStatus).toBe(
          'FALLBACK_DEFAULT_ACCOUNT',
        )
        expect(h.state.bookings[0]?.bookingStatus).toBe('BOOKING_CONFIRMED')
      }
    })
  })
})
