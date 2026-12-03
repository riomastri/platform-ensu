import { itineraryOrders, ledgerEntries, payments } from '@encounter/db'
import { describe, expect, it, vi } from 'vitest'

import type { DrizzleTx } from './booking-payment-finalizer'
import { finalizeItineraryOrderPaymentTx } from './itinerary-order-payment-finalizer'

const FIXED_NOW = new Date('2026-12-02T10:00:00.000Z')
const EXISTING_PAID_AT = new Date('2026-12-01T08:30:00.000Z')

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
  paymentReconciliationStatus:
    | 'PENDING'
    | 'MATCHED'
    | 'MANUAL_REVIEW'
    | 'REJECTED'
  paymentStatus: string
  paidAt: Date | null
}

type ItineraryOrderRow = {
  id: string
  orderStatus: 'PENDING_PAYMENT' | 'PAID' | 'PDF_READY' | 'PDF_FAILED' | 'REFUNDED'
}

function makePayment(overrides: Partial<PaymentRow> = {}): PaymentRow {
  const id = overrides.id ?? 'pay-itin-1'
  return {
    id,
    bookingId: overrides.bookingId ?? null,
    itineraryOrderId:
      overrides.itineraryOrderId === undefined
        ? 'itin-order-1'
        : overrides.itineraryOrderId,
    provider: overrides.provider ?? 'doku',
    paymentChannel: overrides.paymentChannel ?? 'CARD,QRIS,VA,EWALLET',
    gatewayReference:
      overrides.gatewayReference === undefined
        ? `DOKU-${id}`
        : overrides.gatewayReference,
    idempotencyKey: overrides.idempotencyKey ?? `doku-itin:${id}`,
    dokuRequestId:
      overrides.dokuRequestId === undefined ? null : overrides.dokuRequestId,
    splitSettlementStatus:
      overrides.splitSettlementStatus ?? 'NOT_APPLICABLE',
    expectedIdr: overrides.expectedIdr ?? 210_000,
    actualReceivedIdr: overrides.actualReceivedIdr ?? null,
    paymentReconciliationStatus:
      overrides.paymentReconciliationStatus ?? 'PENDING',
    paymentStatus: overrides.paymentStatus ?? 'INITIATED',
    paidAt: overrides.paidAt ?? null,
  }
}

function makeOrder(
  overrides: Partial<ItineraryOrderRow> = {},
): ItineraryOrderRow {
  return {
    id: overrides.id ?? 'itin-order-1',
    orderStatus: overrides.orderStatus ?? 'PENDING_PAYMENT',
  }
}

function createTxHarness(
  initial: {
    payments: PaymentRow[]
    itineraryOrders: ItineraryOrderRow[]
  },
  options?: { failOnLedgerInsert?: boolean },
) {
  const state = {
    payments: initial.payments.map((p) => ({ ...p })),
    itineraryOrders: initial.itineraryOrders.map((o) => ({ ...o })),
    ledgerRows: [] as Record<string, unknown>[],
    enqueuedJobs: [] as { queue: string; data: object; options?: object }[],
    lockOrder: [] as string[],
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
      }
      if ('queryChunks' in node) {
        walk((node as { queryChunks: unknown }).queryChunks)
      }
    }
    walk(cond)
    return out
  }

  const tx = {
    select: () => ({
      from: (table: unknown) => {
        let strings: string[] = []
        const chain = {
          where: (cond: unknown) => {
            strings = extractStrings(cond)
            return chain
          },
          for: (mode: string) => {
            if (mode === 'update') {
              if (table === payments) state.lockOrder.push('payments')
              if (table === itineraryOrders)
                state.lockOrder.push('itinerary_orders')
            }
            return chain
          },
          limit: async () => {
            if (table === payments) {
              return state.payments.filter((p) => strings.includes(p.id))
            }
            if (table === itineraryOrders) {
              return state.itineraryOrders.filter((o) => strings.includes(o.id))
            }
            return []
          },
        }
        return chain
      },
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, unknown>) => ({
        where: async (cond: unknown) => {
          const strings = extractStrings(cond)
          if (table === payments) {
            for (const p of state.payments) {
              if (strings.includes(p.id)) Object.assign(p, patch)
            }
          } else if (table === itineraryOrders) {
            for (const o of state.itineraryOrders) {
              if (strings.includes(o.id)) Object.assign(o, patch)
            }
          }
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: (vals: unknown) => {
        if (table === ledgerEntries && options?.failOnLedgerInsert) {
          return {
            onConflictDoNothing: async () => {
              throw new Error('Simulated ledger failure')
            },
          }
        }
        const rows = Array.isArray(vals) ? vals : [vals]
        if (table === ledgerEntries) {
          state.ledgerRows.push(...(rows as Record<string, unknown>[]))
        }
        const p = Promise.resolve() as Promise<void> & {
          onConflictDoNothing: () => Promise<void>
        }
        p.onConflictDoNothing = async () => undefined
        return p
      },
    }),
  }

  const enqueueJob = vi.fn(
    async (
      _tx: unknown,
      queue: string,
      data: object,
      jobOptions?: object,
    ) => {
      state.enqueuedJobs.push({ queue, data, options: jobOptions })
      return `job-${state.enqueuedJobs.length}`
    },
  )

  return { tx: tx as unknown as DrizzleTx, state, enqueueJob }
}

describe('finalizeItineraryOrderPaymentTx', () => {
  it('1. settles valid PENDING_PAYMENT order to PAID, posts ledger, enqueues PDF job, and locks payments -> itinerary_orders', async () => {
    const payment = makePayment()
    const order = makeOrder()
    const { tx, state, enqueueJob } = createTxHarness({
      payments: [payment],
      itineraryOrders: [order],
    })

    const res = await finalizeItineraryOrderPaymentTx(
      tx,
      {
        paymentId: payment.id,
        expectedItineraryOrderId: order.id,
        expectedProvider: 'doku',
        verifiedAmountIdr: 210_000,
        currency: 'IDR',
        providerReference: payment.gatewayReference!,
        dokuRequestId: 'req-valid-1',
        paymentChannel: 'QRIS',
        splitSettlementStatus: 'APPLIED',
        now: FIXED_NOW,
      },
      { enqueueJob },
    )

    expect(res).toEqual({
      outcome: 'PAID',
      paymentId: payment.id,
      itineraryOrderId: order.id,
    })
    expect(state.lockOrder).toEqual(['payments', 'itinerary_orders'])
    expect(state.payments[0]).toMatchObject({
      paymentReconciliationStatus: 'MATCHED',
      paymentStatus: 'SUCCESS',
      actualReceivedIdr: 210_000,
      dokuRequestId: 'req-valid-1',
      paidAt: FIXED_NOW,
      paymentChannel: 'QRIS',
      splitSettlementStatus: 'APPLIED',
      gatewayReference: payment.gatewayReference,
    })
    expect(state.itineraryOrders[0]?.orderStatus).toBe('PAID')
    expect(state.ledgerRows).toHaveLength(2)
    expect(state.ledgerRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          itineraryOrderId: order.id,
          accountCode: 'CASH_DOKU_CLEARING',
          direction: 'DEBIT',
          amountIdr: 210_000,
        }),
        expect.objectContaining({
          itineraryOrderId: order.id,
          accountCode: 'ITINERARY_DIGITAL_REV',
          direction: 'CREDIT',
          amountIdr: 210_000,
        }),
      ]),
    )
    expect(enqueueJob).toHaveBeenCalledTimes(1)
    expect(state.enqueuedJobs[0]).toEqual({
      queue: 'itinerary.generate-pdf',
      data: { orderId: order.id },
      options: {
        singletonKey: `itinerary-pdf:${order.id}`,
        retryLimit: 5,
        retryBackoff: true,
      },
    })
  })

  it('2 & 14. returns ALREADY_FINALIZED on already-settled payment with zero duplicate ledger or PDF jobs', async () => {
    const payment = makePayment({
      paymentReconciliationStatus: 'MATCHED',
      paymentStatus: 'SUCCESS',
      actualReceivedIdr: 210_000,
      dokuRequestId: 'req-first',
      paidAt: EXISTING_PAID_AT,
    })
    const order = makeOrder({ orderStatus: 'PAID' })
    const { tx, state, enqueueJob } = createTxHarness({
      payments: [payment],
      itineraryOrders: [order],
    })

    const res = await finalizeItineraryOrderPaymentTx(
      tx,
      {
        paymentId: payment.id,
        expectedItineraryOrderId: order.id,
        expectedProvider: 'doku',
        verifiedAmountIdr: 210_000,
        currency: 'IDR',
        providerReference: payment.gatewayReference!,
        dokuRequestId: 'req-replay',
        now: FIXED_NOW,
      },
      { enqueueJob },
    )

    expect(res).toEqual({
      outcome: 'ALREADY_FINALIZED',
      paymentId: payment.id,
      itineraryOrderId: order.id,
      reconciliationStatus: 'MATCHED',
    })
    expect(state.lockOrder).toEqual(['payments'])
    expect(state.ledgerRows).toHaveLength(0)
    expect(enqueueJob).not.toHaveBeenCalled()
    expect(state.itineraryOrders[0]?.orderStatus).toBe('PAID')
  })

  it('3. returns NOT_FOUND when payment is missing', async () => {
    const { tx, state, enqueueJob } = createTxHarness({
      payments: [],
      itineraryOrders: [makeOrder()],
    })

    const res = await finalizeItineraryOrderPaymentTx(
      tx,
      {
        paymentId: 'missing-pay',
        expectedProvider: 'doku',
        verifiedAmountIdr: 210_000,
        currency: 'IDR',
        providerReference: 'DOKU-missing',
        now: FIXED_NOW,
      },
      { enqueueJob },
    )

    expect(res).toEqual({
      outcome: 'NOT_FOUND',
      reason: 'PAYMENT_NOT_FOUND',
      paymentId: 'missing-pay',
      itineraryOrderId: null,
    })
    expect(state.ledgerRows).toHaveLength(0)
    expect(enqueueJob).not.toHaveBeenCalled()
  })

  it('4. returns NOT_FOUND when itinerary order is missing', async () => {
    const payment = makePayment()
    const { tx, state, enqueueJob } = createTxHarness({
      payments: [payment],
      itineraryOrders: [],
    })

    const res = await finalizeItineraryOrderPaymentTx(
      tx,
      {
        paymentId: payment.id,
        expectedItineraryOrderId: 'itin-order-1',
        expectedProvider: 'doku',
        verifiedAmountIdr: 210_000,
        currency: 'IDR',
        providerReference: payment.gatewayReference!,
        now: FIXED_NOW,
      },
      { enqueueJob },
    )

    expect(res).toEqual({
      outcome: 'NOT_FOUND',
      reason: 'ITINERARY_ORDER_NOT_FOUND',
      paymentId: payment.id,
      itineraryOrderId: 'itin-order-1',
    })
    expect(state.ledgerRows).toHaveLength(0)
    expect(enqueueJob).not.toHaveBeenCalled()
  })

  it('5. returns REJECTED when payment is associated with a different itinerary order', async () => {
    const payment = makePayment({ itineraryOrderId: 'itin-order-other' })
    const { tx, state, enqueueJob } = createTxHarness({
      payments: [payment],
      itineraryOrders: [makeOrder({ id: 'itin-order-other' })],
    })

    const res = await finalizeItineraryOrderPaymentTx(
      tx,
      {
        paymentId: payment.id,
        expectedItineraryOrderId: 'itin-order-1',
        expectedProvider: 'doku',
        verifiedAmountIdr: 210_000,
        currency: 'IDR',
        providerReference: payment.gatewayReference!,
        now: FIXED_NOW,
      },
      { enqueueJob },
    )

    expect(res).toEqual({
      outcome: 'REJECTED',
      reason: 'ITINERARY_ORDER_ASSOCIATION_MISMATCH',
      paymentId: payment.id,
      itineraryOrderId: 'itin-order-other',
    })
    expect(state.ledgerRows).toHaveLength(0)
    expect(enqueueJob).not.toHaveBeenCalled()
  })

  it('6. rejects ineligible payments (booking payment, provider mismatch, incompatible status, amount mismatch, reference mismatch)', async () => {
    const { enqueueJob } = createTxHarness({ payments: [], itineraryOrders: [] })

    // Booking payment (not itinerary order)
    const bookingPay = makePayment({
      bookingId: 'booking-1',
      itineraryOrderId: null,
    })
    const h1 = createTxHarness({ payments: [bookingPay], itineraryOrders: [] })
    expect(
      await finalizeItineraryOrderPaymentTx(
        h1.tx,
        {
          paymentId: bookingPay.id,
          expectedProvider: 'doku',
          verifiedAmountIdr: 210_000,
          currency: 'IDR',
          providerReference: bookingPay.gatewayReference!,
        },
        { enqueueJob },
      ),
    ).toEqual({
      outcome: 'REJECTED',
      reason: 'PAYMENT_NOT_FOR_ITINERARY_ORDER',
      paymentId: bookingPay.id,
      itineraryOrderId: null,
    })

    // Provider mismatch
    const wisePay = makePayment({ provider: 'wise' })
    const h2 = createTxHarness({ payments: [wisePay], itineraryOrders: [] })
    expect(
      await finalizeItineraryOrderPaymentTx(
        h2.tx,
        {
          paymentId: wisePay.id,
          expectedProvider: 'doku',
          verifiedAmountIdr: 210_000,
          currency: 'IDR',
          providerReference: wisePay.gatewayReference!,
        },
        { enqueueJob },
      ),
    ).toEqual({
      outcome: 'REJECTED',
      reason: 'PROVIDER_MISMATCH',
      paymentId: wisePay.id,
      itineraryOrderId: 'itin-order-1',
    })

    // Incompatible payment reconciliation status (MANUAL_REVIEW / REJECTED)
    for (const status of ['MANUAL_REVIEW', 'REJECTED'] as const) {
      const p = makePayment({ paymentReconciliationStatus: status })
      const h = createTxHarness({ payments: [p], itineraryOrders: [] })
      expect(
        await finalizeItineraryOrderPaymentTx(
          h.tx,
          {
            paymentId: p.id,
            expectedProvider: 'doku',
            verifiedAmountIdr: 210_000,
            currency: 'IDR',
            providerReference: p.gatewayReference!,
          },
          { enqueueJob },
        ),
      ).toEqual({
        outcome: 'INCOMPATIBLE_PAYMENT_STATE',
        paymentId: p.id,
        itineraryOrderId: 'itin-order-1',
        reconciliationStatus: status,
      })
    }

    // Amount mismatch
    const pAmt = makePayment()
    const h4 = createTxHarness({ payments: [pAmt], itineraryOrders: [] })
    expect(
      await finalizeItineraryOrderPaymentTx(
        h4.tx,
        {
          paymentId: pAmt.id,
          expectedProvider: 'doku',
          verifiedAmountIdr: 100_000,
          currency: 'IDR',
          providerReference: pAmt.gatewayReference!,
        },
        { enqueueJob },
      ),
    ).toEqual({
      outcome: 'REJECTED',
      reason: 'AMOUNT_OR_CURRENCY_MISMATCH',
      paymentId: pAmt.id,
      itineraryOrderId: 'itin-order-1',
    })

    // Provider reference mismatch
    const pRef = makePayment()
    const h5 = createTxHarness({ payments: [pRef], itineraryOrders: [] })
    expect(
      await finalizeItineraryOrderPaymentTx(
        h5.tx,
        {
          paymentId: pRef.id,
          expectedProvider: 'doku',
          verifiedAmountIdr: 210_000,
          currency: 'IDR',
          providerReference: 'DOKU-WRONG-REF',
        },
        { enqueueJob },
      ),
    ).toEqual({
      outcome: 'REJECTED',
      reason: 'PROVIDER_REFERENCE_MISMATCH',
      paymentId: pRef.id,
      itineraryOrderId: 'itin-order-1',
    })
  })

  it.each(['PAID', 'PDF_READY', 'PDF_FAILED', 'REFUNDED'] as const)(
    '7-13. order in %s state transitions payment to MANUAL_REVIEW, preserves evidence, and creates zero ledger/PDF side effects',
    async (ineligibleStatus) => {
      const payment = makePayment({
        paymentChannel: 'EXISTING_CHANNEL',
        splitSettlementStatus: 'PENDING_CONFIG',
        paidAt: EXISTING_PAID_AT,
      })
      const order = makeOrder({ orderStatus: ineligibleStatus })
      const { tx, state, enqueueJob } = createTxHarness({
        payments: [payment],
        itineraryOrders: [order],
      })

      const res = await finalizeItineraryOrderPaymentTx(
        tx,
        {
          paymentId: payment.id,
          expectedItineraryOrderId: order.id,
          expectedProvider: 'doku',
          verifiedAmountIdr: 210_000,
          currency: 'IDR',
          providerReference: payment.gatewayReference!,
          dokuRequestId: `req-mr-${ineligibleStatus}`,
          now: FIXED_NOW,
        },
        { enqueueJob },
      )

      expect(res).toEqual({
        outcome: 'MANUAL_REVIEW',
        paymentId: payment.id,
        itineraryOrderId: order.id,
        reason: `MANUAL_REVIEW_ITINERARY_${ineligibleStatus}`,
        orderStatus: ineligibleStatus,
      })
      expect(state.itineraryOrders[0]?.orderStatus).toBe(ineligibleStatus)
      expect(state.payments[0]).toMatchObject({
        paymentReconciliationStatus: 'MANUAL_REVIEW',
        paymentStatus: `MANUAL_REVIEW_ITINERARY_${ineligibleStatus}`,
        actualReceivedIdr: 210_000,
        dokuRequestId: `req-mr-${ineligibleStatus}`,
        paidAt: EXISTING_PAID_AT,
        paymentChannel: 'EXISTING_CHANNEL',
        splitSettlementStatus: 'PENDING_CONFIG',
        gatewayReference: payment.gatewayReference,
      })
      expect(state.ledgerRows).toHaveLength(0)
      expect(enqueueJob).not.toHaveBeenCalled()
    },
  )

  it('15. propagates ledger or job-enqueue failure so caller transaction rolls back', async () => {
    const payment = makePayment()
    const order = makeOrder()

    // Ledger failure
    const ledgerFail = createTxHarness(
      { payments: [payment], itineraryOrders: [order] },
      { failOnLedgerInsert: true },
    )
    await expect(
      finalizeItineraryOrderPaymentTx(
        ledgerFail.tx,
        {
          paymentId: payment.id,
          expectedProvider: 'doku',
          verifiedAmountIdr: 210_000,
          currency: 'IDR',
          providerReference: payment.gatewayReference!,
          dokuRequestId: 'req-fail-ledger',
          now: FIXED_NOW,
        },
        { enqueueJob: ledgerFail.enqueueJob },
      ),
    ).rejects.toThrow('Simulated ledger failure')
    expect(ledgerFail.enqueueJob).not.toHaveBeenCalled()

    // Job enqueue failure
    const jobFail = createTxHarness({
      payments: [payment],
      itineraryOrders: [order],
    })
    const failingEnqueue = vi.fn(async () => {
      throw new Error('Simulated pg-boss enqueue failure')
    })
    await expect(
      finalizeItineraryOrderPaymentTx(
        jobFail.tx,
        {
          paymentId: payment.id,
          expectedProvider: 'doku',
          verifiedAmountIdr: 210_000,
          currency: 'IDR',
          providerReference: payment.gatewayReference!,
          dokuRequestId: 'req-fail-job',
          now: FIXED_NOW,
        },
        { enqueueJob: failingEnqueue },
      ),
    ).rejects.toThrow('Simulated pg-boss enqueue failure')
  })
})
