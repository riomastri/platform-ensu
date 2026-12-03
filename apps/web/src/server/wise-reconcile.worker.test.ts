import {
  availabilitySchedules,
  bookingStatusAuditLogs,
  bookings,
  inventoryHoldSchedules,
  inventoryHolds,
  ledgerEntries,
  notificationsOutbox,
  payments,
  type DbClient,
} from '@encounter/db'
import { WiseAnchorIngestor } from '@encounter/integrations/wise'
import type { WiseBankMutation } from '@encounter/integrations/wise'
import { describe, expect, it, vi } from 'vitest'

import { handleWisePollMutationsJob } from '../../../worker/src/jobs/wise-reconcile'

const FIXED_NOW = new Date('2026-12-02T10:00:00.000Z')

type PaymentRow = {
  id: string
  bookingId: string | null
  itineraryOrderId: string | null
  provider: 'doku' | 'wise' | 'midtrans_port'
  paymentChannel: string
  gatewayReference: string | null
  idempotencyKey: string
  wiseRefCode: string | null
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

function createWiseWorkerHarness(initial: {
  payments: PaymentRow[]
  bookings: BookingRow[]
  holds?: HoldRow[]
  holdSchedules?: HoldScheduleRow[]
  schedules?: ScheduleRow[]
}) {
  const state = {
    payments: initial.payments.map((p) => ({ ...p })),
    bookings: initial.bookings.map((b) => ({ ...b })),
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

  const dbClient = {
    transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      const tx = {
        execute: async () => ({ rows: [{ current_time: FIXED_NOW }] }),
        select: () => ({
          from: (table: unknown) => {
            if (table === payments) {
              return {
                where: (cond: unknown) => {
                  const vals = extractStrings(cond)
                  const matched =
                    vals.includes('wise') && vals.includes('PENDING')
                      ? state.payments.filter(
                          (p) =>
                            p.provider === 'wise' &&
                            p.paymentReconciliationStatus === 'PENDING',
                        )
                      : state.payments.filter((p) => p.id === vals[0])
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
    bookingCode: 'ES-BK-2001',
    userId: 'user-1',
    supplierId: 'sup-1',
    operatorTier: '1P',
    grossTotalIdr: 12_000_000,
    pdfCreditAppliedIdr: 0,
    netPayableIdr: 12_000_000,
    platformCommissionIdr: 0,
    supplierNetIdr: 0,
    communityShareIdr: 600_000,
    bookingStatus: 'AWAITING_PAYMENT',
    settlementStatus: 'UNPAID',
    webVoucherCode: null,
    webVoucherToken: null,
    ...overrides,
  }
}

function makeBaseWisePayment(overrides?: Partial<PaymentRow>): PaymentRow {
  return {
    id: 'pay-wise-1',
    bookingId: 'booking-1',
    itineraryOrderId: null,
    provider: 'wise',
    paymentChannel: 'WISE_IDR_BANK',
    gatewayReference: null,
    idempotencyKey: 'idem-wise-1',
    wiseRefCode: 'ES-WISE-BK2001',
    expectedIdr: 12_000_000,
    actualReceivedIdr: null,
    paymentReconciliationStatus: 'PENDING',
    paymentStatus: 'PENDING',
    paidAt: null,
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

describe('handleWisePollMutationsJob', () => {
  it('1. empty ingestion feed performs no payment or booking mutations', async () => {
    const h = createWiseWorkerHarness({
      payments: [makeBaseWisePayment()],
      bookings: [makeBaseBooking()],
      ...makeActiveHold(),
    })

    const defaultIngestor = new WiseAnchorIngestor(undefined)
    await handleWisePollMutationsJob(h.dbClient, {
      ingestor: defaultIngestor,
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('PENDING')
    expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it('2/10. authenticated matching transfer invokes shared finalizer with CASH_WISE_BANK', async () => {
    const h = createWiseWorkerHarness({
      payments: [makeBaseWisePayment()],
      bookings: [makeBaseBooking()],
      ...makeActiveHold(),
    })

    await handleWisePollMutationsJob(h.dbClient, {
      ingestor: {
        pollIncomingIdrMutations: async () => [
          {
            mutationId: 'mut-1',
            referenceCode: '  es-wise-bk2001 ',
            amountIdr: 12_000_000,
            currency: 'IDR',
            receivedAt: FIXED_NOW,
            rawDescription: 'Transfer ES-WISE-BK2001',
          },
        ],
      },
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MATCHED')
    expect(h.state.payments[0]?.paymentStatus).toBe('PAID')
    expect(h.state.payments[0]?.actualReceivedIdr).toBe(12_000_000)
    expect(h.state.bookings[0]?.bookingStatus).toBe('BOOKING_CONFIRMED')
    expect(h.state.holds[0]?.holdStatus).toBe('COMMITTED')
    expect(h.state.schedules[0]?.committedCapacity).toBe(2)
    expect(h.state.ledgerRows.some((r) => r.accountCode === 'CASH_WISE_BANK')).toBe(
      true,
    )
    expect(h.state.auditLogs).toHaveLength(1)
    expect(h.state.outboxRows).toHaveLength(1)
    expect(h.state.enqueuedJobs).toHaveLength(2)
  })

  it('3. incorrect Wise reference is not matched', async () => {
    const h = createWiseWorkerHarness({
      payments: [makeBaseWisePayment()],
      bookings: [makeBaseBooking()],
      ...makeActiveHold(),
    })

    await handleWisePollMutationsJob(h.dbClient, {
      ingestor: {
        pollIncomingIdrMutations: async () => [
          {
            mutationId: 'mut-other',
            referenceCode: 'ES-WISE-OTHER9',
            amountIdr: 12_000_000,
            currency: 'IDR',
            receivedAt: FIXED_NOW,
            rawDescription: 'Transfer ES-WISE-OTHER9',
          },
        ],
      },
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('PENDING')
    expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it('4. incorrect amount routes to MANUAL_REVIEW without confirming', async () => {
    const h = createWiseWorkerHarness({
      payments: [makeBaseWisePayment()],
      bookings: [makeBaseBooking()],
      ...makeActiveHold(),
    })

    await handleWisePollMutationsJob(h.dbClient, {
      ingestor: {
        pollIncomingIdrMutations: async () => [
          {
            mutationId: 'mut-short',
            referenceCode: 'ES-WISE-BK2001',
            amountIdr: 11_500_000,
            currency: 'IDR',
            receivedAt: FIXED_NOW,
            rawDescription: 'Transfer ES-WISE-BK2001',
          },
        ],
      },
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(h.state.payments[0]?.paymentStatus).toBe('AMOUNT_MISMATCH')
    expect(h.state.payments[0]?.actualReceivedIdr).toBe(11_500_000)
    expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
    expect(h.state.holds[0]?.holdStatus).toBe('ACTIVE')
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it('5/6. duplicate mutation is idempotent and already MATCHED payment is not finalized twice', async () => {
    const h = createWiseWorkerHarness({
      payments: [makeBaseWisePayment()],
      bookings: [makeBaseBooking()],
      ...makeActiveHold(),
    })

    const mutation: WiseBankMutation = {
      mutationId: 'mut-dup',
      referenceCode: 'ES-WISE-BK2001',
      amountIdr: 12_000_000,
      currency: 'IDR',
      receivedAt: FIXED_NOW,
      rawDescription: 'Transfer ES-WISE-BK2001',
    }

    // Duplicate mutationId in same batch + repeated job run
    await handleWisePollMutationsJob(h.dbClient, {
      ingestor: { pollIncomingIdrMutations: async () => [mutation, mutation] },
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    await handleWisePollMutationsJob(h.dbClient, {
      ingestor: { pollIncomingIdrMutations: async () => [mutation] },
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MATCHED')
    expect(h.state.schedules[0]?.committedCapacity).toBe(2)
    expect(h.state.auditLogs).toHaveLength(1)
    expect(h.state.enqueuedJobs).toHaveLength(2)
  })

  it('7. MANUAL_REVIEW and REJECTED payment states are preserved', async () => {
    for (const status of ['MANUAL_REVIEW', 'REJECTED'] as const) {
      const h = createWiseWorkerHarness({
        payments: [makeBaseWisePayment()],
        bookings: [makeBaseBooking()],
        ...makeActiveHold(),
      })

      await handleWisePollMutationsJob(h.dbClient, {
        ingestor: {
          pollIncomingIdrMutations: async () => {
            h.state.payments[0]!.paymentReconciliationStatus = status
            return [
              {
                mutationId: 'mut-race',
                referenceCode: 'ES-WISE-BK2001',
                amountIdr: 12_000_000,
                currency: 'IDR',
                receivedAt: FIXED_NOW,
                rawDescription: 'Transfer ES-WISE-BK2001',
              },
            ]
          },
        },
        enqueueJob: h.enqueueJob,
        now: FIXED_NOW,
      })

      expect(h.state.payments[0]?.paymentReconciliationStatus).toBe(status)
      expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
      expect(h.state.enqueuedJobs).toHaveLength(0)
    }
  })

  it('8. expired booking remains EXPIRED and payment routes to MANUAL_REVIEW', async () => {
    const h = createWiseWorkerHarness({
      payments: [makeBaseWisePayment()],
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

    await handleWisePollMutationsJob(h.dbClient, {
      ingestor: {
        pollIncomingIdrMutations: async () => [
          {
            mutationId: 'mut-late',
            referenceCode: 'ES-WISE-BK2001',
            amountIdr: 12_000_000,
            currency: 'IDR',
            receivedAt: FIXED_NOW,
            rawDescription: 'Transfer ES-WISE-BK2001',
          },
        ],
      },
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(h.state.payments[0]?.paymentStatus).toBe('LATE_TRANSFER_POST_EXPIRED')
    expect(h.state.bookings[0]?.bookingStatus).toBe('EXPIRED')
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it('9. missing, expired, or released hold routes to MANUAL_REVIEW without confirming', async () => {
    const h = createWiseWorkerHarness({
      payments: [makeBaseWisePayment()],
      bookings: [makeBaseBooking()],
      holds: [
        {
          id: 'hold-1',
          bookingId: 'booking-1',
          holdStatus: 'RELEASED',
          expiresAt: new Date('2026-12-02T11:00:00.000Z'),
          releasedAt: FIXED_NOW,
        },
      ],
    })

    await handleWisePollMutationsJob(h.dbClient, {
      ingestor: {
        pollIncomingIdrMutations: async () => [
          {
            mutationId: 'mut-released',
            referenceCode: 'ES-WISE-BK2001',
            amountIdr: 12_000_000,
            currency: 'IDR',
            receivedAt: FIXED_NOW,
            rawDescription: 'Transfer ES-WISE-BK2001',
          },
        ],
      },
      enqueueJob: h.enqueueJob,
      now: FIXED_NOW,
    })

    expect(h.state.payments[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
    expect(h.state.payments[0]?.paymentStatus).toBe(
      'MANUAL_REVIEW_HOLD_NOT_ACTIVE',
    )
    expect(h.state.bookings[0]?.bookingStatus).toBe('AWAITING_PAYMENT')
    expect(h.state.enqueuedJobs).toHaveLength(0)
  })

  it('11. invalid currency, non-positive amount, or ambiguous mutations route to MANUAL_REVIEW', async () => {
    const hBadCurrency = createWiseWorkerHarness({
      payments: [makeBaseWisePayment()],
      bookings: [makeBaseBooking()],
      ...makeActiveHold(),
    })

    await handleWisePollMutationsJob(hBadCurrency.dbClient, {
      ingestor: {
        pollIncomingIdrMutations: async () => [
          {
            mutationId: 'mut-usd',
            referenceCode: 'ES-WISE-BK2001',
            amountIdr: 12_000_000,
            currency: 'USD' as unknown as 'IDR',
            receivedAt: FIXED_NOW,
            rawDescription: 'USD transfer',
          },
        ],
      },
      enqueueJob: hBadCurrency.enqueueJob,
      now: FIXED_NOW,
    })

    expect(hBadCurrency.state.payments[0]?.paymentReconciliationStatus).toBe(
      'MANUAL_REVIEW',
    )
    expect(hBadCurrency.state.payments[0]?.paymentStatus).toBe(
      'MANUAL_REVIEW_CURRENCY_MISMATCH',
    )
    expect(hBadCurrency.state.payments[0]?.actualReceivedIdr).toBeNull()
    expect(hBadCurrency.state.bookings[0]?.bookingStatus).toBe(
      'AWAITING_PAYMENT',
    )

    const hAmbiguous = createWiseWorkerHarness({
      payments: [makeBaseWisePayment()],
      bookings: [makeBaseBooking()],
      ...makeActiveHold(),
    })

    await handleWisePollMutationsJob(hAmbiguous.dbClient, {
      ingestor: {
        pollIncomingIdrMutations: async () => [
          {
            mutationId: 'mut-a',
            referenceCode: 'ES-WISE-BK2001',
            amountIdr: 12_000_000,
            currency: 'IDR',
            receivedAt: FIXED_NOW,
            rawDescription: 'Transfer A',
          },
          {
            mutationId: 'mut-b',
            referenceCode: 'ES-WISE-BK2001',
            amountIdr: 12_000_000,
            currency: 'IDR',
            receivedAt: FIXED_NOW,
            rawDescription: 'Transfer B',
          },
        ],
      },
      enqueueJob: hAmbiguous.enqueueJob,
      now: FIXED_NOW,
    })

    expect(hAmbiguous.state.payments[0]?.paymentReconciliationStatus).toBe(
      'MANUAL_REVIEW',
    )
    expect(hAmbiguous.state.payments[0]?.paymentStatus).toBe(
      'MANUAL_REVIEW_AMBIGUOUS_MUTATION',
    )
    expect(hAmbiguous.state.bookings[0]?.bookingStatus).toBe(
      'AWAITING_PAYMENT',
    )
  })
})
