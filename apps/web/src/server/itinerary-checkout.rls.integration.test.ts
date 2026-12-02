import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  createDbPool,
  itineraryOrders,
  itineraryProducts,
  ledgerEntries,
  payments,
  user,
  withTenantContext,
  type DbClient,
} from '@encounter/db'
import * as schema from '@encounter/db/schema'
import {
  DokuCheckoutApiError,
  DokuConfigurationError,
  signDokuRequest,
  verifyDokuWebhook,
  type DokuConfig,
} from '@encounter/integrations/doku'
import { eq, inArray, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { finalizeItineraryOrderPaymentTx } from '@encounter/domain/payments'
import { persistCheckoutResponseCore } from './doku-checkout.server'
import { handleDokuWebhookPost } from './doku-webhook.server'
import {
  compensateDefinitiveItineraryDokuFailureCore,
  initiateItineraryDokuCheckoutCore,
} from './itinerary-checkout.server'

function ensureDatabaseUrlLoaded(): string | undefined {
  if (process.env.DATABASE_URL?.trim()) {
    return process.env.DATABASE_URL.trim()
  }
  const envLocalPath = path.resolve(import.meta.dirname, '../../../../.env.local')
  if (
    fs.existsSync(envLocalPath) &&
    typeof process.loadEnvFile === 'function'
  ) {
    process.loadEnvFile(envLocalPath)
  }
  return process.env.DATABASE_URL?.trim()
}

const databaseUrl = ensureDatabaseUrlLoaded()

let pool: ReturnType<typeof createDbPool> | null = null
let pgAvailable = false

if (databaseUrl) {
  try {
    const testPool = createDbPool(8, databaseUrl)
    await testPool.query('SELECT 1')
    pool = testPool
    pgAvailable = true
  } catch {
    pgAvailable = false
  }
}

function getPgErrorCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return undefined
  const record = err as Record<string, unknown>
  if (typeof record.code === 'string') return record.code
  if (typeof record.cause === 'object' && record.cause !== null) {
    return getPgErrorCode(record.cause)
  }
  return undefined
}

function getPgConstraint(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return undefined
  const record = err as Record<string, unknown>
  if (typeof record.constraint === 'string') return record.constraint
  if (typeof record.cause === 'object' && record.cause !== null) {
    return getPgConstraint(record.cause)
  }
  return undefined
}

const TEST_CLIENT_ID = process.env.DOKU_CLIENT_ID?.trim() || 'BRN-ITIN-RLS-001'
const TEST_SECRET = 'SK-ITIN-RLS-SECRET'
const testConfig: DokuConfig = {
  clientId: TEST_CLIENT_ID,
  secretKey: TEST_SECRET,
  baseUrl: 'https://api-sandbox.doku.com',
}

function buildSignedWebhookReq(params: {
  orderId: string
  amountIdr: number
  requestId: string
  status?: 'SUCCESS' | 'FAILED' | 'PENDING'
  now?: Date
}): Request {
  const ts = (params.now ?? new Date('2026-12-02T10:00:00Z'))
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
  const rawBody = JSON.stringify({
    order: {
      invoice_number: params.orderId,
      amount: params.amountIdr,
      currency: 'IDR',
    },
    transaction: { status: params.status ?? 'SUCCESS' },
    channel: { id: 'QRIS' },
  })
  const signature = signDokuRequest({
    clientId: TEST_CLIENT_ID,
    requestId: params.requestId,
    requestTimestamp: ts,
    requestTarget: '/api/webhooks/doku',
    rawBody,
    secretKey: TEST_SECRET,
  })
  return new Request('https://example.test/api/webhooks/doku', {
    method: 'POST',
    headers: {
      'client-id': TEST_CLIENT_ID,
      'request-id': params.requestId,
      'request-timestamp': ts,
      signature,
    },
    body: rawBody,
  })
}

describe.skipIf(!pgAvailable)(
  'PostgreSQL FORCE RLS itinerary DOKU checkout & single blocking payment invariant (app_runtime)',
  () => {
    const runTag = randomUUID().slice(0, 8)
    const travelerId = `test-traveler-p2544-${runTag}`
    const otherTravelerId = `test-other-p2544-${runTag}`
    const productId = randomUUID()
    const createdOrderIds: string[] = []

    function getRuntimeDb(): DbClient {
      if (!pool) {
        throw new Error('PostgreSQL test pool is not initialized')
      }
      return drizzle({ client: pool, schema }) as unknown as DbClient
    }

    beforeAll(async () => {
      const dbClient = getRuntimeDb()
      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(user).values([
          {
            id: travelerId,
            name: 'Itinerary Traveler',
            email: `itin-traveler-${runTag}@example.test`,
            emailVerified: true,
          },
          {
            id: otherTravelerId,
            name: 'Other Traveler',
            email: `itin-other-${runTag}@example.test`,
            emailVerified: true,
          },
        ])

        await tx.insert(itineraryProducts).values({
          id: productId,
          slug: `sumatra-itinerary-${runTag}`,
          titleId: 'Panduan Sumatra',
          titleEn: 'Sumatra Blueprint',
          summaryId: 'Ringkasan',
          summaryEn: 'Summary',
          priceIdr: 210_000,
          minBookingThresholdIdr: 2_500_000,
          pdfTemplateVersion: 1,
          isActive: true,
        })
      })
    })

    afterAll(async () => {
      if (!pool) return
      const dbClient = getRuntimeDb()
      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        const userOrders = await tx
          .select({ id: itineraryOrders.id })
          .from(itineraryOrders)
          .where(inArray(itineraryOrders.userId, [travelerId, otherTravelerId]))

        const allOrderIds = Array.from(
          new Set([...createdOrderIds, ...userOrders.map((o) => o.id)]),
        )

        if (allOrderIds.length > 0) {
          await tx
            .delete(ledgerEntries)
            .where(inArray(ledgerEntries.itineraryOrderId, allOrderIds))
          await tx
            .delete(payments)
            .where(inArray(payments.itineraryOrderId, allOrderIds))
          await tx
            .delete(itineraryOrders)
            .where(inArray(itineraryOrders.id, allOrderIds))
        }

        await tx
          .delete(itineraryProducts)
          .where(eq(itineraryProducts.id, productId))
        await tx
          .delete(user)
          .where(inArray(user.id, [travelerId, otherTravelerId]))
      })
      await pool.end()
    })

    it('verifies app_runtime role, FORCE RLS, PostgreSQL version, and migration 0008 index', async () => {
      const dbClient = getRuntimeDb()
      const evidence = await withTenantContext(
        dbClient,
        { actorRole: 'traveler', userId: travelerId },
        async (tx) => {
          const ctxRes = await tx.execute(sql`
            SELECT
              current_user AS current_user,
              current_setting('app.actor_role', true) AS actor_role,
              current_setting('app.current_user_id', true) AS current_user_id,
              version() AS pg_version
          `)
          const idxRes = await tx.execute(sql`
            SELECT indexname, indexdef
            FROM pg_indexes
            WHERE tablename = 'payments'
              AND indexname = 'payments_one_active_per_itinerary_order_idx'
          `)
          const rlsRes = await tx.execute(sql`
            SELECT relname, relrowsecurity, relforcerowsecurity
            FROM pg_class
            WHERE relname IN ('payments', 'itinerary_orders')
          `)
          return {
            ctx: ctxRes.rows[0],
            idx: idxRes.rows[0],
            rls: rlsRes.rows,
          }
        },
      )

      console.log('[p2544-rls-evidence]', JSON.stringify(evidence))
      expect(evidence.ctx?.current_user).toBe('app_runtime')
      expect(evidence.ctx?.actor_role).toBe('traveler')
      expect(evidence.ctx?.current_user_id).toBe(travelerId)
      expect(evidence.idx?.indexname).toBe(
        'payments_one_active_per_itinerary_order_idx',
      )
      for (const row of evidence.rls) {
        expect(row.relrowsecurity).toBe(true)
        expect(row.relforcerowsecurity).toBe(true)
      }
    })

    it('pre-persists order and payment atomically before DOKU call, persists checkoutUrl & expiry, and enforces RLS ownership', async () => {
      const dbClient = getRuntimeDb()
      const expiresAt = new Date('2026-12-03T15:00:00Z')
      let preCallRow: typeof payments.$inferSelect | undefined

      const res = await initiateItineraryDokuCheckoutCore(
        { itineraryProductId: productId },
        { userId: travelerId, name: 'Ayu', email: 'ayu@example.test' },
        {
          dbClient,
          skipRateLimit: true,
          gateway: {
            createHostedCheckout: async (input) => {
              // Verify payment is already durably committed in PostgreSQL before external HTTP call
              const rows = await withTenantContext(
                dbClient,
                { actorRole: 'traveler', userId: travelerId },
                async (tx) =>
                  tx
                    .select()
                    .from(payments)
                    .where(eq(payments.gatewayReference, input.orderId)),
              )
              preCallRow = rows.at(0)
              return {
                checkoutUrl: 'https://checkout.doku.com/session/rls-itin-1',
                gatewayReference: input.orderId,
                checkoutToken: 'TOK-DO-NOT-STORE-AS-REF',
                checkoutExpiresAt: expiresAt,
                splitModeApplied: 'NONE',
              }
            },
            queryTransactionStatus: vi.fn(),
          },
        },
      )

      createdOrderIds.push(res.orderId)

      expect(preCallRow).toBeDefined()
      expect(preCallRow?.paymentReconciliationStatus).toBe('PENDING')
      expect(preCallRow?.paymentStatus).toBe('CREATING_SESSION')
      expect(preCallRow?.gatewayReference).toBe(`DOKU-${res.paymentId}`)

      const [finalPay, otherTravelerView] = await Promise.all([
        withTenantContext(
          dbClient,
          { actorRole: 'traveler', userId: travelerId },
          async (tx) =>
            tx
              .select()
              .from(payments)
              .where(eq(payments.id, res.paymentId))
              .limit(1),
        ),
        withTenantContext(
          dbClient,
          { actorRole: 'traveler', userId: otherTravelerId },
          async (tx) =>
            tx
              .select()
              .from(payments)
              .where(eq(payments.id, res.paymentId))
              .limit(1),
        ),
      ])

      expect(finalPay[0]?.paymentStatus).toBe('INITIATED')
      expect(finalPay[0]?.checkoutUrl).toBe(
        'https://checkout.doku.com/session/rls-itin-1',
      )
      expect(finalPay[0]?.checkoutExpiresAt).toEqual(expiresAt)
      expect(finalPay[0]?.gatewayReference).toBe(`DOKU-${res.paymentId}`)
      expect(otherTravelerView).toHaveLength(0)
    })

    it('enforces payments_one_active_per_itinerary_order_idx for blocking states, concurrent inserts, and allows retry after REJECTED+FAILED', async () => {
      const dbClient = getRuntimeDb()
      const orderAId = randomUUID()
      const orderBId = randomUUID()
      createdOrderIds.push(orderAId, orderBId)

      await withTenantContext(
        dbClient,
        { actorRole: 'traveler', userId: travelerId },
        async (tx) => {
          await tx.insert(itineraryOrders).values([
            {
              id: orderAId,
              userId: travelerId,
              itineraryProductId: productId,
              orderStatus: 'PENDING_PAYMENT',
              creditStatus: 'UNREDEEMED',
              pdfVersion: 1,
            },
            {
              id: orderBId,
              userId: travelerId,
              itineraryProductId: productId,
              orderStatus: 'PENDING_PAYMENT',
              creditStatus: 'UNREDEEMED',
              pdfVersion: 1,
            },
          ])
        },
      )

      // Concurrent inserts for orderAId -> 1 succeeds, 1 fails with 23505
      const p1Id = randomUUID()
      const p2Id = randomUUID()
      const results = await Promise.allSettled([
        withTenantContext(
          dbClient,
          { actorRole: 'traveler', userId: travelerId },
          async (tx) =>
            tx.insert(payments).values({
              id: p1Id,
              itineraryOrderId: orderAId,
              provider: 'doku',
              paymentChannel: 'CARD,QRIS,VA,EWALLET',
              gatewayReference: `DOKU-${p1Id}`,
              idempotencyKey: `doku-itin:${p1Id}`,
              expectedIdr: 210_000,
              paymentReconciliationStatus: 'PENDING',
              paymentStatus: 'CREATING_SESSION',
            }),
        ),
        withTenantContext(
          dbClient,
          { actorRole: 'traveler', userId: travelerId },
          async (tx) =>
            tx.insert(payments).values({
              id: p2Id,
              itineraryOrderId: orderAId,
              provider: 'doku',
              paymentChannel: 'CARD,QRIS,VA,EWALLET',
              gatewayReference: `DOKU-${p2Id}`,
              idempotencyKey: `doku-itin:${p2Id}`,
              expectedIdr: 210_000,
              paymentReconciliationStatus: 'PENDING',
              paymentStatus: 'CREATING_SESSION',
            }),
        ),
      ])

      const fulfilled = results.filter((r) => r.status === 'fulfilled')
      const rejected = results.filter(
        (r): r is PromiseRejectedResult => r.status === 'rejected',
      )
      expect(fulfilled).toHaveLength(1)
      expect(rejected).toHaveLength(1)
      expect(getPgErrorCode(rejected[0]!.reason)).toBe('23505')
      expect(getPgConstraint(rejected[0]!.reason)).toBe(
        'payments_one_active_per_itinerary_order_idx',
      )

      // Independent orderBId can have its own NULL-booking payment simultaneously
      const pBId = randomUUID()
      await withTenantContext(
        dbClient,
        { actorRole: 'traveler', userId: travelerId },
        async (tx) =>
          tx.insert(payments).values({
            id: pBId,
            itineraryOrderId: orderBId,
            provider: 'doku',
            paymentChannel: 'CARD,QRIS,VA,EWALLET',
            gatewayReference: `DOKU-${pBId}`,
            idempotencyKey: `doku-itin:${pBId}`,
            expectedIdr: 210_000,
            paymentReconciliationStatus: 'REJECTED',
            paymentStatus: 'EXPIRED',
          }),
      )

      // REJECTED + EXPIRED on orderBId still blocks a second attempt
      const pB2Id = randomUUID()
      await expect(
        withTenantContext(
          dbClient,
          { actorRole: 'traveler', userId: travelerId },
          async (tx) =>
            tx.insert(payments).values({
              id: pB2Id,
              itineraryOrderId: orderBId,
              provider: 'doku',
              paymentChannel: 'CARD,QRIS,VA,EWALLET',
              gatewayReference: `DOKU-${pB2Id}`,
              idempotencyKey: `doku-itin:${pB2Id}`,
              expectedIdr: 210_000,
              paymentReconciliationStatus: 'PENDING',
              paymentStatus: 'CREATING_SESSION',
            }),
        ),
      ).rejects.toSatisfy(
        (err) =>
          getPgErrorCode(err) === '23505' &&
          getPgConstraint(err) === 'payments_one_active_per_itinerary_order_idx',
      )

      // Mark orderA's payment REJECTED + FAILED -> permits new attempt while keeping historical record intact
      await withTenantContext(
        dbClient,
        { actorRole: 'admin' },
        async (tx) =>
          tx
            .update(payments)
            .set({
              paymentReconciliationStatus: 'REJECTED',
              paymentStatus: 'FAILED',
            })
            .where(eq(payments.itineraryOrderId, orderAId)),
      )

      const pA2Id = randomUUID()
      await withTenantContext(
        dbClient,
        { actorRole: 'traveler', userId: travelerId },
        async (tx) =>
          tx.insert(payments).values({
            id: pA2Id,
            itineraryOrderId: orderAId,
            provider: 'doku',
            paymentChannel: 'CARD,QRIS,VA,EWALLET',
            gatewayReference: `DOKU-${pA2Id}`,
            idempotencyKey: `doku-itin:${pA2Id}`,
            expectedIdr: 210_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'CREATING_SESSION',
          }),
      )

      const orderAPayments = await withTenantContext(
        dbClient,
        { actorRole: 'traveler', userId: travelerId },
        async (tx) =>
          tx
            .select()
            .from(payments)
            .where(eq(payments.itineraryOrderId, orderAId)),
      )
      expect(orderAPayments).toHaveLength(2)
      expect(
        orderAPayments.some(
          (p) =>
            p.paymentReconciliationStatus === 'REJECTED' &&
            p.paymentStatus === 'FAILED',
        ),
      ).toBe(true)
      expect(
        orderAPayments.some(
          (p) =>
            p.paymentReconciliationStatus === 'PENDING' &&
            p.paymentStatus === 'CREATING_SESSION',
        ),
      ).toBe(true)
    })

    it('compensates definitive failure idempotently and preserves ambiguous timeout + resolves late webhook without overwriting MATCHED', async () => {
      const dbClient = getRuntimeDb()

      // 1. Definitive failure compensation
      let capturedDefinitiveOrderId: string | undefined
      await expect(
        initiateItineraryDokuCheckoutCore(
          { itineraryProductId: productId },
          { userId: travelerId },
          {
            dbClient,
            skipRateLimit: true,
            gateway: {
              createHostedCheckout: async (input) => {
                const rows = await withTenantContext(
                  dbClient,
                  { actorRole: 'traveler', userId: travelerId },
                  async (tx) =>
                    tx
                      .select()
                      .from(payments)
                      .where(eq(payments.gatewayReference, input.orderId)),
                )
                capturedDefinitiveOrderId = rows[0]?.itineraryOrderId ?? undefined
                throw new DokuConfigurationError('Bad config')
              },
              queryTransactionStatus: vi.fn(),
            },
          },
        ),
      ).rejects.toThrow('Bad config')

      expect(capturedDefinitiveOrderId).toBeDefined()
      createdOrderIds.push(capturedDefinitiveOrderId!)

      const defPay = await withTenantContext(
        dbClient,
        { actorRole: 'traveler', userId: travelerId },
        async (tx) =>
          tx
            .select()
            .from(payments)
            .where(eq(payments.itineraryOrderId, capturedDefinitiveOrderId!)),
      )
      expect(defPay[0]?.paymentReconciliationStatus).toBe('REJECTED')
      expect(defPay[0]?.paymentStatus).toBe('FAILED')

      // Repeat compensation is idempotent
      const repeatComp = await compensateDefinitiveItineraryDokuFailureCore(
        {
          paymentId: defPay[0]!.id,
          itineraryOrderId: capturedDefinitiveOrderId!,
        },
        { userId: travelerId },
        { dbClient },
      )
      expect(repeatComp.compensated).toBe(false)

      // 2. Ambiguous timeout -> preserved -> late webhook settles -> Transaction 2 cannot regress MATCHED
      let ambiguousGatewayRef: string | undefined
      await expect(
        initiateItineraryDokuCheckoutCore(
          { itineraryProductId: productId },
          { userId: travelerId },
          {
            dbClient,
            skipRateLimit: true,
            gateway: {
              createHostedCheckout: async (input) => {
                ambiguousGatewayRef = input.orderId
                throw new DokuCheckoutApiError({
                  status: 504,
                  responseBody: 'Gateway timeout',
                })
              },
              queryTransactionStatus: vi.fn(),
            },
          },
        ),
      ).rejects.toThrow('Gateway timeout')

      const ambPay = await withTenantContext(
        dbClient,
        { actorRole: 'traveler', userId: travelerId },
        async (tx) =>
          tx
            .select()
            .from(payments)
            .where(eq(payments.gatewayReference, ambiguousGatewayRef!)),
      )
      expect(ambPay[0]?.paymentReconciliationStatus).toBe('PENDING')
      expect(ambPay[0]?.paymentStatus).toBe('CREATING_SESSION')
      const ambOrderId = ambPay[0]!.itineraryOrderId!
      createdOrderIds.push(ambOrderId)

      const now = new Date('2026-12-02T10:00:00Z')
      const enqueueSpy = vi.fn(async () => undefined)
      const webhookResp = await handleDokuWebhookPost(
        buildSignedWebhookReq({
          orderId: ambiguousGatewayRef!,
          amountIdr: 210_000,
          requestId: `req-rls-itin-${randomUUID()}`,
          now,
        }),
        {
          dbClient,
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

      expect(webhookResp.status).toBe(200)
      expect(await webhookResp.json()).toEqual({ ok: true, itineraryPaid: true })
      expect(enqueueSpy).toHaveBeenCalledTimes(1)

      // Simulate delayed Transaction 2 trying to persist checkoutUrl after webhook MATCHED
      await persistCheckoutResponseCore(
        {
          paymentId: ambPay[0]!.id,
          checkoutUrl: 'https://checkout.doku.com/late-tx2',
        },
        { userId: travelerId },
        { dbClient },
      )

      const [settledPay, settledOrder, ledgerRows] = await withTenantContext(
        dbClient,
        { actorRole: 'admin' },
        async (tx) =>
          Promise.all([
            tx
              .select()
              .from(payments)
              .where(eq(payments.id, ambPay[0]!.id)),
            tx
              .select()
              .from(itineraryOrders)
              .where(eq(itineraryOrders.id, ambOrderId)),
            tx
              .select()
              .from(ledgerEntries)
              .where(eq(ledgerEntries.itineraryOrderId, ambOrderId)),
          ]),
      )

      expect(settledPay[0]?.paymentReconciliationStatus).toBe('MATCHED')
      expect(settledPay[0]?.paymentStatus).toBe('SUCCESS')
      expect(settledOrder[0]?.orderStatus).toBe('PAID')
      expect(ledgerRows.length).toBeGreaterThanOrEqual(2)
      expect(ledgerRows.every((l) => l.bookingId === null)).toBe(true)
    })

    it('enforces PENDING_PAYMENT -> PAID guard in PostgreSQL: ineligible states go to MANUAL_REVIEW, concurrent webhooks are idempotent, and errors roll back', async () => {
      const dbClient = getRuntimeDb()
      const now = new Date('2026-12-02T10:00:00Z')
      const verifyWebhook = (input: Parameters<typeof verifyDokuWebhook>[0]) =>
        verifyDokuWebhook(input, {
          config: testConfig,
          requestTarget: '/api/webhooks/doku',
          now,
        })

      // 1. Ineligible order states (PDF_READY, REFUNDED, PAID, PDF_FAILED) -> durable MANUAL_REVIEW, zero ledger/PDF side effects
      for (const status of [
        'PDF_READY',
        'REFUNDED',
        'PAID',
        'PDF_FAILED',
      ] as const) {
        const ordId = randomUUID()
        const payId = randomUUID()
        const ref = `DOKU-${payId}`
        const reqId = `req-rls-mr-${status}-${randomUUID()}`
        createdOrderIds.push(ordId)

        await withTenantContext(
          dbClient,
          { actorRole: 'admin' },
          async (tx) => {
            await tx.insert(itineraryOrders).values({
              id: ordId,
              userId: travelerId,
              itineraryProductId: productId,
              orderStatus: status,
              creditStatus: 'UNREDEEMED',
              pdfVersion: 1,
            })
            await tx.insert(payments).values({
              id: payId,
              itineraryOrderId: ordId,
              provider: 'doku',
              paymentChannel: 'CARD,QRIS,VA,EWALLET',
              gatewayReference: ref,
              idempotencyKey: `doku-itin:${payId}`,
              expectedIdr: 210_000,
              paymentReconciliationStatus: 'PENDING',
              paymentStatus: 'INITIATED',
            })
          },
        )

        const enqueueSpy = vi.fn(async () => undefined)
        const resp = await handleDokuWebhookPost(
          buildSignedWebhookReq({
            orderId: ref,
            amountIdr: 210_000,
            requestId: reqId,
            now,
          }),
          {
            dbClient,
            enqueueJob: enqueueSpy as never,
            verifyWebhook,
            now,
          },
        )

        expect(resp.status).toBe(200)
        expect(await resp.json()).toEqual({
          ok: true,
          manualReview: true,
          reason: `MANUAL_REVIEW_ITINERARY_${status}`,
          orderStatus: status,
        })
        expect(enqueueSpy).not.toHaveBeenCalled()

        const [payRow, ordRow, ledger] = await withTenantContext(
          dbClient,
          { actorRole: 'worker' },
          async (tx) =>
            Promise.all([
              tx.select().from(payments).where(eq(payments.id, payId)),
              tx
                .select()
                .from(itineraryOrders)
                .where(eq(itineraryOrders.id, ordId)),
              tx
                .select()
                .from(ledgerEntries)
                .where(eq(ledgerEntries.itineraryOrderId, ordId)),
            ]),
        )

        expect(ordRow[0]?.orderStatus).toBe(status)
        expect(payRow[0]?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
        expect(payRow[0]?.paymentStatus).toBe(
          `MANUAL_REVIEW_ITINERARY_${status}`,
        )
        expect(payRow[0]?.dokuRequestId).toBe(reqId)
        expect(payRow[0]?.actualReceivedIdr).toBe(210_000)
        expect(payRow[0]?.paidAt).toEqual(now)
        expect(payRow[0]?.gatewayReference).toBe(ref)
        expect(ledger).toHaveLength(0)
      }

      // 2. Concurrent duplicate webhooks on PENDING_PAYMENT -> 1 PAID + 1 idempotent, 2 ledger rows, 1 PDF job
      const concOrdId = randomUUID()
      const concPayId = randomUUID()
      const concRef = `DOKU-${concPayId}`
      createdOrderIds.push(concOrdId)

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(itineraryOrders).values({
          id: concOrdId,
          userId: travelerId,
          itineraryProductId: productId,
          orderStatus: 'PENDING_PAYMENT',
          creditStatus: 'UNREDEEMED',
          pdfVersion: 1,
        })
        await tx.insert(payments).values({
          id: concPayId,
          itineraryOrderId: concOrdId,
          provider: 'doku',
          paymentChannel: 'CARD,QRIS,VA,EWALLET',
          gatewayReference: concRef,
          idempotencyKey: `doku-itin:${concPayId}`,
          expectedIdr: 210_000,
          paymentReconciliationStatus: 'PENDING',
          paymentStatus: 'INITIATED',
        })
      })

      const concEnqueueSpy = vi.fn(async () => undefined)
      const [c1, c2] = await Promise.all([
        handleDokuWebhookPost(
          buildSignedWebhookReq({
            orderId: concRef,
            amountIdr: 210_000,
            requestId: `req-conc-1-${randomUUID()}`,
            now,
          }),
          { dbClient, enqueueJob: concEnqueueSpy as never, verifyWebhook, now },
        ),
        handleDokuWebhookPost(
          buildSignedWebhookReq({
            orderId: concRef,
            amountIdr: 210_000,
            requestId: `req-conc-2-${randomUUID()}`,
            now,
          }),
          { dbClient, enqueueJob: concEnqueueSpy as never, verifyWebhook, now },
        ),
      ])

      const bodies = await Promise.all([c1.json(), c2.json()])
      expect(bodies.filter((b) => b.itineraryPaid === true)).toHaveLength(1)
      expect(bodies.filter((b) => b.idempotent === true)).toHaveLength(1)
      expect(concEnqueueSpy).toHaveBeenCalledTimes(1)

      const concLedger = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) =>
          tx
            .select()
            .from(ledgerEntries)
            .where(eq(ledgerEntries.itineraryOrderId, concOrdId)),
      )
      expect(concLedger).toHaveLength(2)

      // 3. Deliberately injected DB failure rolls back payment, order, and ledger
      const rbOrdId = randomUUID()
      const rbPayId = randomUUID()
      const rbRef = `DOKU-${rbPayId}`
      createdOrderIds.push(rbOrdId)

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(itineraryOrders).values({
          id: rbOrdId,
          userId: travelerId,
          itineraryProductId: productId,
          orderStatus: 'PENDING_PAYMENT',
          creditStatus: 'UNREDEEMED',
          pdfVersion: 1,
        })
        await tx.insert(payments).values({
          id: rbPayId,
          itineraryOrderId: rbOrdId,
          provider: 'doku',
          paymentChannel: 'CARD,QRIS,VA,EWALLET',
          gatewayReference: rbRef,
          idempotencyKey: `doku-itin:${rbPayId}`,
          expectedIdr: 210_000,
          paymentReconciliationStatus: 'PENDING',
          paymentStatus: 'INITIATED',
        })
      })

      await expect(
        handleDokuWebhookPost(
          buildSignedWebhookReq({
            orderId: rbRef,
            amountIdr: 210_000,
            requestId: `req-rb-${randomUUID()}`,
            now,
          }),
          {
            dbClient,
            enqueueJob: async () => {
              throw new Error('Injected enqueue failure')
            },
            verifyWebhook,
            now,
          },
        ),
      ).rejects.toThrow('Injected enqueue failure')

      const [rbPay, rbOrd, rbLedger] = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) =>
          Promise.all([
            tx.select().from(payments).where(eq(payments.id, rbPayId)),
            tx
              .select()
              .from(itineraryOrders)
              .where(eq(itineraryOrders.id, rbOrdId)),
            tx
              .select()
              .from(ledgerEntries)
              .where(eq(ledgerEntries.itineraryOrderId, rbOrdId)),
          ]),
      )
      expect(rbPay[0]?.paymentReconciliationStatus).toBe('PENDING')
      expect(rbPay[0]?.paymentStatus).toBe('INITIATED')
      expect(rbOrd[0]?.orderStatus).toBe('PENDING_PAYMENT')
      expect(rbLedger).toHaveLength(0)
    })

    it('direct finalizeItineraryOrderPaymentTx settles under worker RLS and rejects cross-tenant traveler access', async () => {
      const dbClient = getRuntimeDb()
      const now = new Date('2026-12-02T12:00:00Z')
      const ordId = randomUUID()
      const payId = randomUUID()
      const ref = `DOKU-${payId}`
      createdOrderIds.push(ordId)

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(itineraryOrders).values({
          id: ordId,
          userId: travelerId,
          itineraryProductId: productId,
          orderStatus: 'PENDING_PAYMENT',
          creditStatus: 'UNREDEEMED',
          pdfVersion: 1,
        })
        await tx.insert(payments).values({
          id: payId,
          itineraryOrderId: ordId,
          provider: 'doku',
          paymentChannel: 'CARD,QRIS,VA,EWALLET',
          gatewayReference: ref,
          idempotencyKey: `doku-itin:${payId}`,
          expectedIdr: 210_000,
          paymentReconciliationStatus: 'PENDING',
          paymentStatus: 'INITIATED',
        })
      })

      // Unauthorized traveler cannot see or finalize another traveler's payment under FORCE RLS
      const enqueueSpy = vi.fn(async () => null)
      const unauthRes = await withTenantContext(
        dbClient,
        { actorRole: 'traveler', userId: `other-traveler-${runTag}` },
        async (tx) =>
          finalizeItineraryOrderPaymentTx(
            tx,
            {
              paymentId: payId,
              expectedItineraryOrderId: ordId,
              expectedProvider: 'doku',
              verifiedAmountIdr: 210_000,
              currency: 'IDR',
              providerReference: ref,
              dokuRequestId: `req-unauth-${randomUUID()}`,
              now,
            },
            { enqueueJob: enqueueSpy },
          ),
      )
      expect(unauthRes).toEqual({
        outcome: 'NOT_FOUND',
        reason: 'PAYMENT_NOT_FOUND',
        paymentId: payId,
        itineraryOrderId: null,
      })
      expect(enqueueSpy).not.toHaveBeenCalled()

      // Worker actor settles atomically
      const workerRes = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) =>
          finalizeItineraryOrderPaymentTx(
            tx,
            {
              paymentId: payId,
              expectedItineraryOrderId: ordId,
              expectedProvider: 'doku',
              verifiedAmountIdr: 210_000,
              currency: 'IDR',
              providerReference: ref,
              dokuRequestId: `req-direct-${randomUUID()}`,
              paymentChannel: 'QRIS',
              splitSettlementStatus: 'APPLIED',
              now,
            },
            { enqueueJob: enqueueSpy },
          ),
      )
      expect(workerRes).toEqual({
        outcome: 'PAID',
        paymentId: payId,
        itineraryOrderId: ordId,
      })
      expect(enqueueSpy).toHaveBeenCalledTimes(1)

      const [payRow, ordRow, ledger] = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) =>
          Promise.all([
            tx.select().from(payments).where(eq(payments.id, payId)),
            tx
              .select()
              .from(itineraryOrders)
              .where(eq(itineraryOrders.id, ordId)),
            tx
              .select()
              .from(ledgerEntries)
              .where(eq(ledgerEntries.itineraryOrderId, ordId)),
          ]),
      )
      expect(payRow[0]?.paymentReconciliationStatus).toBe('MATCHED')
      expect(payRow[0]?.paymentStatus).toBe('SUCCESS')
      expect(payRow[0]?.actualReceivedIdr).toBe(210_000)
      expect(payRow[0]?.paymentChannel).toBe('QRIS')
      expect(payRow[0]?.splitSettlementStatus).toBe('APPLIED')
      expect(ordRow[0]?.orderStatus).toBe('PAID')
      expect(ledger).toHaveLength(2)
    })
  },
)
