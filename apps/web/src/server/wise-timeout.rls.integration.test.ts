import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  availabilitySchedules,
  bookingStatusAuditLogs,
  bookings,
  createDbPool,
  experiences,
  inventoryHoldSchedules,
  inventoryHolds,
  itineraryOrders,
  itineraryProducts,
  ledgerEntries,
  notificationsOutbox,
  organization,
  payments,
  provinces,
  rateLimitBuckets,
  regions,
  suppliers,
  user,
  withTenantContext,
  type DbClient,
} from '@encounter/db'
import * as schema from '@encounter/db/schema'
import { finalizeBookingPaymentTx } from '@encounter/domain/payments'
import { eq, inArray, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { handlePaymentTimeoutJob } from '../../../worker/src/jobs/payment-timeout'
import { initiateDokuCheckoutCore } from './doku-checkout.server'
import {
  CheckoutConflictError,
  CheckoutEligibilityError,
  initiateWise1pTransferCore,
} from './wise-checkout.server'

function ensureDatabaseUrlLoaded(): string | undefined {
  if (process.env.DATABASE_URL?.trim()) {
    return process.env.DATABASE_URL.trim()
  }
  const envLocalPath = path.resolve(
    import.meta.dirname,
    '../../../../.env.local',
  )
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
    const testPool = createDbPool(10, databaseUrl)
    await testPool.query('SELECT 1')
    pool = testPool
    pgAvailable = true
  } catch {
    pgAvailable = false
  }
}

describe.skipIf(!pgAvailable)(
  'PostgreSQL FORCE RLS Wise initiation & payment-timeout credit protection (app_runtime)',
  () => {
    const runTag = randomUUID().slice(0, 8)
    const travelerId = `test-traveler-p2543-${runTag}`
    const otherTravelerId = `test-other-p2543-${runTag}`
    const orgId = `test-org-p2543-${runTag}`
    const provinceId = randomUUID()
    const regionId = randomUUID()
    const hubId = randomUUID()
    const supplierId = randomUUID()
    const expId = randomUUID()
    const itineraryProductId = randomUUID()

    const createdBookingIds: string[] = []
    const createdScheduleIds: string[] = []
    const createdOrderIds: string[] = []

    const actor = {
      userId: travelerId,
      name: 'Traveler 2543',
      email: `traveler-2543-${runTag}@example.com`,
    }

    let dbClient!: DbClient

    function makeBookingRow(
      id: string,
      opts: {
        grossTotalIdr?: number
        netPayableIdr?: number
        pdfCreditAppliedIdr?: number
        operatorTier?: '1P' | '3P'
        bookingStatus?: typeof bookings.$inferInsert.bookingStatus
      } = {},
    ) {
      const gross = opts.grossTotalIdr ?? 20_000_000
      const credit = opts.pdfCreditAppliedIdr ?? 0
      const net = opts.netPayableIdr ?? gross - credit
      return {
        id,
        bookingCode: `ES-BK-2543-${id.slice(0, 8).toUpperCase()}`,
        userId: travelerId,
        experienceId: expId,
        supplierId,
        serviceStartDate: '2026-12-20',
        serviceEndDate: '2026-12-21',
        scheduledEndAt: new Date('2026-12-21T10:00:00Z'),
        operatorTier: opts.operatorTier ?? ('1P' as const),
        bookedPaxCount: 2,
        bookedUnitCount: 1,
        unitPriceIdr: Math.floor(gross / 2),
        grossTotalIdr: gross,
        pdfCreditAppliedIdr: credit,
        netPayableIdr: net,
        commissionRateBps: 0,
        platformCommissionIdr: 0,
        supplierNetIdr: gross,
        communityShareIdr: 0,
        cancelPolicySnapshotJson: {},
        productPolicyVersion: 1,
        bookingStatus: opts.bookingStatus ?? 'AWAITING_PAYMENT',
      }
    }

    async function seedBookingWithHoldAndCredit(opts: {
      withCredit?: boolean
      grossTotalIdr?: number
      pdfCreditAppliedIdr?: number
    }) {
      const bookingId = randomUUID()
      const scheduleId = randomUUID()
      const holdId = randomUUID()
      const orderId = opts.withCredit ? randomUUID() : null

      createdBookingIds.push(bookingId)
      createdScheduleIds.push(scheduleId)
      if (orderId) createdOrderIds.push(orderId)

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(availabilitySchedules).values({
          id: scheduleId,
          experienceId: expId,
          serviceDate: '2026-12-20',
          slotLabel: `slot-${scheduleId.slice(0, 6)}`,
          capacityBasis: 'PAX',
          totalCapacity: 10,
          committedCapacity: 2,
          scheduledStartAt: new Date('2026-12-20T08:00:00Z'),
          scheduledEndAt: new Date('2026-12-20T17:00:00Z'),
        })

        await tx.insert(bookings).values(
          makeBookingRow(bookingId, {
            grossTotalIdr: opts.grossTotalIdr ?? 20_000_000,
            pdfCreditAppliedIdr: opts.pdfCreditAppliedIdr ?? (opts.withCredit ? 100_000 : 0),
          }),
        )

        await tx.insert(inventoryHolds).values({
          id: holdId,
          bookingId,
          holdStatus: 'ACTIVE',
          expiresAt: new Date(Date.now() + 3600_000),
        })

        await tx.insert(inventoryHoldSchedules).values({
          holdId,
          scheduleId,
          quantity: 2,
        })

        if (orderId) {
          await tx.insert(itineraryOrders).values({
            id: orderId,
            userId: travelerId,
            itineraryProductId,
            orderStatus: 'PDF_READY',
            creditStatus: 'RESERVED',
            creditedToBookingId: bookingId,
          })
        }
      })

      return { bookingId, scheduleId, holdId, orderId }
    }

    beforeAll(async () => {
      if (!pool) return
      dbClient = drizzle(pool, { schema }) as unknown as DbClient

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(user).values([
          {
            id: travelerId,
            name: 'Traveler 2543',
            email: `traveler-2543-${runTag}@example.com`,
            role: 'traveler',
            emailVerified: true,
          },
          {
            id: otherTravelerId,
            name: 'Other 2543',
            email: `other-2543-${runTag}@example.com`,
            role: 'traveler',
            emailVerified: true,
          },
        ])

        await tx.insert(organization).values({
          id: orgId,
          name: `Org 2543 ${runTag}`,
          slug: `org-2543-${runTag}`,
        })

        await tx.insert(provinces).values({
          id: provinceId,
          slug: `prov-2543-${runTag}`,
          nameEn: `Prov 2543 ${runTag}`,
          nameId: `Prov 2543 ${runTag}`,
          expansionWave: 1,
          isBookable: true,
        })

        await tx.insert(regions).values({
          id: regionId,
          provinceId,
          slug: `reg-2543-${runTag}`,
          nameEn: `Reg 2543 ${runTag}`,
          nameId: `Reg 2543 ${runTag}`,
          adminType: 'kota',
          expansionWave: 1,
        })

        await tx.execute(
          sql`INSERT INTO public.transit_hubs (id, province_id, hub_type, code, name, geom, weather_zone_id, requires_h_minus_1)
              VALUES (${hubId}::uuid, ${provinceId}::uuid, 'airport', ${`H2543-${runTag}`}, 'Test Hub 2543', ST_GeogFromText('SRID=4326;POINT(100.3543 -0.9471)'), 'WIB-1', false)`,
        )

        await tx.insert(suppliers).values({
          id: supplierId,
          organizationId: orgId,
          displayName: `Supplier 2543 ${runTag}`,
          kybStatus: 'APPROVED',
          isActive: true,
          isUrgentApproved: false,
          bankAccountSettlementId: `bank-2543-${runTag}`,
        })

        await tx.insert(experiences).values({
          id: expId,
          supplierId,
          regionId,
          transitHubId: hubId,
          slug: `exp-2543-${runTag}`,
          category: 'guided-experience',
          titleEn: `Exp 2543 ${runTag}`,
          titleId: `Exp 2543 ${runTag}`,
          summaryId: 'Ringkasan',
          summaryEn: 'Summary',
          operatorTier: '1P',
          basePriceIdr: 10_000_000,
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
          slug: `itin-2543-${runTag}`,
          titleEn: `Itin 2543 ${runTag}`,
          titleId: `Itin 2543 ${runTag}`,
          summaryEn: 'Summary',
          summaryId: 'Ringkasan',
          priceIdr: 100_000,
        })
      })
    })

    afterAll(async () => {
      if (!pool) return
      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        if (createdOrderIds.length > 0) {
          await tx
            .delete(itineraryOrders)
            .where(inArray(itineraryOrders.id, createdOrderIds))
        }
        if (createdBookingIds.length > 0) {
          await tx
            .delete(payments)
            .where(inArray(payments.bookingId, createdBookingIds))
          await tx
            .delete(ledgerEntries)
            .where(inArray(ledgerEntries.bookingId, createdBookingIds))
          await tx
            .delete(notificationsOutbox)
            .where(inArray(notificationsOutbox.bookingId, createdBookingIds))
          await tx
            .delete(bookingStatusAuditLogs)
            .where(inArray(bookingStatusAuditLogs.bookingId, createdBookingIds))
          await tx
            .delete(inventoryHolds)
            .where(inArray(inventoryHolds.bookingId, createdBookingIds))
          await tx
            .delete(bookings)
            .where(inArray(bookings.id, createdBookingIds))
        }
        if (createdScheduleIds.length > 0) {
          await tx
            .delete(availabilitySchedules)
            .where(inArray(availabilitySchedules.id, createdScheduleIds))
        }
        await tx
          .delete(rateLimitBuckets)
          .where(sql`${rateLimitBuckets.bucketKey} LIKE ${`%${travelerId}%`}`)
        await tx
          .delete(itineraryProducts)
          .where(eq(itineraryProducts.id, itineraryProductId))
        await tx.delete(experiences).where(eq(experiences.id, expId))
        await tx.delete(suppliers).where(eq(suppliers.id, supplierId))
        await tx.execute(
          sql`DELETE FROM public.transit_hubs WHERE id = ${hubId}::uuid`,
        )
        await tx.delete(regions).where(eq(regions.id, regionId))
        await tx.delete(provinces).where(eq(provinces.id, provinceId))
        await tx.delete(organization).where(eq(organization.id, orgId))
        await tx
          .delete(user)
          .where(inArray(user.id, [travelerId, otherTravelerId]))
      })
      await pool.end()
    })

    it('records actual app_runtime user and RLS context', async () => {
      const ctx = await withTenantContext(
        dbClient,
        { actorRole: 'traveler', userId: travelerId },
        async (tx) => {
          const res = await tx.execute(sql`
            SELECT
              current_user AS current_user,
              current_setting('app.actor_role', true) AS actor_role,
              current_setting('app.current_user_id', true) AS current_user_id
          `)
          return res.rows[0] as {
            current_user: string
            actor_role: string
            current_user_id: string
          }
        },
      )

      console.log('[pg-wise-timeout-integration] role/rls:', ctx)
      expect(ctx.current_user).toBe('app_runtime')
      expect(ctx.actor_role).toBe('traveler')
      expect(ctx.current_user_id).toBe(travelerId)
    })

    it('enforces ownership, eligibility, Wise reuse, and blocks competing states under FORCE RLS', async () => {
      const bookingId = randomUUID()
      createdBookingIds.push(bookingId)

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(bookings).values(makeBookingRow(bookingId))
      })

      // Different user is rejected
      await expect(
        initiateWise1pTransferCore(
          { bookingId },
          { userId: otherTravelerId },
          { dbClient, skipRateLimit: true },
        ),
      ).rejects.toBeInstanceOf(CheckoutEligibilityError)

      // Eligible traveler initiates Wise transfer
      const t1 = new Date('2026-12-02T10:00:00.000Z')
      const first = await initiateWise1pTransferCore(
        { bookingId },
        { userId: travelerId },
        { dbClient, now: () => t1, skipRateLimit: true },
      )
      expect(first.payment.provider).toBe('wise')
      expect(first.payment.wiseRefCode).toMatch(/^ES-WISE-[A-Z0-9]+$/)

      // Reuse preserves exact wiseRefCode and wiseQuoteExpiresAt
      const t2 = new Date('2026-12-02T10:20:00.000Z')
      const second = await initiateWise1pTransferCore(
        { bookingId },
        { userId: travelerId },
        { dbClient, now: () => t2, skipRateLimit: true },
      )
      expect(second.payment.id).toBe(first.payment.id)
      expect(second.payment.wiseRefCode).toBe(first.payment.wiseRefCode)
      expect(second.payment.wiseQuoteExpiresAt?.toISOString()).toBe(
        first.payment.wiseQuoteExpiresAt?.toISOString(),
      )
    })

    it('serializes concurrent Wise requests and concurrent DOKU vs Wise initiation via partial unique index', async () => {
      const wiseDupBookingId = randomUUID()
      const raceDokuWiseBookingId = randomUUID()
      createdBookingIds.push(wiseDupBookingId, raceDokuWiseBookingId)

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(bookings).values([
          makeBookingRow(wiseDupBookingId),
          makeBookingRow(raceDokuWiseBookingId),
        ])
      })

      // Concurrent duplicate Wise requests
      const dupResults = await Promise.allSettled(
        Array.from({ length: 4 }, () =>
          initiateWise1pTransferCore(
            { bookingId: wiseDupBookingId },
            { userId: travelerId },
            { dbClient, skipRateLimit: true },
          ),
        ),
      )
      const dupFulfilled = dupResults.filter((r) => r.status === 'fulfilled')
      expect(dupFulfilled.length).toBeGreaterThanOrEqual(1)

      const wiseRows = await withTenantContext(
        dbClient,
        { actorRole: 'admin' },
        async (tx) =>
          tx
            .select()
            .from(payments)
            .where(eq(payments.bookingId, wiseDupBookingId)),
      )
      expect(wiseRows).toHaveLength(1)

      // Concurrent DOKU vs Wise initiation
      const [dokuRes, wiseRes] = await Promise.allSettled([
        initiateDokuCheckoutCore(
          { bookingId: raceDokuWiseBookingId },
          actor,
          {
            dbClient,
            skipRateLimit: true,
            gateway: {
              createHostedCheckout: async () => ({
                checkoutUrl: 'https://sandbox.doku.com/pay/race',
                gatewayReference: 'DOKU-RACE-TEST',
                splitModeApplied: 'NONE' as const,
              }),
              queryTransactionStatus: async () => ({
                gatewayReference: 'X',
                paymentStatus: 'PENDING',
                amountIdr: 0n,
                splitSettlementStatus: 'NOT_APPLICABLE',
              }),
            },
          },
        ),
        initiateWise1pTransferCore(
          { bookingId: raceDokuWiseBookingId },
          { userId: travelerId },
          { dbClient, skipRateLimit: true },
        ),
      ])

      const successes = [dokuRes, wiseRes].filter(
        (r) => r.status === 'fulfilled',
      )
      const failures = [dokuRes, wiseRes].filter(
        (r) => r.status === 'rejected',
      )
      expect(successes).toHaveLength(1)
      expect(failures).toHaveLength(1)
      expect((failures[0] as PromiseRejectedResult).reason).toBeInstanceOf(
        CheckoutConflictError,
      )

      const raceRows = await withTenantContext(
        dbClient,
        { actorRole: 'admin' },
        async (tx) =>
          tx
            .select()
            .from(payments)
            .where(eq(payments.bookingId, raceDokuWiseBookingId)),
      )
      expect(raceRows).toHaveLength(1)
    })

    it('enforces PostgreSQL checkout rate limit for Wise initiation', async () => {
      const bookingId = randomUUID()
      createdBookingIds.push(bookingId)

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(bookings).values(makeBookingRow(bookingId))
      })

      for (let i = 0; i < 3; i += 1) {
        const res = await initiateWise1pTransferCore(
          { bookingId },
          { userId: travelerId },
          { dbClient },
        )
        expect(res.payment.provider).toBe('wise')
      }

      await expect(
        initiateWise1pTransferCore(
          { bookingId },
          { userId: travelerId },
          { dbClient },
        ),
      ).rejects.toThrow('Too many checkout attempts')
    })

    it('protects itinerary credit on timeout for MATCHED and MANUAL_REVIEW (IDR & non-IDR), while expiring ordinary unpaid bookings', async () => {
      const ordinary = await seedBookingWithHoldAndCredit({ withCredit: true })
      const matched = await seedBookingWithHoldAndCredit({ withCredit: true })
      const mrIdr = await seedBookingWithHoldAndCredit({ withCredit: true })
      const mrNonIdr = await seedBookingWithHoldAndCredit({ withCredit: true })

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(payments).values([
          {
            id: randomUUID(),
            bookingId: matched.bookingId,
            provider: 'doku',
            paymentChannel: 'DOKU_VA',
            gatewayReference: `DOKU-M-${runTag}`,
            idempotencyKey: `key-m-${runTag}`,
            expectedIdr: 19_900_000,
            actualReceivedIdr: 19_900_000,
            paymentReconciliationStatus: 'MATCHED',
            paymentStatus: 'SUCCESS',
            paidAt: new Date(),
          },
          {
            id: randomUUID(),
            bookingId: mrIdr.bookingId,
            provider: 'doku',
            paymentChannel: 'DOKU_VA',
            gatewayReference: `DOKU-MR1-${runTag}`,
            idempotencyKey: `key-mr1-${runTag}`,
            expectedIdr: 19_900_000,
            actualReceivedIdr: 19_500_000,
            paymentReconciliationStatus: 'MANUAL_REVIEW',
            paymentStatus: 'MANUAL_REVIEW_AMOUNT_MISMATCH',
            paidAt: new Date(),
          },
          {
            id: randomUUID(),
            bookingId: mrNonIdr.bookingId,
            provider: 'doku',
            paymentChannel: 'DOKU_VA',
            gatewayReference: `DOKU-MR2-${runTag}`,
            idempotencyKey: `key-mr2-${runTag}`,
            expectedIdr: 19_900_000,
            actualReceivedIdr: null,
            paymentReconciliationStatus: 'MANUAL_REVIEW',
            paymentStatus: 'MANUAL_REVIEW_CURRENCY_MISMATCH',
            paidAt: new Date(),
          },
        ])
      })

      // Ordinary unpaid booking expires and releases hold + credit; duplicate run is idempotent
      await handlePaymentTimeoutJob(dbClient, { bookingId: ordinary.bookingId })
      await handlePaymentTimeoutJob(dbClient, { bookingId: ordinary.bookingId })

      await handlePaymentTimeoutJob(dbClient, { bookingId: matched.bookingId })
      await handlePaymentTimeoutJob(dbClient, { bookingId: mrIdr.bookingId })
      await handlePaymentTimeoutJob(dbClient, { bookingId: mrNonIdr.bookingId })

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        const [bOrd] = await tx
          .select()
          .from(bookings)
          .where(eq(bookings.id, ordinary.bookingId))
        const [oOrd] = await tx
          .select()
          .from(itineraryOrders)
          .where(eq(itineraryOrders.id, ordinary.orderId!))
        const [hOrd] = await tx
          .select()
          .from(inventoryHolds)
          .where(eq(inventoryHolds.id, ordinary.holdId))
        expect(bOrd?.bookingStatus).toBe('EXPIRED')
        expect(hOrd?.holdStatus).toBe('RELEASED')
        expect(oOrd?.creditStatus).toBe('UNREDEEMED')
        expect(oOrd?.creditedToBookingId).toBeNull()

        const [bMatch] = await tx
          .select()
          .from(bookings)
          .where(eq(bookings.id, matched.bookingId))
        const [oMatch] = await tx
          .select()
          .from(itineraryOrders)
          .where(eq(itineraryOrders.id, matched.orderId!))
        expect(bMatch?.bookingStatus).toBe('AWAITING_PAYMENT')
        expect(oMatch?.creditStatus).toBe('RESERVED')
        expect(oMatch?.creditedToBookingId).toBe(matched.bookingId)

        const [oMrIdr] = await tx
          .select()
          .from(itineraryOrders)
          .where(eq(itineraryOrders.id, mrIdr.orderId!))
        const [pMrIdr] = await tx
          .select()
          .from(payments)
          .where(eq(payments.bookingId, mrIdr.bookingId))
        expect(oMrIdr?.creditStatus).toBe('RESERVED')
        expect(oMrIdr?.creditedToBookingId).toBe(mrIdr.bookingId)
        expect(pMrIdr?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
        expect(pMrIdr?.actualReceivedIdr).toBe(19_500_000)

        const [oMrNonIdr] = await tx
          .select()
          .from(itineraryOrders)
          .where(eq(itineraryOrders.id, mrNonIdr.orderId!))
        const [pMrNonIdr] = await tx
          .select()
          .from(payments)
          .where(eq(payments.bookingId, mrNonIdr.bookingId))
        expect(oMrNonIdr?.creditStatus).toBe('RESERVED')
        expect(oMrNonIdr?.creditedToBookingId).toBe(mrNonIdr.bookingId)
        expect(pMrNonIdr?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
        expect(pMrNonIdr?.actualReceivedIdr).toBeNull()
      })
    })

    it('handles finalizer vs timeout race and Wise initiation vs timeout race without deadlock', async () => {
      const finRace = await seedBookingWithHoldAndCredit({ withCredit: true })
      const finPayId = randomUUID()
      const finRef = `ES-WISE-FINRACE${runTag.toUpperCase()}`

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(payments).values({
          id: finPayId,
          bookingId: finRace.bookingId,
          provider: 'wise',
          paymentChannel: 'WISE_IDR_BANK_TRANSFER',
          idempotencyKey: `wise-init:${finPayId}`,
          wiseRefCode: finRef,
          expectedIdr: 19_900_000,
          paymentReconciliationStatus: 'PENDING',
          paymentStatus: 'AWAITING_WISE_TRANSFER',
        })
      })

      await Promise.all([
        handlePaymentTimeoutJob(dbClient, { bookingId: finRace.bookingId }),
        withTenantContext(dbClient, { actorRole: 'worker' }, (tx) =>
          finalizeBookingPaymentTx(
            tx,
            {
              paymentId: finPayId,
              expectedBookingId: finRace.bookingId,
              expectedProvider: 'wise',
              verifiedAmountIdr: 19_900_000,
              currency: 'IDR',
              providerReference: finRef,
              actorUserId: null,
              actorRole: 'worker',
            },
            { enqueueJob: async () => null },
          ),
        ),
      ])

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        const [b] = await tx
          .select()
          .from(bookings)
          .where(eq(bookings.id, finRace.bookingId))
        const [p] = await tx
          .select()
          .from(payments)
          .where(eq(payments.id, finPayId))
        const [o] = await tx
          .select()
          .from(itineraryOrders)
          .where(eq(itineraryOrders.id, finRace.orderId!))

        if (b?.bookingStatus === 'BOOKING_CONFIRMED') {
          expect(p?.paymentReconciliationStatus).toBe('MATCHED')
          expect(o?.creditStatus).toBe('REDEEMED')
        } else {
          expect(b?.bookingStatus).toBe('EXPIRED')
          expect(p?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
        }
      })

      // Wise initiation racing with timeout
      const initRace = await seedBookingWithHoldAndCredit({ withCredit: false })
      await Promise.allSettled([
        handlePaymentTimeoutJob(dbClient, { bookingId: initRace.bookingId }),
        initiateWise1pTransferCore(
          { bookingId: initRace.bookingId },
          { userId: travelerId },
          { dbClient, skipRateLimit: true },
        ),
      ])

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        const [b] = await tx
          .select()
          .from(bookings)
          .where(eq(bookings.id, initRace.bookingId))
        const pRows = await tx
          .select()
          .from(payments)
          .where(eq(payments.bookingId, initRace.bookingId))

        expect(b?.bookingStatus).toBe('EXPIRED')
        expect(pRows.length).toBeLessThanOrEqual(1)
      })
    })
  },
)
