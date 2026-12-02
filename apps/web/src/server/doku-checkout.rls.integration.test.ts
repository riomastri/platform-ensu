import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  bookings,
  createDbPool,
  experiences,
  itineraryOrders,
  itineraryProducts,
  organization,
  payments,
  provinces,
  regions,
  suppliers,
  transitHubs,
  user,
  withTenantContext,
  type DbClient,
} from '@encounter/db'
import * as schema from '@encounter/db/schema'
import {
  DokuCheckoutApiError,
  signDokuRequest,
  verifyDokuWebhook,
  type DokuConfig,
} from '@encounter/integrations/doku'
import { eq, inArray, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  CheckoutConflictError,
  compensateDefinitiveDokuFailureCore,
  initiateDokuCheckoutCore,
} from './doku-checkout.server'
import { handleDokuWebhookPost } from './doku-webhook.server'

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

const TEST_WEBHOOK_CONFIG: DokuConfig = {
  clientId: 'BRN-TEST-2542',
  secretKey: 'SK-TEST-2542-SECRET',
  baseUrl: 'https://api-sandbox.doku.com',
}

describe.skipIf(!pgAvailable)(
  'PostgreSQL FORCE RLS DOKU pre-persist checkout & compensation (app_runtime)',
  () => {
    const runTag = randomUUID().slice(0, 8)
    const travelerId = `test-traveler-p2542-${runTag}`
    const orgId = `test-org-p2542-${runTag}`
    const provinceId = randomUUID()
    const regionId = randomUUID()
    const hubId = randomUUID()
    const supplierId = randomUUID()
    const expId = randomUUID()
    const itineraryProductId = randomUUID()

    const createdBookingIds: string[] = []
    const createdOrderIds: string[] = []

    const actor = {
      userId: travelerId,
      name: 'Traveler Test',
      email: `traveler-${runTag}@example.com`,
    }

    let dbClient!: DbClient

    function makeBookingRow(id: string, grossTotalIdr = 3_000_000) {
      return {
        id,
        bookingCode: `ES-BK-2542-${id.slice(0, 8).toUpperCase()}`,
        userId: travelerId,
        experienceId: expId,
        supplierId,
        serviceStartDate: '2026-12-20',
        serviceEndDate: '2026-12-21',
        scheduledEndAt: new Date('2026-12-21T10:00:00Z'),
        operatorTier: '1P' as const,
        bookedPaxCount: 2,
        bookedUnitCount: 1,
        unitPriceIdr: Math.floor(grossTotalIdr / 2),
        grossTotalIdr,
        pdfCreditAppliedIdr: 0,
        netPayableIdr: grossTotalIdr,
        commissionRateBps: 0,
        platformCommissionIdr: 0,
        supplierNetIdr: grossTotalIdr,
        communityShareIdr: 0,
        cancelPolicySnapshotJson: {},
        productPolicyVersion: 1,
        bookingStatus: 'AWAITING_PAYMENT' as const,
        settlementStatus: 'UNPAID' as const,
      }
    }

    async function createBooking(grossTotalIdr = 3_000_000): Promise<string> {
      const bookingId = randomUUID()
      createdBookingIds.push(bookingId)
      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(bookings).values(makeBookingRow(bookingId, grossTotalIdr))
      })
      return bookingId
    }

    async function createUnredeemedCreditOrder(): Promise<string> {
      const orderId = randomUUID()
      createdOrderIds.push(orderId)
      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(itineraryOrders).values({
          id: orderId,
          userId: travelerId,
          itineraryProductId,
          orderStatus: 'PDF_READY',
          creditStatus: 'UNREDEEMED',
          creditedToBookingId: null,
        })
      })
      return orderId
    }

    beforeAll(async () => {
      dbClient = drizzle(pool!, { schema }) as unknown as DbClient

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(user).values({
          id: travelerId,
          name: actor.name,
          email: actor.email,
          emailVerified: true,
          role: 'traveler',
        })

        await tx.insert(organization).values({
          id: orgId,
          name: `Test Org 25.4.2 ${runTag}`,
          slug: `test-org-2542-${runTag}`,
        })

        await tx.insert(provinces).values({
          id: provinceId,
          slug: `test-prov-2542-${runTag}`,
          nameEn: 'West Sumatra',
          nameId: 'Sumatera Barat',
          expansionWave: 1,
          isBookable: true,
        })

        await tx.insert(regions).values({
          id: regionId,
          provinceId,
          slug: `test-reg-2542-${runTag}`,
          nameEn: 'Bukittinggi',
          nameId: 'Bukittinggi',
          adminType: 'kota',
          expansionWave: 1,
        })

        await tx.execute(
          sql`INSERT INTO public.transit_hubs (id, province_id, hub_type, code, name, geom, weather_zone_id, requires_h_minus_1)
              VALUES (${hubId}::uuid, ${provinceId}::uuid, 'airport', ${`H2542-${runTag}`}, 'Test Hub 25.4.2', ST_GeogFromText('SRID=4326;POINT(100.3543 -0.9471)'), 'WIB-1', false)`,
        )

        await tx.insert(suppliers).values({
          id: supplierId,
          organizationId: orgId,
          displayName: `Test Supplier 25.4.2 ${runTag}`,
          kybStatus: 'APPROVED',
          isActive: true,
          isUrgentApproved: false,
          bankAccountSettlementId: 'bank-test-2542',
        })

        await tx.insert(experiences).values({
          id: expId,
          supplierId,
          regionId,
          transitHubId: hubId,
          slug: `test-exp-2542-${runTag}`,
          category: 'guided-experience',
          titleEn: 'Test Experience 25.4.2',
          titleId: 'Pengalaman Uji 25.4.2',
          summaryId: 'Ringkasan',
          summaryEn: 'Summary',
          operatorTier: '1P',
          basePriceIdr: 1_500_000,
          inventoryMode: 'PER_PAX',
          capacityBasis: 'PAX',
          minimumAdvanceHours: 24,
          supportsUrgentSla: false,
          isHighRisk: false,
          isFrozenSafety: false,
          defaultActivityEndTimeWib: '17:00:00',
          policyVersion: 1,
          status: 'active',
        })

        await tx.insert(itineraryProducts).values({
          id: itineraryProductId,
          slug: `test-itin-prod-2542-${runTag}`,
          titleEn: 'Test Itinerary 25.4.2',
          titleId: 'Itinerari Uji 25.4.2',
          summaryEn: 'Summary',
          summaryId: 'Ringkasan',
          priceIdr: 210_000,
        })
      })
    })

    afterAll(async () => {
      if (!pool) return
      try {
        await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
          if (createdBookingIds.length > 0) {
            await tx
              .delete(payments)
              .where(inArray(payments.bookingId, createdBookingIds))
          }
          if (createdOrderIds.length > 0) {
            await tx
              .delete(itineraryOrders)
              .where(inArray(itineraryOrders.id, createdOrderIds))
          }
          if (createdBookingIds.length > 0) {
            await tx
              .delete(bookings)
              .where(inArray(bookings.id, createdBookingIds))
          }
          await tx.delete(experiences).where(eq(experiences.id, expId))
          await tx.delete(suppliers).where(eq(suppliers.id, supplierId))
          await tx.delete(transitHubs).where(eq(transitHubs.id, hubId))
          await tx.delete(regions).where(eq(regions.id, regionId))
          await tx.delete(provinces).where(eq(provinces.id, provinceId))
          await tx
            .delete(itineraryProducts)
            .where(eq(itineraryProducts.id, itineraryProductId))
          await tx.delete(organization).where(eq(organization.id, orgId))
          await tx.delete(user).where(eq(user.id, travelerId))
        })
      } finally {
        await pool.end()
      }
    })

    it('verifies app_runtime role, FORCE RLS, and migration 0007 gateway_reference unique index', async () => {
      const roleCheck = await pool!.query(
        `SELECT current_user AS role_name`,
      )
      expect(roleCheck.rows[0]?.role_name).toBe('app_runtime')

      const rlsCheck = await pool!.query(
        `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'payments'`,
      )
      expect(rlsCheck.rows[0]?.relrowsecurity).toBe(true)
      expect(rlsCheck.rows[0]?.relforcerowsecurity).toBe(true)

      const idxCheck = await pool!.query(
        `SELECT indexname FROM pg_indexes WHERE tablename = 'payments' AND indexname = 'payments_doku_gateway_reference_unique_idx'`,
      )
      expect(idxCheck.rows).toHaveLength(1)
    })

    it('pre-persists CREATING_SESSION before calling DOKU, commits credit atomically, and transitions to INITIATED with checkoutUrl', async () => {
      const bookingId = await createBooking(3_000_000)
      const creditOrderId = await createUnredeemedCreditOrder()

      let observedDbRowDuringDokuCall:
        | typeof payments.$inferSelect
        | undefined
      let observedCreditDuringDokuCall:
        | typeof itineraryOrders.$inferSelect
        | undefined

      const res = await initiateDokuCheckoutCore(
        { bookingId, applyItineraryOrderId: creditOrderId },
        actor,
        {
          dbClient,
          skipRateLimit: true,
          gateway: {
            createHostedCheckout: async (gwInput) => {
              // Verify payment & credit reservation are ALREADY committed in PostgreSQL before DOKU responds
              await withTenantContext(
                dbClient,
                { actorRole: 'worker' },
                async (tx) => {
                  const pRows = await tx
                    .select()
                    .from(payments)
                    .where(eq(payments.bookingId, bookingId))
                  observedDbRowDuringDokuCall = pRows.at(0)

                  const oRows = await tx
                    .select()
                    .from(itineraryOrders)
                    .where(eq(itineraryOrders.id, creditOrderId))
                  observedCreditDuringDokuCall = oRows.at(0)
                },
              )

              expect(gwInput.orderId).toBe(
                observedDbRowDuringDokuCall?.gatewayReference,
              )
              expect(gwInput.amountIdr).toBe(2_790_000n)
              expect(gwInput.idempotencyKey).toBe(
                observedDbRowDuringDokuCall?.idempotencyKey,
              )

              return {
                checkoutUrl: 'https://sandbox.doku.com/checkout/url-1',
                gatewayReference: gwInput.orderId,
                checkoutToken: 'EPHEMERAL-TOKEN-DO-NOT-OVERWRITE-REF',
                checkoutExpiresAt: new Date('2026-12-02T18:00:00Z'),
                splitModeApplied: 'NONE',
              }
            },
            queryTransactionStatus: vi.fn(),
          },
        },
      )

      expect(observedDbRowDuringDokuCall?.paymentStatus).toBe('CREATING_SESSION')
      expect(
        observedDbRowDuringDokuCall?.paymentReconciliationStatus,
      ).toBe('PENDING')
      expect(observedCreditDuringDokuCall?.creditStatus).toBe('RESERVED')
      expect(observedCreditDuringDokuCall?.creditedToBookingId).toBe(bookingId)

      expect(res.checkoutUrl).toBe('https://sandbox.doku.com/checkout/url-1')

      const finalRows = await withTenantContext(
        dbClient,
        { actorRole: 'traveler', userId: travelerId },
        async (tx) =>
          tx.select().from(payments).where(eq(payments.id, res.paymentId)),
      )
      const finalPayment = finalRows.at(0)!
      expect(finalPayment.paymentStatus).toBe('INITIATED')
      expect(finalPayment.checkoutUrl).toBe(
        'https://sandbox.doku.com/checkout/url-1',
      )
      expect(finalPayment.checkoutExpiresAt?.toISOString()).toBe(
        '2026-12-02T18:00:00.000Z',
      )
      // Token must NOT overwrite gatewayReference
      expect(finalPayment.gatewayReference).toBe(
        observedDbRowDuringDokuCall?.gatewayReference,
      )
      expect(finalPayment.gatewayReference).not.toBe(
        'EPHEMERAL-TOKEN-DO-NOT-OVERWRITE-REF',
      )
    })

    it('reuses existing DOKU PENDING attempt checkoutUrl without calling DOKU or re-reserving credit, and retries with same ref when URL is expired or missing', async () => {
      const bookingId = await createBooking(3_000_000)
      const creditOrderId = await createUnredeemedCreditOrder()

      const createHostedCheckout = vi.fn().mockResolvedValue({
        checkoutUrl: 'https://sandbox.doku.com/checkout/reused-1',
        gatewayReference: 'ignored',
        checkoutExpiresAt: new Date('2026-12-02T12:00:00Z'),
        splitModeApplied: 'NONE',
      })

      // 1st call: creates attempt + URL
      const first = await initiateDokuCheckoutCore(
        { bookingId, applyItineraryOrderId: creditOrderId },
        actor,
        {
          dbClient,
          skipRateLimit: true,
          now: () => new Date('2026-12-02T10:00:00Z'),
          gateway: { createHostedCheckout, queryTransactionStatus: vi.fn() },
        },
      )
      expect(createHostedCheckout).toHaveBeenCalledTimes(1)
      const firstGwRef = createHostedCheckout.mock.calls[0]![0].orderId
      const firstIdemp = createHostedCheckout.mock.calls[0]![0].idempotencyKey

      // 2nd call before expiry: returns persisted URL without calling DOKU
      const second = await initiateDokuCheckoutCore(
        { bookingId, applyItineraryOrderId: creditOrderId },
        actor,
        {
          dbClient,
          skipRateLimit: true,
          now: () => new Date('2026-12-02T11:00:00Z'),
          gateway: { createHostedCheckout, queryTransactionStatus: vi.fn() },
        },
      )
      expect(second.paymentId).toBe(first.paymentId)
      expect(second.checkoutUrl).toBe(first.checkoutUrl)
      expect(createHostedCheckout).toHaveBeenCalledTimes(1)

      // Conflicting credit param on retry must be rejected
      await expect(
        initiateDokuCheckoutCore({ bookingId }, actor, {
          dbClient,
          skipRateLimit: true,
          now: () => new Date('2026-12-02T11:00:00Z'),
          gateway: { createHostedCheckout, queryTransactionStatus: vi.fn() },
        }),
      ).rejects.toBeInstanceOf(CheckoutConflictError)

      // 3rd call after expiry: retries DOKU with SAME invoice reference & idempotency key
      createHostedCheckout.mockResolvedValueOnce({
        checkoutUrl: 'https://sandbox.doku.com/checkout/reused-2',
        gatewayReference: firstGwRef,
        checkoutExpiresAt: new Date('2026-12-02T16:00:00Z'),
        splitModeApplied: 'NONE',
      })
      const third = await initiateDokuCheckoutCore(
        { bookingId, applyItineraryOrderId: creditOrderId },
        actor,
        {
          dbClient,
          skipRateLimit: true,
          now: () => new Date('2026-12-02T13:00:00Z'),
          gateway: { createHostedCheckout, queryTransactionStatus: vi.fn() },
        },
      )
      expect(third.paymentId).toBe(first.paymentId)
      expect(third.checkoutUrl).toBe('https://sandbox.doku.com/checkout/reused-2')
      expect(createHostedCheckout).toHaveBeenCalledTimes(2)
      expect(createHostedCheckout.mock.calls[1]![0].orderId).toBe(firstGwRef)
      expect(createHostedCheckout.mock.calls[1]![0].idempotencyKey).toBe(
        firstIdemp,
      )
    })

    it('reuses existing CREATING_SESSION attempt and preserves pending state on timeout & HTTP 5xx', async () => {
      const bookingId = await createBooking(3_000_000)
      const creditOrderId = await createUnredeemedCreditOrder()

      // 1st attempt times out (ambiguous)
      const timeoutGateway = {
        createHostedCheckout: vi
          .fn()
          .mockRejectedValueOnce(new Error('network timeout ETIMEDOUT')),
        queryTransactionStatus: vi.fn(),
      }

      await expect(
        initiateDokuCheckoutCore(
          { bookingId, applyItineraryOrderId: creditOrderId },
          actor,
          { dbClient, skipRateLimit: true, gateway: timeoutGateway },
        ),
      ).rejects.toThrow('ETIMEDOUT')

      const rowsAfterTimeout = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) =>
          tx.select().from(payments).where(eq(payments.bookingId, bookingId)),
      )
      expect(rowsAfterTimeout).toHaveLength(1)
      const attempt = rowsAfterTimeout[0]!
      expect(attempt.paymentReconciliationStatus).toBe('PENDING')
      expect(attempt.paymentStatus).toBe('CREATING_SESSION')

      // 2nd attempt hits HTTP 503 (ambiguous) -> reuses SAME attempt & preserves credit
      const http503Gateway = {
        createHostedCheckout: vi.fn().mockRejectedValueOnce(
          new DokuCheckoutApiError({
            status: 503,
            responseBody: 'Service Unavailable',
          }),
        ),
        queryTransactionStatus: vi.fn(),
      }

      await expect(
        initiateDokuCheckoutCore(
          { bookingId, applyItineraryOrderId: creditOrderId },
          actor,
          { dbClient, skipRateLimit: true, gateway: http503Gateway },
        ),
      ).rejects.toBeInstanceOf(DokuCheckoutApiError)

      expect(http503Gateway.createHostedCheckout.mock.calls[0]![0].orderId).toBe(
        attempt.gatewayReference,
      )
      expect(
        http503Gateway.createHostedCheckout.mock.calls[0]![0].idempotencyKey,
      ).toBe(attempt.idempotencyKey)

      // 3rd attempt succeeds -> reuses SAME attempt and transitions to INITIATED
      const okGateway = {
        createHostedCheckout: vi.fn().mockResolvedValueOnce({
          checkoutUrl: 'https://sandbox.doku.com/checkout/recovered-after-503',
          gatewayReference: attempt.gatewayReference!,
          splitModeApplied: 'NONE' as const,
        }),
        queryTransactionStatus: vi.fn(),
      }
      const recovered = await initiateDokuCheckoutCore(
        { bookingId, applyItineraryOrderId: creditOrderId },
        actor,
        { dbClient, skipRateLimit: true, gateway: okGateway },
      )
      expect(recovered.paymentId).toBe(attempt.id)
      expect(recovered.checkoutUrl).toBe(
        'https://sandbox.doku.com/checkout/recovered-after-503',
      )
    })

    it('blocks DOKU initiation when Wise PENDING, MATCHED, MANUAL_REVIEW, or REJECTED+EXPIRED exists, and allows new attempt after REJECTED+FAILED', async () => {
      const wiseBookingId = await createBooking(20_000_000)
      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(payments).values({
          bookingId: wiseBookingId,
          provider: 'wise',
          paymentChannel: 'WISE_IDR_BANK_TRANSFER',
          idempotencyKey: `wise-block-${wiseBookingId}`,
          wiseRefCode: `WISE-${wiseBookingId.slice(0, 8)}`,
          expectedIdr: 20_000_000,
          paymentReconciliationStatus: 'PENDING',
          paymentStatus: 'AWAITING_WISE_TRANSFER',
        })
      })
      await expect(
        initiateDokuCheckoutCore({ bookingId: wiseBookingId }, actor, {
          dbClient,
          skipRateLimit: true,
        }),
      ).rejects.toBeInstanceOf(CheckoutConflictError)

      for (const state of [
        { rec: 'MATCHED' as const, status: 'SUCCESS' },
        { rec: 'MANUAL_REVIEW' as const, status: 'LATE_SUCCESS_AFTER_EXPIRED' },
        { rec: 'REJECTED' as const, status: 'EXPIRED' },
      ]) {
        const bId = await createBooking(1_000_000)
        await withTenantContext(
          dbClient,
          { actorRole: 'admin' },
          async (tx) => {
            await tx.insert(payments).values({
              bookingId: bId,
              provider: 'doku',
              paymentChannel: 'QRIS',
              gatewayReference: `DOKU-BLK-${bId}`,
              idempotencyKey: `doku-blk-${bId}`,
              expectedIdr: 1_000_000,
              paymentReconciliationStatus: state.rec,
              paymentStatus: state.status,
            })
          },
        )
        await expect(
          initiateDokuCheckoutCore({ bookingId: bId }, actor, {
            dbClient,
            skipRateLimit: true,
          }),
        ).rejects.toBeInstanceOf(CheckoutConflictError)
      }

      // REJECTED + FAILED allows new attempt with distinct gatewayReference
      const retryBookingId = await createBooking(1_000_000)
      const oldRef = `DOKU-OLD-FAILED-${retryBookingId}`
      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(payments).values({
          bookingId: retryBookingId,
          provider: 'doku',
          paymentChannel: 'QRIS',
          gatewayReference: oldRef,
          idempotencyKey: `doku-old-failed-${retryBookingId}`,
          expectedIdr: 1_000_000,
          paymentReconciliationStatus: 'REJECTED',
          paymentStatus: 'FAILED',
        })
      })
      const newRes = await initiateDokuCheckoutCore(
        { bookingId: retryBookingId },
        actor,
        {
          dbClient,
          skipRateLimit: true,
          gateway: {
            createHostedCheckout: async (gwInput) => ({
              checkoutUrl: 'https://sandbox.doku.com/checkout/after-failed',
              gatewayReference: gwInput.orderId,
              splitModeApplied: 'NONE',
            }),
            queryTransactionStatus: vi.fn(),
          },
        },
      )
      const allAttempts = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) =>
          tx
            .select()
            .from(payments)
            .where(eq(payments.bookingId, retryBookingId)),
      )
      expect(allAttempts).toHaveLength(2)
      const newAttempt = allAttempts.find((p) => p.id === newRes.paymentId)!
      expect(newAttempt.gatewayReference).not.toBe(oldRef)
    })

    it('serializes concurrent DOKU initiation without duplicate payment or credit reservation', async () => {
      const bookingId = await createBooking(3_000_000)
      const creditOrderId = await createUnredeemedCreditOrder()

      const gwPayloads: Array<{ orderId: string; idempotencyKey: string }> = []
      const gateway = {
        createHostedCheckout: async (gwInput: {
          orderId: string
          idempotencyKey: string
        }) => {
          gwPayloads.push({
            orderId: gwInput.orderId,
            idempotencyKey: gwInput.idempotencyKey,
          })
          await new Promise((r) => setTimeout(r, 30))
          return {
            checkoutUrl: 'https://sandbox.doku.com/checkout/concurrent-1',
            gatewayReference: gwInput.orderId,
            splitModeApplied: 'NONE' as const,
          }
        },
        queryTransactionStatus: vi.fn(),
      }

      const [r1, r2] = await Promise.all([
        initiateDokuCheckoutCore(
          { bookingId, applyItineraryOrderId: creditOrderId },
          actor,
          { dbClient, skipRateLimit: true, gateway },
        ),
        initiateDokuCheckoutCore(
          { bookingId, applyItineraryOrderId: creditOrderId },
          actor,
          { dbClient, skipRateLimit: true, gateway },
        ),
      ])

      expect(r1.paymentId).toBe(r2.paymentId)
      expect(gwPayloads.length).toBeGreaterThanOrEqual(1)
      for (const p of gwPayloads) {
        expect(p.orderId).toBe(gwPayloads[0]!.orderId)
        expect(p.idempotencyKey).toBe(gwPayloads[0]!.idempotencyKey)
      }

      const paymentRows = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) =>
          tx.select().from(payments).where(eq(payments.bookingId, bookingId)),
      )
      expect(paymentRows).toHaveLength(1)
    })

    it('performs idempotent compensation on definitive failure and restores credit and booking payable', async () => {
      const bookingId = await createBooking(3_000_000)
      const creditOrderId = await createUnredeemedCreditOrder()

      await expect(
        initiateDokuCheckoutCore(
          { bookingId, applyItineraryOrderId: creditOrderId },
          actor,
          {
            dbClient,
            skipRateLimit: true,
            gateway: {
              createHostedCheckout: vi.fn().mockRejectedValueOnce(
                new DokuCheckoutApiError({
                  status: 400,
                  responseBody: '{"error":{"code":"INVALID_REQUEST"}}',
                }),
              ),
              queryTransactionStatus: vi.fn(),
            },
          },
        ),
      ).rejects.toBeInstanceOf(DokuCheckoutApiError)

      const stateAfterFail = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) => {
          const p = (
            await tx
              .select()
              .from(payments)
              .where(eq(payments.bookingId, bookingId))
          ).at(0)!
          const b = (
            await tx.select().from(bookings).where(eq(bookings.id, bookingId))
          ).at(0)!
          const o = (
            await tx
              .select()
              .from(itineraryOrders)
              .where(eq(itineraryOrders.id, creditOrderId))
          ).at(0)!
          return { p, b, o }
        },
      )

      expect(stateAfterFail.p.paymentReconciliationStatus).toBe('REJECTED')
      expect(stateAfterFail.p.paymentStatus).toBe('FAILED')
      expect(stateAfterFail.b.pdfCreditAppliedIdr).toBe(0)
      expect(stateAfterFail.b.netPayableIdr).toBe(3_000_000)
      expect(stateAfterFail.o.creditStatus).toBe('UNREDEEMED')
      expect(stateAfterFail.o.creditedToBookingId).toBeNull()

      // Repeated compensation is a safe no-op
      const secondComp = await compensateDefinitiveDokuFailureCore(
        { paymentId: stateAfterFail.p.id, bookingId },
        { userId: travelerId },
        { dbClient },
      )
      expect(secondComp.compensated).toBe(false)
    })

    it('never compensates or releases credit after MATCHED or MANUAL_REVIEW (including concurrent webhook race)', async () => {
      for (const rec of ['MATCHED', 'MANUAL_REVIEW'] as const) {
        const bookingId = await createBooking(3_000_000)
        const creditOrderId = await createUnredeemedCreditOrder()
        const paymentId = randomUUID()

        await withTenantContext(
          dbClient,
          { actorRole: 'admin' },
          async (tx) => {
            await tx
              .update(itineraryOrders)
              .set({ creditStatus: 'RESERVED', creditedToBookingId: bookingId })
              .where(eq(itineraryOrders.id, creditOrderId))
            await tx
              .update(bookings)
              .set({
                pdfCreditAppliedIdr: 210_000,
                netPayableIdr: 2_790_000,
              })
              .where(eq(bookings.id, bookingId))
            await tx.insert(payments).values({
              id: paymentId,
              bookingId,
              provider: 'doku',
              paymentChannel: 'QRIS',
              gatewayReference: `DOKU-${paymentId}`,
              idempotencyKey: `doku-chk:${paymentId}`,
              expectedIdr: 2_790_000,
              paymentReconciliationStatus: rec,
              paymentStatus: rec === 'MATCHED' ? 'SUCCESS' : 'LATE_SUCCESS_AFTER_EXPIRED',
            })
          },
        )

        const comp = await compensateDefinitiveDokuFailureCore(
          { paymentId, bookingId },
          { userId: travelerId },
          { dbClient },
        )
        expect(comp.compensated).toBe(false)

        const check = await withTenantContext(
          dbClient,
          { actorRole: 'worker' },
          async (tx) => {
            const o = (
              await tx
                .select()
                .from(itineraryOrders)
                .where(eq(itineraryOrders.id, creditOrderId))
            ).at(0)!
            const b = (
              await tx.select().from(bookings).where(eq(bookings.id, bookingId))
            ).at(0)!
            return { o, b }
          },
        )
        expect(check.o.creditStatus).toBe('RESERVED')
        expect(check.b.pdfCreditAppliedIdr).toBe(210_000)
        expect(check.b.netPayableIdr).toBe(2_790_000)
      }
    })

    it('recovers duplicate invoice response without compensating and prevents webhook MATCHED from being overwritten by Transaction 2', async () => {
      const bookingId = await createBooking(1_000_000)

      // Duplicate invoice response with recovered URL
      const dupRes = await initiateDokuCheckoutCore({ bookingId }, actor, {
        dbClient,
        skipRateLimit: true,
        gateway: {
          createHostedCheckout: vi.fn().mockRejectedValueOnce(
            new DokuCheckoutApiError({
              status: 409,
              responseBody: '{"error":{"message":"Duplicate invoice"}}',
              isDuplicateInvoice: true,
              recoveredCheckoutUrl:
                'https://sandbox.doku.com/checkout/dup-recovered',
            }),
          ),
          queryTransactionStatus: vi.fn(),
        },
      })
      expect(dupRes.checkoutUrl).toBe(
        'https://sandbox.doku.com/checkout/dup-recovered',
      )

      // Webhook racing with Transaction 2 on a second booking
      const raceBookingId = await createBooking(1_000_000)
      const now = new Date('2026-12-02T10:00:00Z')

      await initiateDokuCheckoutCore({ bookingId: raceBookingId }, actor, {
        dbClient,
        skipRateLimit: true,
        gateway: {
          createHostedCheckout: async (gwInput) => {
            // While checkout response is still in flight, webhook arrives and locates the pre-persisted payment!
            const requestId = `req-race-${raceBookingId}`
            const rawBody = JSON.stringify({
              order: {
                invoice_number: gwInput.orderId,
                amount: 1_000_000,
                currency: 'IDR',
              },
              transaction: { status: 'SUCCESS' },
              channel: { id: 'QRIS' },
            })
            const ts = '2026-12-02T10:00:00Z'
            const sig = signDokuRequest({
              clientId: TEST_WEBHOOK_CONFIG.clientId,
              requestId,
              requestTimestamp: ts,
              requestTarget: '/api/webhooks/doku',
              rawBody,
              secretKey: TEST_WEBHOOK_CONFIG.secretKey,
            })
            const webhookRes = await handleDokuWebhookPost(
              new Request('https://example.test/api/webhooks/doku', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'client-id': TEST_WEBHOOK_CONFIG.clientId,
                  'request-id': requestId,
                  'request-timestamp': ts,
                  signature: sig,
                },
                body: rawBody,
              }),
              {
                dbClient,
                enqueueJob: async () => null,
                now,
                verifyWebhook: (input) =>
                  verifyDokuWebhook(input, {
                    config: TEST_WEBHOOK_CONFIG,
                    now,
                  }),
              },
            )
            // Booking has no inventory hold here so finalizer moves it to MANUAL_REVIEW (HOLD_NOT_FOUND)
            // Either MATCHED or MANUAL_REVIEW proves Transaction 2 must NOT overwrite it with INITIATED!
            expect(webhookRes.status).toBe(200)

            return {
              checkoutUrl: 'https://sandbox.doku.com/checkout/slow-response',
              gatewayReference: gwInput.orderId,
              splitModeApplied: 'NONE',
            }
          },
          queryTransactionStatus: vi.fn(),
        },
      })

      const finalPayment = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) =>
          (
            await tx
              .select()
              .from(payments)
              .where(eq(payments.bookingId, raceBookingId))
          ).at(0)!,
      )
      expect(finalPayment.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
      expect(finalPayment.paymentStatus).not.toBe('INITIATED')
    })

    it('enforces partial unique index on DOKU gateway_reference in PostgreSQL', async () => {
      const b1 = await createBooking(1_000_000)
      const b2 = await createBooking(1_000_000)
      const sharedRef = `DOKU-SHARED-${randomUUID()}`

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(payments).values({
          bookingId: b1,
          provider: 'doku',
          paymentChannel: 'QRIS',
          gatewayReference: sharedRef,
          idempotencyKey: `idem-1-${sharedRef}`,
          expectedIdr: 1_000_000,
          paymentReconciliationStatus: 'PENDING',
          paymentStatus: 'CREATING_SESSION',
        })
      })

      let err: unknown
      try {
        await withTenantContext(
          dbClient,
          { actorRole: 'admin' },
          async (tx) => {
            await tx.insert(payments).values({
              bookingId: b2,
              provider: 'doku',
              paymentChannel: 'QRIS',
              gatewayReference: sharedRef,
              idempotencyKey: `idem-2-${sharedRef}`,
              expectedIdr: 1_000_000,
              paymentReconciliationStatus: 'PENDING',
              paymentStatus: 'CREATING_SESSION',
            })
          },
        )
      } catch (e) {
        err = e
      }

      expect(getPgErrorCode(err)).toBe('23505')
      expect(getPgConstraint(err)).toBe(
        'payments_doku_gateway_reference_unique_idx',
      )
    })

    it('leaves no provider session on pre-call DB failure and leaves discoverable payment record on post-call DB failure', async () => {
      // 1. Pre-call DB failure (ineligible booking status) -> DOKU never called
      const draftBookingId = await createBooking(1_000_000)
      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx
          .update(bookings)
          .set({ bookingStatus: 'DRAFT' })
          .where(eq(bookings.id, draftBookingId))
      })
      const createHostedCheckout = vi.fn()
      await expect(
        initiateDokuCheckoutCore({ bookingId: draftBookingId }, actor, {
          dbClient,
          skipRateLimit: true,
          gateway: { createHostedCheckout, queryTransactionStatus: vi.fn() },
        }),
      ).rejects.toThrow()
      expect(createHostedCheckout).not.toHaveBeenCalled()

      // 2. Post-call DB failure (simulated by throwing in Transaction 2 proxy) -> Transaction 1 row survives
      const b2 = await createBooking(1_000_000)
      let txCount = 0
      const flakyDb = {
        transaction: async (
          fn: (tx: unknown) => Promise<unknown>,
          ...rest: unknown[]
        ) => {
          txCount += 1
          if (txCount === 2) {
            throw new Error('SIMULATED_TX2_DB_FAILURE')
          }
          return (
            dbClient as unknown as {
              transaction: (
                fn: (tx: unknown) => Promise<unknown>,
                ...rest: unknown[]
              ) => Promise<unknown>
            }
          ).transaction(fn, ...rest)
        },
      } as unknown as DbClient

      await expect(
        initiateDokuCheckoutCore({ bookingId: b2 }, actor, {
          dbClient: flakyDb,
          skipRateLimit: true,
          gateway: {
            createHostedCheckout: async (gwInput) => ({
              checkoutUrl: 'https://sandbox.doku.com/checkout/tx2-failed',
              gatewayReference: gwInput.orderId,
              splitModeApplied: 'NONE',
            }),
            queryTransactionStatus: vi.fn(),
          },
        }),
      ).rejects.toThrow('SIMULATED_TX2_DB_FAILURE')

      const survivingRows = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) =>
          tx.select().from(payments).where(eq(payments.bookingId, b2)),
      )
      expect(survivingRows).toHaveLength(1)
      expect(survivingRows[0]?.paymentStatus).toBe('CREATING_SESSION')
      expect(survivingRows[0]?.gatewayReference).toMatch(/^DOKU-/)
    })
  },
)
