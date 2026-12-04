import { randomUUID } from 'node:crypto'
import { itineraryOrders, itineraryProducts, payments } from '@encounter/db'
import {
  DokuCheckoutApiError,
  DokuConfigurationError,
  signDokuRequest,
  verifyDokuWebhook,
  type DokuConfig,
} from '@encounter/integrations/doku'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  buildItineraryDokuIdempotencyKey,
  initiateItineraryDokuCheckoutCore,
} from './itinerary-checkout.server'
import { handleDokuWebhookPost } from './doku-webhook.server'

const TEST_CLIENT_ID = process.env.DOKU_CLIENT_ID?.trim() || 'BRN-ITIN-TEST-001'
const TEST_SECRET = 'SK-ITIN-TEST-SECRET-KEY'

const testConfig: DokuConfig = {
  clientId: TEST_CLIENT_ID,
  secretKey: TEST_SECRET,
  baseUrl: 'https://api-sandbox.doku.com',
}

interface InMemoryState {
  products: Array<typeof itineraryProducts.$inferSelect>
  orders: Array<typeof itineraryOrders.$inferSelect>
  payments: Array<typeof payments.$inferSelect>
  ledgerInserted: number
  enqueuedJobs: Array<{ name: string; payload: unknown }>
}

function createFakeDb(
  initial: Partial<InMemoryState>,
  options?: {
    failOnInsertTable?: 'itineraryOrders' | 'payments'
  },
) {
  const state: InMemoryState = {
    products: (initial.products ?? []).map((p) => ({ ...p })),
    orders: (initial.orders ?? []).map((o) => ({ ...o })),
    payments: (initial.payments ?? []).map((p) => ({ ...p })),
    ledgerInserted: 0,
    enqueuedJobs: [],
  }

  function cloneState(): InMemoryState {
    return {
      products: state.products.map((p) => ({ ...p })),
      orders: state.orders.map((o) => ({ ...o })),
      payments: state.payments.map((p) => ({ ...p })),
      ledgerInserted: state.ledgerInserted,
      enqueuedJobs: [...state.enqueuedJobs],
    }
  }

  function restoreState(snapshot: InMemoryState) {
    state.products = snapshot.products
    state.orders = snapshot.orders
    state.payments = snapshot.payments
    state.ledgerInserted = snapshot.ledgerInserted
    state.enqueuedJobs = snapshot.enqueuedJobs
  }

  function makeTx(workState: InMemoryState) {
    return {
      execute: async (query?: { queryChunks?: Array<{ value?: string[] } | unknown> }) => {
        const chunks = query?.queryChunks
        if (!Array.isArray(chunks)) return { rows: [] }
        const rawText = chunks
          .map((c) =>
            typeof c === 'object' && c !== null && 'value' in c && Array.isArray((c as { value?: unknown }).value)
              ? ((c as { value: string[] }).value.join(''))
              : '',
          )
          .join('')
        if (rawText.includes('persist_doku_checkout_response')) {
          const params = chunks.filter(
            (c) => !(typeof c === 'object' && c !== null && 'value' in c),
          )
          const paymentId = params[0] as string
          const checkoutUrl = params[1] as string
          const expiresAtRaw = params[2] as string | null
          const target = workState.payments.find((p) => p.id === paymentId)
          if (target) {
            if (target.paymentReconciliationStatus === 'PENDING') {
              target.paymentStatus =
                target.paymentStatus === 'CREATING_SESSION'
                  ? 'INITIATED'
                  : target.paymentStatus
              target.checkoutUrl = checkoutUrl
              if (expiresAtRaw) {
                target.checkoutExpiresAt = new Date(expiresAtRaw)
              }
            } else if (!target.checkoutUrl) {
              target.checkoutUrl = checkoutUrl
              if (expiresAtRaw && !target.checkoutExpiresAt) {
                target.checkoutExpiresAt = new Date(expiresAtRaw)
              }
            }
          }
        }
        return { rows: [] }
      },
      select: (fields?: Record<string, unknown>) => ({
        from: (table: unknown) => {
          const chain = {
            where: () => chain,
            for: () => chain,
            limit: async () => {
              if (table === itineraryProducts) {
                return workState.products.filter((p) => p.isActive)
              }
              if (table === itineraryOrders) {
                return workState.orders
              }
              if (table === payments) {
                if (fields && 'id' in fields && Object.keys(fields).length === 1) {
                  return workState.payments.filter((p) => p.dokuRequestId !== null)
                }
                return workState.payments
              }
              return []
            },
          }
          return chain
        },
      }),
      insert: (table: unknown) => ({
        values: (vals: Record<string, unknown>) => {
          if (table === itineraryOrders) {
            if (options?.failOnInsertTable === 'itineraryOrders') {
              return Promise.reject(
                new Error('Simulated itinerary_orders insert failure'),
              )
            }
            workState.orders.push({
              id: vals.id as string,
              userId: vals.userId as string,
              itineraryProductId: vals.itineraryProductId as string,
              orderStatus:
                (vals.orderStatus as typeof itineraryOrders.$inferSelect.orderStatus) ??
                'PENDING_PAYMENT',
              creditStatus:
                (vals.creditStatus as typeof itineraryOrders.$inferSelect.creditStatus) ??
                'UNREDEEMED',
              creditedToBookingId: null,
              pdfR2Key: null,
              pdfVersion: (vals.pdfVersion as number) ?? 1,
              createdAt: new Date(),
            })
            return Promise.resolve()
          }
          if (table === payments) {
            if (options?.failOnInsertTable === 'payments') {
              return Promise.reject(
                new Error('Simulated payments insert failure'),
              )
            }
            workState.payments.push({
              id: vals.id as string,
              bookingId: null,
              itineraryOrderId: (vals.itineraryOrderId as string) ?? null,
              provider: 'doku',
              paymentChannel: vals.paymentChannel as string,
              gatewayReference: (vals.gatewayReference as string) ?? null,
              idempotencyKey: vals.idempotencyKey as string,
              dokuRequestId: null,
              splitSettlementStatus: 'NOT_APPLICABLE',
              wiseRefCode: null,
              wiseQuoteExpiresAt: null,
              expectedIdr: vals.expectedIdr as number,
              actualReceivedIdr: null,
              paymentReconciliationStatus: 'PENDING',
              paymentStatus: vals.paymentStatus as string,
              paidAt: null,
              checkoutUrl: null,
              checkoutExpiresAt: null,
              createdAt: new Date(),
            })
            return Promise.resolve()
          }
          workState.ledgerInserted += 1
          const p = Promise.resolve() as Promise<void> & {
            onConflictDoNothing: () => Promise<void>
          }
          p.onConflictDoNothing = async () => undefined
          return p
        },
      }),
      update: (table: unknown) => ({
        set: (patch: Record<string, unknown>) => ({
          where: async () => {
            if (table === payments) {
              for (const p of workState.payments) {
                Object.assign(p, patch)
              }
            } else if (table === itineraryOrders) {
              for (const o of workState.orders) {
                Object.assign(o, patch)
              }
            }
          },
        }),
      }),
    }
  }

  const dbClient = {
    transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      const snapshot = cloneState()
      try {
        return await fn(makeTx(state))
      } catch (err) {
        restoreState(snapshot)
        throw err
      }
    },
  }

  return { dbClient: dbClient as never, state }
}

function makeProduct(id = randomUUID()): typeof itineraryProducts.$inferSelect {
  return {
    id,
    slug: 'sumatra-6d5n',
    titleId: 'Rencana Sumatra 6H5M',
    titleEn: 'Sumatra 6D5N Blueprint',
    summaryId: 'Ringkasan',
    summaryEn: 'Summary',
    priceIdr: 210_000,
    minBookingThresholdIdr: 2_500_000,
    pdfTemplateVersion: 1,
    isActive: true,
    createdAt: new Date(),
  }
}

describe('Itinerary DOKU pre-persist checkout unit tests (TASK 25.4.4)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('pre-persists order and CREATING_SESSION payment before DOKU call, then transitions to INITIATED with checkoutUrl and expiry', async () => {
    const product = makeProduct()
    const fake = createFakeDb({ products: [product] })
    const expiresAt = new Date('2026-12-03T12:00:00Z')
    let sawPersistedBeforeGateway = false
    let capturedInvoice: string | undefined
    let capturedIdempotency: string | undefined

    const res = await initiateItineraryDokuCheckoutCore(
      { itineraryProductId: product.id },
      { userId: 'traveler-1', name: 'Ayu', email: 'ayu@example.com' },
      {
        dbClient: fake.dbClient,
        skipRateLimit: true,
        gateway: {
          createHostedCheckout: async (input) => {
            capturedInvoice = input.orderId
            capturedIdempotency = input.idempotencyKey
            sawPersistedBeforeGateway =
              fake.state.orders.length === 1 &&
              fake.state.payments.length === 1 &&
              fake.state.payments[0]?.paymentStatus === 'CREATING_SESSION' &&
              fake.state.payments[0]?.paymentReconciliationStatus === 'PENDING'
            return {
              checkoutUrl: 'https://checkout.doku.com/session/itin-123',
              gatewayReference: input.orderId,
              checkoutToken: 'TOK-SECRET-ITIN',
              checkoutExpiresAt: expiresAt,
              splitModeApplied: 'NONE',
            }
          },
          queryTransactionStatus: vi.fn(),
        },
      },
    )

    expect(sawPersistedBeforeGateway).toBe(true)
    expect(res.checkoutUrl).toBe('https://checkout.doku.com/session/itin-123')
    expect(fake.state.orders).toHaveLength(1)
    expect(fake.state.orders[0]?.userId).toBe('traveler-1')
    expect(fake.state.orders[0]?.orderStatus).toBe('PENDING_PAYMENT')

    const pay = fake.state.payments[0]!
    expect(pay.id).toBe(res.paymentId)
    expect(pay.itineraryOrderId).toBe(res.orderId)
    expect(pay.bookingId).toBeNull()
    expect(pay.gatewayReference).toBe(`DOKU-${pay.id}`)
    expect(capturedInvoice).toBe(pay.gatewayReference)
    expect(capturedInvoice!.length).toBeLessThanOrEqual(64)
    expect(capturedIdempotency).toBe(buildItineraryDokuIdempotencyKey(pay.id))
    expect(pay.paymentReconciliationStatus).toBe('PENDING')
    expect(pay.paymentStatus).toBe('INITIATED')
    expect(pay.checkoutUrl).toBe('https://checkout.doku.com/session/itin-123')
    expect(pay.checkoutExpiresAt).toEqual(expiresAt)
  })

  it('rolls back itinerary order when payment insert fails and creates no payment when order insert fails', async () => {
    const product = makeProduct()

    const failPay = createFakeDb(
      { products: [product] },
      { failOnInsertTable: 'payments' },
    )
    const gatewaySpy = vi.fn()

    await expect(
      initiateItineraryDokuCheckoutCore(
        { itineraryProductId: product.id },
        { userId: 'traveler-1' },
        {
          dbClient: failPay.dbClient,
          skipRateLimit: true,
          gateway: {
            createHostedCheckout: gatewaySpy,
            queryTransactionStatus: vi.fn(),
          },
        },
      ),
    ).rejects.toThrow('Simulated payments insert failure')

    expect(failPay.state.orders).toHaveLength(0)
    expect(failPay.state.payments).toHaveLength(0)
    expect(gatewaySpy).not.toHaveBeenCalled()

    const failOrder = createFakeDb(
      { products: [product] },
      { failOnInsertTable: 'itineraryOrders' },
    )

    await expect(
      initiateItineraryDokuCheckoutCore(
        { itineraryProductId: product.id },
        { userId: 'traveler-1' },
        {
          dbClient: failOrder.dbClient,
          skipRateLimit: true,
          gateway: {
            createHostedCheckout: gatewaySpy,
            queryTransactionStatus: vi.fn(),
          },
        },
      ),
    ).rejects.toThrow('Simulated itinerary_orders insert failure')

    expect(failOrder.state.orders).toHaveLength(0)
    expect(failOrder.state.payments).toHaveLength(0)
    expect(gatewaySpy).not.toHaveBeenCalled()
  })

  it('compensates definitive DOKU failure by marking payment REJECTED+FAILED while keeping order PENDING_PAYMENT', async () => {
    const product = makeProduct()
    const fake = createFakeDb({ products: [product] })

    await expect(
      initiateItineraryDokuCheckoutCore(
        { itineraryProductId: product.id },
        { userId: 'traveler-1' },
        {
          dbClient: fake.dbClient,
          skipRateLimit: true,
          gateway: {
            createHostedCheckout: async () => {
              throw new DokuConfigurationError('Missing DOKU credentials')
            },
            queryTransactionStatus: vi.fn(),
          },
        },
      ),
    ).rejects.toThrow('Missing DOKU credentials')

    expect(fake.state.orders).toHaveLength(1)
    expect(fake.state.orders[0]?.orderStatus).toBe('PENDING_PAYMENT')
    expect(fake.state.payments).toHaveLength(1)
    expect(fake.state.payments[0]?.paymentReconciliationStatus).toBe('REJECTED')
    expect(fake.state.payments[0]?.paymentStatus).toBe('FAILED')
    expect(fake.state.payments[0]?.gatewayReference).toMatch(/^DOKU-/)
  })

  it('preserves PENDING CREATING_SESSION payment and order on ambiguous timeout or HTTP 5xx', async () => {
    const product = makeProduct()

    for (const err of [
      new Error('ETIMEDOUT'),
      new DokuCheckoutApiError({ status: 503, responseBody: 'Unavailable' }),
    ]) {
      const fake = createFakeDb({ products: [product] })

      await expect(
        initiateItineraryDokuCheckoutCore(
          { itineraryProductId: product.id },
          { userId: 'traveler-1' },
          {
            dbClient: fake.dbClient,
            skipRateLimit: true,
            gateway: {
              createHostedCheckout: async () => {
                throw err
              },
              queryTransactionStatus: vi.fn(),
            },
          },
        ),
      ).rejects.toThrow()

      expect(fake.state.orders).toHaveLength(1)
      expect(fake.state.orders[0]?.orderStatus).toBe('PENDING_PAYMENT')
      expect(fake.state.payments).toHaveLength(1)
      expect(fake.state.payments[0]?.paymentReconciliationStatus).toBe('PENDING')
      expect(fake.state.payments[0]?.paymentStatus).toBe('CREATING_SESSION')
    }
  })

  it('recovers checkout URL on duplicate invoice response without marking payment FAILED', async () => {
    const product = makeProduct()
    const fake = createFakeDb({ products: [product] })

    const res = await initiateItineraryDokuCheckoutCore(
      { itineraryProductId: product.id },
      { userId: 'traveler-1' },
      {
        dbClient: fake.dbClient,
        skipRateLimit: true,
        gateway: {
          createHostedCheckout: async () => {
            throw new DokuCheckoutApiError({
              status: 409,
              responseBody: '{"error":{"message":"Duplicate invoice_number"}}',
              isDuplicateInvoice: true,
              recoveredCheckoutUrl: 'https://checkout.doku.com/recovered/itin',
            })
          },
          queryTransactionStatus: vi.fn(),
        },
      },
    )

    expect(res.checkoutUrl).toBe('https://checkout.doku.com/recovered/itin')
    expect(fake.state.payments[0]?.paymentReconciliationStatus).toBe('PENDING')
    expect(fake.state.payments[0]?.paymentStatus).toBe('INITIATED')
  })

  it('correlates DOKU webhook to pre-persisted itinerary payment without invoking booking finalizer and stays idempotent', async () => {
    const product = makeProduct()
    const fake = createFakeDb({ products: [product] })

    const res = await initiateItineraryDokuCheckoutCore(
      { itineraryProductId: product.id },
      { userId: 'traveler-1' },
      {
        dbClient: fake.dbClient,
        skipRateLimit: true,
        gateway: {
          createHostedCheckout: async () => {
            throw new Error('Local network timeout')
          },
          queryTransactionStatus: vi.fn(),
        },
      },
    ).catch(() => null)

    expect(res).toBeNull()
    const pay = fake.state.payments[0]!
    expect(pay.paymentStatus).toBe('CREATING_SESSION')

    const now = new Date('2026-12-02T10:00:00Z')
    const rawBody = JSON.stringify({
      order: { invoice_number: pay.gatewayReference, amount: 210_000, currency: 'IDR' },
      transaction: { status: 'SUCCESS' },
      channel: { id: 'QRIS' },
    })
    const reqId = `req-itin-${randomUUID()}`
    const ts = '2026-12-02T10:00:00Z'
    const sig = signDokuRequest({
      clientId: TEST_CLIENT_ID,
      requestId: reqId,
      requestTimestamp: ts,
      requestTarget: '/api/webhooks/doku',
      rawBody,
      secretKey: TEST_SECRET,
    })

    const webhookReq = new Request('https://example.test/api/webhooks/doku', {
      method: 'POST',
      headers: {
        'client-id': TEST_CLIENT_ID,
        'request-id': reqId,
        'request-timestamp': ts,
        signature: sig,
      },
      body: rawBody,
    })

    const enqueueSpy = vi.fn(async (_tx, name, payload) => {
      fake.state.enqueuedJobs.push({ name, payload })
    })

    const resp = await handleDokuWebhookPost(webhookReq, {
      dbClient: fake.dbClient,
      enqueueJob: enqueueSpy as never,
      verifyWebhook: (input, opts) =>
        verifyDokuWebhook(input, {
          config: testConfig,
          requestTarget: '/api/webhooks/doku',
          ...opts,
        }),
      now,
    })

    expect(resp.status).toBe(200)
    expect(await resp.json()).toEqual({ ok: true, itineraryPaid: true })
    expect(fake.state.payments[0]?.paymentReconciliationStatus).toBe('MATCHED')
    expect(fake.state.payments[0]?.paymentStatus).toBe('SUCCESS')
    expect(fake.state.orders[0]?.orderStatus).toBe('PAID')
    expect(fake.state.enqueuedJobs).toEqual([
      { name: 'itinerary.generate-pdf', payload: { orderId: fake.state.orders[0]!.id } },
    ])

    // Duplicate webhook with different request-id must remain idempotent
    const reqId2 = `req-itin-dup-${randomUUID()}`
    const sig2 = signDokuRequest({
      clientId: TEST_CLIENT_ID,
      requestId: reqId2,
      requestTimestamp: ts,
      requestTarget: '/api/webhooks/doku',
      rawBody,
      secretKey: TEST_SECRET,
    })
    const dupResp = await handleDokuWebhookPost(
      new Request('https://example.test/api/webhooks/doku', {
        method: 'POST',
        headers: {
          'client-id': TEST_CLIENT_ID,
          'request-id': reqId2,
          'request-timestamp': ts,
          signature: sig2,
        },
        body: rawBody,
      }),
      {
        dbClient: fake.dbClient,
        enqueueJob: enqueueSpy as never,
        verifyWebhook: (input, opts) =>
          verifyDokuWebhook(input, {
            config: testConfig,
            requestTarget: '/api/webhooks/doku',
            ...opts,
          }),
        now,
      },
    )

    expect(dupResp.status).toBe(200)
    expect(await dupResp.json()).toEqual({ ok: true, idempotent: true })
    expect(enqueueSpy).toHaveBeenCalledTimes(1)
  })
})
