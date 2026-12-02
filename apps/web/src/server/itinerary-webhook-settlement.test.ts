import { randomUUID } from 'node:crypto'
import { itineraryOrders, payments } from '@encounter/db'
import {
  signDokuRequest,
  verifyDokuWebhook,
  type DokuConfig,
} from '@encounter/integrations/doku'
import { describe, expect, it, vi } from 'vitest'

import { handleDokuWebhookPost } from './doku-webhook.server'

const TEST_CLIENT_ID = process.env.DOKU_CLIENT_ID?.trim() || 'BRN-ITIN-WH-001'
const TEST_SECRET = 'SK-ITIN-WH-SECRET'
const FIXED_NOW = new Date('2026-12-02T10:00:00Z')

const testConfig: DokuConfig = {
  clientId: TEST_CLIENT_ID,
  secretKey: TEST_SECRET,
  baseUrl: 'https://api-sandbox.doku.com',
}

interface FakeState {
  orders: Array<typeof itineraryOrders.$inferSelect>
  payments: Array<typeof payments.$inferSelect>
  ledgerRows: Array<Record<string, unknown>>
  enqueuedJobs: Array<{ name: string; payload: unknown }>
}

function createWebhookFakeDb(
  initial: Partial<FakeState>,
  options?: { failOnLedgerInsert?: boolean },
) {
  const state: FakeState = {
    orders: (initial.orders ?? []).map((o) => ({ ...o })),
    payments: (initial.payments ?? []).map((p) => ({ ...p })),
    ledgerRows: [...(initial.ledgerRows ?? [])],
    enqueuedJobs: [...(initial.enqueuedJobs ?? [])],
  }

  function clone(): FakeState {
    return {
      orders: state.orders.map((o) => ({ ...o })),
      payments: state.payments.map((p) => ({ ...p })),
      ledgerRows: [...state.ledgerRows],
      enqueuedJobs: [...state.enqueuedJobs],
    }
  }

  function makeTx() {
    return {
      execute: async () => undefined,
      select: (fields?: Record<string, unknown>) => ({
        from: (table: unknown) => {
          const chain = {
            where: () => chain,
            for: () => chain,
            limit: async () => {
              if (table === payments) {
                if (fields && 'id' in fields && Object.keys(fields).length === 1) {
                  return state.payments.filter((p) => p.dokuRequestId !== null)
                }
                return state.payments
              }
              if (table === itineraryOrders) {
                return state.orders
              }
              return []
            },
          }
          return chain
        },
      }),
      update: (table: unknown) => ({
        set: (patch: Record<string, unknown>) => ({
          where: async () => {
            if (table === payments) {
              for (const p of state.payments) Object.assign(p, patch)
            } else if (table === itineraryOrders) {
              for (const o of state.orders) Object.assign(o, patch)
            }
          },
        }),
      }),
      insert: () => ({
        values: (vals: unknown) => {
          if (options?.failOnLedgerInsert) {
            return {
              onConflictDoNothing: async () => {
                throw new Error('Simulated ledger failure')
              },
            }
          }
          const rows = Array.isArray(vals) ? vals : [vals]
          state.ledgerRows.push(...(rows as Array<Record<string, unknown>>))
          const p = Promise.resolve() as Promise<void> & {
            onConflictDoNothing: () => Promise<void>
          }
          p.onConflictDoNothing = async () => undefined
          return p
        },
      }),
    }
  }

  const dbClient = {
    transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      const snap = clone()
      try {
        return await fn(makeTx())
      } catch (err) {
        state.orders = snap.orders
        state.payments = snap.payments
        state.ledgerRows = snap.ledgerRows
        state.enqueuedJobs = snap.enqueuedJobs
        throw err
      }
    },
  }

  return { dbClient: dbClient as never, state }
}

function makeOrder(
  overrides: Partial<typeof itineraryOrders.$inferSelect> = {},
): typeof itineraryOrders.$inferSelect {
  return {
    id: overrides.id ?? 'itin-order-1',
    userId: overrides.userId ?? 'traveler-1',
    itineraryProductId: overrides.itineraryProductId ?? 'itin-prod-1',
    orderStatus: overrides.orderStatus ?? 'PENDING_PAYMENT',
    creditStatus: overrides.creditStatus ?? 'UNREDEEMED',
    creditedToBookingId: overrides.creditedToBookingId ?? null,
    pdfR2Key: overrides.pdfR2Key ?? null,
    pdfVersion: overrides.pdfVersion ?? 1,
    createdAt: overrides.createdAt ?? FIXED_NOW,
  }
}

function makeItinPayment(
  overrides: Partial<typeof payments.$inferSelect> = {},
): typeof payments.$inferSelect {
  const id = overrides.id ?? 'pay-itin-1'
  return {
    id,
    bookingId: null,
    itineraryOrderId: overrides.itineraryOrderId ?? 'itin-order-1',
    provider: overrides.provider ?? 'doku',
    paymentChannel: overrides.paymentChannel ?? 'CARD,QRIS,VA,EWALLET',
    gatewayReference: overrides.gatewayReference ?? `DOKU-${id}`,
    idempotencyKey: overrides.idempotencyKey ?? `doku-itin:${id}`,
    dokuRequestId: overrides.dokuRequestId ?? null,
    splitSettlementStatus: overrides.splitSettlementStatus ?? 'NOT_APPLICABLE',
    wiseRefCode: null,
    wiseQuoteExpiresAt: null,
    expectedIdr: overrides.expectedIdr ?? 210_000,
    actualReceivedIdr: overrides.actualReceivedIdr ?? null,
    paymentReconciliationStatus:
      overrides.paymentReconciliationStatus ?? 'PENDING',
    paymentStatus: overrides.paymentStatus ?? 'INITIATED',
    paidAt: overrides.paidAt ?? null,
    checkoutUrl: overrides.checkoutUrl ?? null,
    checkoutExpiresAt: overrides.checkoutExpiresAt ?? null,
    createdAt: overrides.createdAt ?? FIXED_NOW,
  }
}

function buildReq(params: {
  orderId: string
  amount?: number
  currency?: string
  status?: 'SUCCESS' | 'FAILED' | 'PENDING'
  requestId?: string
}): Request {
  const requestId = params.requestId ?? `req-${randomUUID()}`
  const ts = FIXED_NOW.toISOString().replace(/\.\d{3}Z$/, 'Z')
  const rawBody = JSON.stringify({
    order: {
      invoice_number: params.orderId,
      amount: params.amount ?? 210_000,
      currency: params.currency ?? 'IDR',
    },
    transaction: { status: params.status ?? 'SUCCESS' },
    channel: { id: 'QRIS' },
  })
  const signature = signDokuRequest({
    clientId: TEST_CLIENT_ID,
    requestId,
    requestTimestamp: ts,
    requestTarget: '/api/webhooks/doku',
    rawBody,
    secretKey: TEST_SECRET,
  })
  return new Request('https://example.test/api/webhooks/doku', {
    method: 'POST',
    headers: {
      'client-id': TEST_CLIENT_ID,
      'request-id': requestId,
      'request-timestamp': ts,
      signature,
    },
    body: rawBody,
  })
}

describe('DOKU itinerary-order webhook settlement state transitions (TASK 25.4.4.1)', () => {
  it('1-3. settles valid PENDING_PAYMENT order to PAID with 1 ledger posting & 1 PDF job, and stays idempotent on same/different Request-Id', async () => {
    const payment = makeItinPayment()
    const fake = createWebhookFakeDb({
      orders: [makeOrder({ orderStatus: 'PENDING_PAYMENT' })],
      payments: [payment],
    })
    const enqueueSpy = vi.fn(async (_tx, name, payload) => {
      fake.state.enqueuedJobs.push({ name, payload })
    })
    const verifyWebhook = (input: Parameters<typeof verifyDokuWebhook>[0]) =>
      verifyDokuWebhook(input, {
        config: testConfig,
        requestTarget: '/api/webhooks/doku',
        now: FIXED_NOW,
      })

    const res1 = await handleDokuWebhookPost(
      buildReq({ orderId: payment.gatewayReference!, requestId: 'req-same-1' }),
      { dbClient: fake.dbClient, enqueueJob: enqueueSpy as never, verifyWebhook, now: FIXED_NOW },
    )
    expect(res1.status).toBe(200)
    expect(await res1.json()).toEqual({ ok: true, itineraryPaid: true })
    expect(fake.state.orders[0]?.orderStatus).toBe('PAID')
    expect(fake.state.payments[0]?.paymentReconciliationStatus).toBe('MATCHED')
    expect(fake.state.payments[0]?.paymentStatus).toBe('SUCCESS')
    expect(fake.state.ledgerRows).toHaveLength(2)
    expect(enqueueSpy).toHaveBeenCalledTimes(1)

    // Repeat same Request-Id
    const resSame = await handleDokuWebhookPost(
      buildReq({ orderId: payment.gatewayReference!, requestId: 'req-same-1' }),
      { dbClient: fake.dbClient, enqueueJob: enqueueSpy as never, verifyWebhook, now: FIXED_NOW },
    )
    expect(resSame.status).toBe(200)
    expect(await resSame.json()).toEqual({ ok: true, idempotent: true })

    // Repeat different Request-Id
    const resDiff = await handleDokuWebhookPost(
      buildReq({ orderId: payment.gatewayReference!, requestId: 'req-diff-2' }),
      { dbClient: fake.dbClient, enqueueJob: enqueueSpy as never, verifyWebhook, now: FIXED_NOW },
    )
    expect(resDiff.status).toBe(200)
    expect(await resDiff.json()).toEqual({ ok: true, idempotent: true })
    expect(fake.state.ledgerRows).toHaveLength(2)
    expect(enqueueSpy).toHaveBeenCalledTimes(1)
  })

  it.each(['PDF_READY', 'REFUNDED', 'PAID', 'PDF_FAILED'] as const)(
    '5-14. records durable MANUAL_REVIEW without regressing %s order or creating ledger/PDF side effects',
    async (ineligibleStatus) => {
      const payment = makeItinPayment()
      const fake = createWebhookFakeDb({
        orders: [makeOrder({ orderStatus: ineligibleStatus })],
        payments: [payment],
      })
      const enqueueSpy = vi.fn(async (_tx, name, payload) => {
        fake.state.enqueuedJobs.push({ name, payload })
      })
      const reqId = `req-mr-${ineligibleStatus}`

      const res = await handleDokuWebhookPost(
        buildReq({ orderId: payment.gatewayReference!, requestId: reqId }),
        {
          dbClient: fake.dbClient,
          enqueueJob: enqueueSpy as never,
          verifyWebhook: (input) =>
            verifyDokuWebhook(input, {
              config: testConfig,
              requestTarget: '/api/webhooks/doku',
              now: FIXED_NOW,
            }),
          now: FIXED_NOW,
        },
      )

      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        ok: true,
        manualReview: true,
        reason: `MANUAL_REVIEW_ITINERARY_${ineligibleStatus}`,
        orderStatus: ineligibleStatus,
      })
      expect(fake.state.orders[0]?.orderStatus).toBe(ineligibleStatus)
      expect(fake.state.payments[0]?.paymentReconciliationStatus).toBe(
        'MANUAL_REVIEW',
      )
      expect(fake.state.payments[0]?.paymentStatus).toBe(
        `MANUAL_REVIEW_ITINERARY_${ineligibleStatus}`,
      )
      expect(fake.state.payments[0]?.dokuRequestId).toBe(reqId)
      expect(fake.state.payments[0]?.actualReceivedIdr).toBe(210_000)
      expect(fake.state.payments[0]?.paidAt).toEqual(FIXED_NOW)
      expect(fake.state.payments[0]?.gatewayReference).toBe(
        payment.gatewayReference,
      )
      expect(fake.state.ledgerRows).toHaveLength(0)
      expect(enqueueSpy).not.toHaveBeenCalled()
    },
  )

  it('15-18. rejects amount mismatch, currency mismatch, missing order, and rolls back on DB failure', async () => {
    const verifyWebhook = (input: Parameters<typeof verifyDokuWebhook>[0]) =>
      verifyDokuWebhook(input, {
        config: testConfig,
        requestTarget: '/api/webhooks/doku',
        now: FIXED_NOW,
      })

    // Amount mismatch -> 409
    const amtFake = createWebhookFakeDb({
      orders: [makeOrder()],
      payments: [makeItinPayment()],
    })
    const amtRes = await handleDokuWebhookPost(
      buildReq({ orderId: 'DOKU-pay-itin-1', amount: 100_000 }),
      { dbClient: amtFake.dbClient, verifyWebhook, now: FIXED_NOW },
    )
    expect(amtRes.status).toBe(409)
    expect(amtFake.state.orders[0]?.orderStatus).toBe('PENDING_PAYMENT')
    expect(amtFake.state.ledgerRows).toHaveLength(0)

    // Currency mismatch -> 409
    const curRes = await handleDokuWebhookPost(
      buildReq({ orderId: 'DOKU-pay-itin-1', currency: 'USD' }),
      { dbClient: amtFake.dbClient, verifyWebhook, now: FIXED_NOW },
    )
    expect(curRes.status).toBe(409)
    expect(amtFake.state.orders[0]?.orderStatus).toBe('PENDING_PAYMENT')

    // Missing order -> 404
    const missingFake = createWebhookFakeDb({
      orders: [],
      payments: [makeItinPayment()],
    })
    const missingRes = await handleDokuWebhookPost(
      buildReq({ orderId: 'DOKU-pay-itin-1' }),
      { dbClient: missingFake.dbClient, verifyWebhook, now: FIXED_NOW },
    )
    expect(missingRes.status).toBe(404)

    // Rollback on DB failure during settlement
    const failFake = createWebhookFakeDb(
      { orders: [makeOrder()], payments: [makeItinPayment()] },
      { failOnLedgerInsert: true },
    )
    await expect(
      handleDokuWebhookPost(buildReq({ orderId: 'DOKU-pay-itin-1' }), {
        dbClient: failFake.dbClient,
        verifyWebhook,
        now: FIXED_NOW,
      }),
    ).rejects.toThrow('Simulated ledger failure')
    expect(failFake.state.orders[0]?.orderStatus).toBe('PENDING_PAYMENT')
    expect(failFake.state.payments[0]?.paymentReconciliationStatus).toBe(
      'PENDING',
    )
  })
})
