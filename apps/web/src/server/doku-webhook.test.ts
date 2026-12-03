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
import { signDokuRequest, verifyDokuWebhook } from '@encounter/integrations/doku'
import { describe, expect, it, vi } from 'vitest'

import { handleDokuWebhookPost } from './doku-webhook.server'

const TEST_CLIENT_ID = 'BRN-WEBHOOK-TEST'
const TEST_SECRET = 'SK-WEBHOOK-TEST-SECRET'
const FIXED_NOW = new Date('2026-12-02T10:00:00.000Z')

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

function createWebhookHarness(initial: {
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
      if (!node || typeof node !== 'object') return
      if ('value' in node && typeof (node as { value: unknown }).value === 'string') {
        out.push((node as { value: string }).value)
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

  function extractColName(cond: unknown): string | null {
    const chunks = (cond as { queryChunks?: unknown[] })?.queryChunks ?? []
    for (const c of chunks) {
      if (c && typeof c === 'object' && 'name' in c && typeof (c as { name: unknown }).name === 'string') {
        return (c as { name: string }).name
      }
    }
    return null
  }

  const dbClient = {
    transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      const tx = {
        execute: async () => ({ rows: [{ current_time: FIXED_NOW }] }),
        select: () => ({
          from: (table: unknown) => {
            if (table === payments) {
              return {
                where: (cond: unknown) => {
                  const col = extractColName(cond)
                  const vals = extractStrings(cond)
                  const val = vals[0]
                  const matched = state.payments.filter((p) => {
                    if (col === 'doku_request_id') return p.dokuRequestId === val
                    if (col === 'gateway_reference') return p.gatewayReference === val
                    return p.id === val
                  })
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
                  const matched = state.holdSchedules.filter((hs) => hs.holdId === val)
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
            if (table === itineraryOrders) {
              return {
                where: (cond: unknown) => {
                  const val = extractStrings(cond)[0]
                  const matched = state.itineraryOrders.filter(
                    (o) => o.creditedToBookingId === val || o.id === val,
                  )
                  return {
                    for: async () => matched,
                  }
                },
              }
            }
            throw new Error('Unexpected select table')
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
              } else if (table === inventoryHolds) {
                const row = state.holds.find((h) => h.id === val)
                if (row) Object.assign(row, values)
              } else if (table === availabilitySchedules) {
                const sched = state.schedules.find((s) => s.id === val)
                const hs = state.holdSchedules.find((item) => item.scheduleId === val)
                if (sched && hs) sched.committedCapacity += hs.quantity
              } else if (table === itineraryOrders) {
                const row = state.itineraryOrders.find((o) => o.id === val)
                if (row) Object.assign(row, values)
              }
            },
          }),
        }),
        insert: (table: unknown) => ({
          values: (vals: Record<string, unknown> | Record<string, unknown>[]) => {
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
              const row = { id: `outbox-${state.outboxRows.length + 1}`, ...(vals as object) }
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
    },
  } as unknown as DbClient

  const enqueueJob = vi.fn(async (_tx: unknown, queue: string, data: object) => {
    state.enqueuedJobs.push({ queue, data })
    return `job-${state.enqueuedJobs.length}`
  })

  function buildSignedRequest(input: {
    orderId: string
    amount: number
    requestId?: string
    status?: string
    currency?: string
  }) {
    const requestId = input.requestId ?? 'doku-req-1'
    const requestTimestamp = FIXED_NOW.toISOString().replace(/\.\d{3}Z$/, 'Z')
    const rawBody = JSON.stringify({
      order: {
        invoice_number: input.orderId,
        amount: input.amount,
        currency: input.currency ?? 'IDR',
      },
      transaction: { status: input.status ?? 'SUCCESS' },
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
    return new Request('https://example.test/api/webhooks/doku', {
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
  }

  async function sendWebhook(req: Request) {
    return handleDokuWebhookPost(req, {
      dbClient,
      enqueueJob,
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
  }

  return { state, enqueueJob, buildSignedRequest, sendWebhook }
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
    platformCommissionIdr: 150_000,
    supplierNetIdr: 850_000,
    communityShareIdr: 0,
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
    idempotencyKey: 'doku-chk:booking-1:1000000',
    dokuRequestId: null,
    splitSettlementStatus: 'NOT_APPLICABLE',
    expectedIdr: 1_000_000,
    actualReceivedIdr: null,
    paymentReconciliationStatus: 'PENDING',
    paymentStatus: 'INITIATED',
    paidAt: null,
    ...overrides,
  }
}

describe('DOKU booking webhook hardening (TASK 25.1)', () => {
  it('1. confirms booking when DOKU succeeds, booking is AWAITING_PAYMENT, and ACTIVE hold is unexpired', async () => {
    const h = createWebhookHarness({
      payments: [makeBasePayment()],
      bookings: [makeBaseBooking()],
      holds: [
        {
          id: 'hold-1',
          bookingId: 'booking-1',
          holdStatus: 'ACTIVE',
          expiresAt: new Date('2026-12-02T11:00:00.000Z'),
          releasedAt: null,
        },
      ],
      holdSchedules: [
        { id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 2 },
      ],
      schedules: [{ id: 'sched-1', committedCapacity: 1, totalCapacity: 10 }],
      itineraryOrders: [
        {
          id: 'itin-1',
          creditedToBookingId: 'booking-1',
          creditStatus: 'RESERVED',
          orderStatus: 'PAID',
        },
      ],
    })

    const res = await h.sendWebhook(
      h.buildSignedRequest({ orderId: 'ES-BK-1001', amount: 1_000_000 }),
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, bookingConfirmed: true })

    expect(h.state.bookings[0]?.bookingStatus).toBe('BOOKING_CONFIRMED')
    expect(h.state.bookings[0]?.settlementStatus).toBe('HELD')
    expect(h.state.bookings[0]?.webVoucherCode).toBe('ES-VCH-BK-1001')
    expect(h.state.bookings[0]?.webVoucherToken).toBeTruthy()
    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MATCHED')
    expect(h.state.holds[0]?.holdStatus).toBe('COMMITTED')
    expect(h.state.schedules[0]?.committedCapacity).toBe(3)
    expect(h.state.itineraryOrders[0]?.creditStatus).toBe('REDEEMED')
    expect(h.state.ledgerRows.length).toBeGreaterThan(0)
    expect(h.state.auditLogs).toHaveLength(1)
    expect(h.state.outboxRows).toHaveLength(1)
    expect(h.state.enqueuedJobs.map((j) => j.queue)).toEqual([
      'voucher.generate-pdf',
      'notify.dispatch',
    ])
  })

  it.each([
    {
      name: '2. expired hold',
      holds: [
        {
          id: 'hold-1',
          bookingId: 'booking-1',
          holdStatus: 'ACTIVE' as const,
          expiresAt: new Date('2026-12-02T09:59:00.000Z'),
          releasedAt: null,
        },
      ],
      expectedReason: 'HOLD_EXPIRED',
    },
    {
      name: '3. missing hold',
      holds: [],
      expectedReason: 'HOLD_NOT_FOUND',
    },
    {
      name: '4. RELEASED hold',
      holds: [
        {
          id: 'hold-1',
          bookingId: 'booking-1',
          holdStatus: 'RELEASED' as const,
          expiresAt: new Date('2026-12-02T11:00:00.000Z'),
          releasedAt: new Date('2026-12-02T09:30:00.000Z'),
        },
      ],
      expectedReason: 'HOLD_NOT_ACTIVE',
    },
  ])(
    '$name routes to MANUAL_REVIEW with zero confirmation, credit, voucher, ledger, or job side effects',
    async ({ holds, expectedReason }) => {
      const h = createWebhookHarness({
        payments: [makeBasePayment()],
        bookings: [makeBaseBooking()],
        holds,
        holdSchedules: [
          { id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 2 },
        ],
        schedules: [{ id: 'sched-1', committedCapacity: 1, totalCapacity: 10 }],
        itineraryOrders: [
          {
            id: 'itin-1',
            creditedToBookingId: 'booking-1',
            creditStatus: 'RESERVED',
            orderStatus: 'PAID',
          },
        ],
      })

      const res = await h.sendWebhook(
        h.buildSignedRequest({ orderId: 'ES-BK-1001', amount: 1_000_000 }),
      )
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body).toMatchObject({
        ok: true,
        manualReview: true,
        reason: expectedReason,
      })

      expect(h.state.payments[0]?.paymentReconciliationStatus).toBe(
        'MANUAL_REVIEW',
      )
      expect(h.state.payments[0]?.actualReceivedIdr).toBe(1_000_000)
      expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
      expect(h.state.bookings[0]?.settlementStatus).toBe('UNPAID')
      expect(h.state.bookings[0]?.webVoucherCode).toBeNull()
      expect(h.state.bookings[0]?.webVoucherToken).toBeNull()
      expect(h.state.schedules[0]?.committedCapacity).toBe(1)
      expect(h.state.itineraryOrders[0]?.creditStatus).toBe('RESERVED')
      expect(h.state.ledgerRows).toHaveLength(0)
      expect(h.state.auditLogs).toHaveLength(0)
      expect(h.state.outboxRows).toHaveLength(0)
      expect(h.state.enqueuedJobs).toHaveLength(0)
    },
  )

  it('5. routes EXPIRED booking to MANUAL_REVIEW with 200 acknowledgment', async () => {
    const h = createWebhookHarness({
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

    const res = await h.sendWebhook(
      h.buildSignedRequest({ orderId: 'ES-BK-1001', amount: 1_000_000 }),
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      ok: true,
      manualReview: true,
      reason: 'BOOKING_EXPIRED',
    })
    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(h.state.payments[0]?.paymentStatus).toBe('LATE_WEBHOOK_POST_EXPIRED')
    expect(h.state.bookings[0]?.bookingStatus).toBe('EXPIRED')
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it.each([
    'CANCELLED_BY_TRAVELER',
    'REJECTED_BY_SUPPLIER',
    'BOOKING_CONFIRMED',
  ])(
    '6/7. does not confirm or overwrite booking in ineligible state %s',
    async (bookingStatus) => {
      const h = createWebhookHarness({
        payments: [makeBasePayment()],
        bookings: [
          makeBaseBooking({
            bookingStatus,
            webVoucherCode:
              bookingStatus === 'BOOKING_CONFIRMED' ? 'ES-VCH-EXISTING' : null,
          }),
        ],
        holds: [
          {
            id: 'hold-1',
            bookingId: 'booking-1',
            holdStatus: 'ACTIVE',
            expiresAt: new Date('2026-12-02T11:00:00.000Z'),
            releasedAt: null,
          },
        ],
        holdSchedules: [
          { id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 2 },
        ],
        schedules: [{ id: 'sched-1', committedCapacity: 1, totalCapacity: 10 }],
      })

      const res = await h.sendWebhook(
        h.buildSignedRequest({ orderId: 'ES-BK-1001', amount: 1_000_000 }),
      )
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({
        ok: true,
        manualReview: true,
        reason: 'BOOKING_NOT_AWAITING_PAYMENT',
        bookingStatus,
      })
      expect(h.state.payments[0]?.paymentReconciliationStatus).toBe(
        'MANUAL_REVIEW',
      )
      expect(h.state.bookings[0]?.bookingStatus).toBe(bookingStatus)
      expect(h.state.schedules[0]?.committedCapacity).toBe(1)
      expect(h.state.ledgerRows).toHaveLength(0)
      expect(h.state.enqueuedJobs).toHaveLength(0)
    },
  )

  it('8/13. duplicate verified webhook does not double-commit inventory or duplicate side effects', async () => {
    const h = createWebhookHarness({
      payments: [makeBasePayment()],
      bookings: [makeBaseBooking()],
      holds: [
        {
          id: 'hold-1',
          bookingId: 'booking-1',
          holdStatus: 'ACTIVE',
          expiresAt: new Date('2026-12-02T11:00:00.000Z'),
          releasedAt: null,
        },
      ],
      holdSchedules: [
        { id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 2 },
      ],
      schedules: [{ id: 'sched-1', committedCapacity: 0, totalCapacity: 10 }],
    })

    const first = await h.sendWebhook(
      h.buildSignedRequest({
        orderId: 'ES-BK-1001',
        amount: 1_000_000,
        requestId: 'req-1',
      }),
    )
    expect(first.status).toBe(200)

    const secondSameReq = await h.sendWebhook(
      h.buildSignedRequest({
        orderId: 'ES-BK-1001',
        amount: 1_000_000,
        requestId: 'req-1',
      }),
    )
    expect(secondSameReq.status).toBe(200)
    expect(await secondSameReq.json()).toEqual({ ok: true, idempotent: true })

    const thirdNewReq = await h.sendWebhook(
      h.buildSignedRequest({
        orderId: 'ES-BK-1001',
        amount: 1_000_000,
        requestId: 'req-2',
      }),
    )
    expect(thirdNewReq.status).toBe(200)
    expect(await thirdNewReq.json()).toEqual({ ok: true, idempotent: true })

    expect(h.state.schedules[0]?.committedCapacity).toBe(2)
    expect(h.state.auditLogs).toHaveLength(1)
    expect(h.state.enqueuedJobs).toHaveLength(2)
  })

  it.each(['MANUAL_REVIEW', 'REJECTED'] as const)(
    'does not overwrite existing %s payment reconciliation status on callback',
    async (status) => {
      const h = createWebhookHarness({
        payments: [
          makeBasePayment({
            paymentReconciliationStatus: status,
            paymentStatus: status === 'MANUAL_REVIEW' ? 'LATE_WEBHOOK_POST_EXPIRED' : 'FAILED',
          }),
        ],
        bookings: [makeBaseBooking()],
      })

      const res = await h.sendWebhook(
        h.buildSignedRequest({
          orderId: 'ES-BK-1001',
          amount: 1_000_000,
          requestId: 'req-retry-after-terminal',
        }),
      )
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        ok: true,
        idempotent: true,
        reconciliationStatus: status,
      })
      expect(h.state.payments[0]?.paymentReconciliationStatus).toBe(status)
      expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
    },
  )

  it('14. failed provider amount validation rejects with 409 and does not commit or confirm', async () => {
    const h = createWebhookHarness({
      payments: [makeBasePayment({ expectedIdr: 1_000_000 })],
      bookings: [makeBaseBooking()],
      holds: [
        {
          id: 'hold-1',
          bookingId: 'booking-1',
          holdStatus: 'ACTIVE',
          expiresAt: new Date('2026-12-02T11:00:00.000Z'),
          releasedAt: null,
        },
      ],
      holdSchedules: [
        { id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 2 },
      ],
      schedules: [{ id: 'sched-1', committedCapacity: 0, totalCapacity: 10 }],
    })

    const res = await h.sendWebhook(
      h.buildSignedRequest({ orderId: 'ES-BK-1001', amount: 500_000 }),
    )
    expect(res.status).toBe(409)
    expect(h.state.holds[0]?.holdStatus).toBe('ACTIVE')
    expect(h.state.schedules[0]?.committedCapacity).toBe(0)
    expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it('15. routes REJECTED+EXPIRED payment receiving verified SUCCESS to MANUAL_REVIEW without booking/inventory side effects', async () => {
    const h = createWebhookHarness({
      payments: [
        makeBasePayment({
          paymentReconciliationStatus: 'REJECTED',
          paymentStatus: 'EXPIRED',
          paymentChannel: 'VA_BCA',
        }),
      ],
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
      itineraryOrders: [
        {
          id: 'itinerary-1',
          creditedToBookingId: 'booking-1',
          creditStatus: 'RESERVED',
          orderStatus: 'PAID',
        },
      ],
    })

    const res = await h.sendWebhook(
      h.buildSignedRequest({
        orderId: 'ES-BK-1001',
        amount: 1_000_000,
        requestId: 'req-late-success-1',
      }),
    )

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      ok: true,
      manualReview: true,
      reason: 'LATE_SUCCESS_AFTER_EXPIRED',
    })

    const payment = h.state.payments[0]
    expect(payment?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(payment?.paymentStatus).toBe('LATE_SUCCESS_AFTER_EXPIRED')
    expect(payment?.actualReceivedIdr).toBe(1_000_000)
    expect(payment?.dokuRequestId).toBe('req-late-success-1')
    expect(payment?.gatewayReference).toBe('ES-BK-1001')
    expect(payment?.paymentChannel).toBe('QRIS')
    expect(payment?.paidAt).toBeInstanceOf(Date)

    expect(h.state.bookings[0]?.bookingStatus).toBe('EXPIRED')
    expect(h.state.bookings[0]?.settlementStatus).toBe('UNPAID')
    expect(h.state.bookings[0]?.webVoucherCode).toBeNull()
    expect(h.state.bookings[0]?.webVoucherToken).toBeNull()
    expect(h.state.holds[0]?.holdStatus).toBe('RELEASED')
    expect(h.state.schedules[0]?.committedCapacity).toBe(0)
    expect(h.state.itineraryOrders[0]?.creditStatus).toBe('RESERVED')
    expect(h.state.ledgerRows).toHaveLength(0)
    expect(h.state.auditLogs).toHaveLength(0)
    expect(h.state.outboxRows).toHaveLength(0)
    expect(h.state.enqueuedJobs).toHaveLength(0)

    // Duplicate late SUCCESS (same requestId and new requestId) must be idempotent
    const dupSame = await h.sendWebhook(
      h.buildSignedRequest({
        orderId: 'ES-BK-1001',
        amount: 1_000_000,
        requestId: 'req-late-success-1',
      }),
    )
    expect(dupSame.status).toBe(200)
    expect(await dupSame.json()).toEqual({ ok: true, idempotent: true })

    const dupNew = await h.sendWebhook(
      h.buildSignedRequest({
        orderId: 'ES-BK-1001',
        amount: 1_000_000,
        requestId: 'req-late-success-2',
      }),
    )
    expect(dupNew.status).toBe(200)
    expect(await dupNew.json()).toEqual({
      ok: true,
      idempotent: true,
      reconciliationStatus: 'MANUAL_REVIEW',
    })
    expect(h.state.payments[0]?.dokuRequestId).toBe('req-late-success-1')
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it('16. REJECTED+EXPIRED payment with mismatched positive IDR amount on late SUCCESS transitions to MANUAL_REVIEW without booking/inventory side effects', async () => {
    const h = createWebhookHarness({
      payments: [
        makeBasePayment({
          paymentReconciliationStatus: 'REJECTED',
          paymentStatus: 'EXPIRED',
          expectedIdr: 1_000_000,
          paymentChannel: 'VA_BCA',
        }),
      ],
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
      itineraryOrders: [
        {
          id: 'itinerary-1',
          creditedToBookingId: 'booking-1',
          creditStatus: 'RESERVED',
          orderStatus: 'PAID',
        },
      ],
    })

    const mismatchRes = await h.sendWebhook(
      h.buildSignedRequest({
        orderId: 'ES-BK-1001',
        amount: 500_000,
        requestId: 'req-late-bad-amt',
      }),
    )
    expect(mismatchRes.status).toBe(200)
    expect(await mismatchRes.json()).toEqual({
      ok: true,
      manualReview: true,
      reason: 'LATE_SUCCESS_AFTER_EXPIRED_AMOUNT_MISMATCH',
    })

    const payment = h.state.payments[0]
    expect(payment?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(payment?.paymentStatus).toBe(
      'LATE_SUCCESS_AFTER_EXPIRED_AMOUNT_MISMATCH',
    )
    expect(payment?.expectedIdr).toBe(1_000_000)
    expect(payment?.actualReceivedIdr).toBe(500_000)
    expect(payment?.dokuRequestId).toBe('req-late-bad-amt')
    expect(payment?.gatewayReference).toBe('ES-BK-1001')
    expect(payment?.paymentChannel).toBe('QRIS')
    expect(payment?.paidAt).toBeInstanceOf(Date)

    expect(h.state.bookings[0]?.bookingStatus).toBe('EXPIRED')
    expect(h.state.bookings[0]?.settlementStatus).toBe('UNPAID')
    expect(h.state.bookings[0]?.webVoucherCode).toBeNull()
    expect(h.state.bookings[0]?.webVoucherToken).toBeNull()
    expect(h.state.holds[0]?.holdStatus).toBe('RELEASED')
    expect(h.state.schedules[0]?.committedCapacity).toBe(0)
    expect(h.state.itineraryOrders[0]?.creditStatus).toBe('RESERVED')
    expect(h.state.ledgerRows).toHaveLength(0)
    expect(h.state.auditLogs).toHaveLength(0)
    expect(h.state.outboxRows).toHaveLength(0)
    expect(h.state.enqueuedJobs).toHaveLength(0)

    const dupSame = await h.sendWebhook(
      h.buildSignedRequest({
        orderId: 'ES-BK-1001',
        amount: 500_000,
        requestId: 'req-late-bad-amt',
      }),
    )
    expect(dupSame.status).toBe(200)
    expect(await dupSame.json()).toEqual({ ok: true, idempotent: true })

    const dupNew = await h.sendWebhook(
      h.buildSignedRequest({
        orderId: 'ES-BK-1001',
        amount: 1_000_000,
        requestId: 'req-late-bad-amt-2',
      }),
    )
    expect(dupNew.status).toBe(200)
    expect(await dupNew.json()).toEqual({
      ok: true,
      idempotent: true,
      reconciliationStatus: 'MANUAL_REVIEW',
    })
    expect(h.state.payments[0]?.paymentStatus).toBe(
      'LATE_SUCCESS_AFTER_EXPIRED_AMOUNT_MISMATCH',
    )
    expect(h.state.payments[0]?.actualReceivedIdr).toBe(500_000)
    expect(h.state.payments[0]?.dokuRequestId).toBe('req-late-bad-amt')
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it('17. REJECTED+EXPIRED payment with authenticated non-IDR currency on late SUCCESS transitions to MANUAL_REVIEW without storing foreign amount as IDR', async () => {
    const h = createWebhookHarness({
      payments: [
        makeBasePayment({
          paymentReconciliationStatus: 'REJECTED',
          paymentStatus: 'EXPIRED',
          expectedIdr: 1_000_000,
          paymentChannel: 'VA_BCA',
        }),
      ],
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

    const res = await h.sendWebhook(
      h.buildSignedRequest({
        orderId: 'ES-BK-1001',
        amount: 65,
        currency: 'USD',
        requestId: 'req-late-usd-1',
      }),
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      ok: true,
      manualReview: true,
      reason: 'LATE_SUCCESS_AFTER_EXPIRED_CURRENCY_MISMATCH',
    })

    const payment = h.state.payments[0]
    expect(payment?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(payment?.paymentStatus).toBe(
      'LATE_SUCCESS_AFTER_EXPIRED_CURRENCY_MISMATCH',
    )
    expect(payment?.expectedIdr).toBe(1_000_000)
    expect(payment?.actualReceivedIdr).toBeNull()
    expect(payment?.dokuRequestId).toBe('req-late-usd-1')
    expect(payment?.gatewayReference).toBe('ES-BK-1001')
    expect(payment?.paymentChannel).toBe('QRIS')
    expect(payment?.paidAt).toBeInstanceOf(Date)

    expect(h.state.bookings[0]?.bookingStatus).toBe('EXPIRED')
    expect(h.state.bookings[0]?.settlementStatus).toBe('UNPAID')
    expect(h.state.holds[0]?.holdStatus).toBe('RELEASED')
    expect(h.state.schedules[0]?.committedCapacity).toBe(0)
    expect(h.state.ledgerRows).toHaveLength(0)
    expect(h.state.auditLogs).toHaveLength(0)
    expect(h.state.outboxRows).toHaveLength(0)
    expect(h.state.enqueuedJobs).toHaveLength(0)

    const dupNew = await h.sendWebhook(
      h.buildSignedRequest({
        orderId: 'ES-BK-1001',
        amount: 1_000_000,
        currency: 'IDR',
        requestId: 'req-late-usd-2',
      }),
    )
    expect(dupNew.status).toBe(200)
    expect(await dupNew.json()).toEqual({
      ok: true,
      idempotent: true,
      reconciliationStatus: 'MANUAL_REVIEW',
    })
    expect(h.state.payments[0]?.actualReceivedIdr).toBeNull()
    expect(h.state.payments[0]?.dokuRequestId).toBe('req-late-usd-1')
  })

  it('18. invalid signature on REJECTED+EXPIRED payment is rejected with 401 without any payment mutation', async () => {
    const h = createWebhookHarness({
      payments: [
        makeBasePayment({
          paymentReconciliationStatus: 'REJECTED',
          paymentStatus: 'EXPIRED',
        }),
      ],
      bookings: [makeBaseBooking({ bookingStatus: 'EXPIRED' })],
    })

    const reqTimestamp = FIXED_NOW.toISOString().replace(/\.\d{3}Z$/, 'Z')
    const badReq = new Request('https://example.test/api/webhooks/doku', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'client-id': TEST_CLIENT_ID,
        'request-id': 'req-bad-sig',
        'request-timestamp': reqTimestamp,
        signature: 'HMACSHA256=invalid-signature',
      },
      body: JSON.stringify({
        order: { invoice_number: 'ES-BK-1001', amount: 500_000, currency: 'IDR' },
        transaction: { status: 'SUCCESS' },
        channel: { id: 'QRIS' },
      }),
    })

    const res = await h.sendWebhook(badReq)
    expect(res.status).toBe(401)
    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('REJECTED')
    expect(h.state.payments[0]?.paymentStatus).toBe('EXPIRED')
    expect(h.state.payments[0]?.dokuRequestId).toBeNull()
    expect(h.state.payments[0]?.actualReceivedIdr).toBeNull()
  })

  it.each([
    { name: 'invalid JSON', rawBody: '{not-json' },
    {
      name: 'missing transaction status',
      rawBody: JSON.stringify({
        order: { invoice_number: 'ES-BK-1001', amount: 500_000, currency: 'IDR' },
      }),
    },
    {
      name: 'non-positive amount',
      rawBody: JSON.stringify({
        order: { invoice_number: 'ES-BK-1001', amount: 0, currency: 'IDR' },
        transaction: { status: 'SUCCESS' },
      }),
    },
    {
      name: 'non-integer IDR amount',
      rawBody: JSON.stringify({
        order: { invoice_number: 'ES-BK-1001', amount: 100.5, currency: 'IDR' },
        transaction: { status: 'SUCCESS' },
      }),
    },
  ])(
    '19. malformed signed payload ($name) is rejected with 401 and never recorded as verified success',
    async ({ rawBody }) => {
      const h = createWebhookHarness({
        payments: [
          makeBasePayment({
            paymentReconciliationStatus: 'REJECTED',
            paymentStatus: 'EXPIRED',
          }),
        ],
        bookings: [makeBaseBooking({ bookingStatus: 'EXPIRED' })],
      })

      const requestId = 'req-malformed-1'
      const requestTimestamp = FIXED_NOW.toISOString().replace(/\.\d{3}Z$/, 'Z')
      const signature = signDokuRequest({
        clientId: TEST_CLIENT_ID,
        requestId,
        requestTimestamp,
        requestTarget: '/api/webhooks/doku',
        rawBody,
        secretKey: TEST_SECRET,
      })

      const res = await h.sendWebhook(
        new Request('https://example.test/api/webhooks/doku', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'client-id': TEST_CLIENT_ID,
            'request-id': requestId,
            'request-timestamp': requestTimestamp,
            signature,
          },
          body: rawBody,
        }),
      )

      expect(res.status).toBe(401)
      expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('REJECTED')
      expect(h.state.payments[0]?.paymentStatus).toBe('EXPIRED')
      expect(h.state.payments[0]?.dokuRequestId).toBeNull()
      expect(h.state.payments[0]?.actualReceivedIdr).toBeNull()
    },
  )

  it('20. genuine REJECTED+FAILED payment remains REJECTED+FAILED even on mismatched late SUCCESS', async () => {
    const h = createWebhookHarness({
      payments: [
        makeBasePayment({
          paymentReconciliationStatus: 'REJECTED',
          paymentStatus: 'FAILED',
        }),
      ],
      bookings: [makeBaseBooking({ bookingStatus: 'AWAITING_PAYMENT' })],
    })

    const res = await h.sendWebhook(
      h.buildSignedRequest({
        orderId: 'ES-BK-1001',
        amount: 500_000,
        requestId: 'req-failed-mismatch',
      }),
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      ok: true,
      idempotent: true,
      reconciliationStatus: 'REJECTED',
    })
    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('REJECTED')
    expect(h.state.payments[0]?.paymentStatus).toBe('FAILED')
    expect(h.state.payments[0]?.actualReceivedIdr).toBeNull()
  })
})
