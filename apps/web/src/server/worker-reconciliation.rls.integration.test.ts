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
  regions,
  suppliers,
  user,
  withTenantContext,
} from '@encounter/db'
import * as schema from '@encounter/db/schema'
import { signDokuRequest, verifyDokuWebhook } from '@encounter/integrations/doku'
import { WiseAnchorIngestor } from '@encounter/integrations/wise'
import { eq, inArray, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { handleDokuReconcileJob } from '../../../worker/src/jobs/doku-reconcile'
import { handlePaymentTimeoutJob } from '../../../worker/src/jobs/payment-timeout'
import { handleWisePollMutationsJob } from '../../../worker/src/jobs/wise-reconcile'
import { handleDokuWebhookPost } from './doku-webhook.server'

function ensureDatabaseUrlLoaded(): string | undefined {
  if (process.env.DATABASE_URL?.trim()) {
    return process.env.DATABASE_URL.trim()
  }
  const envLocalPath = path.resolve(import.meta.dirname, '../../../../.env.local')
  if (fs.existsSync(envLocalPath) && typeof process.loadEnvFile === 'function') {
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

const TEST_CLIENT_ID = 'BRN-PG-WORKER-TEST'
const TEST_SECRET = 'SK-PG-WORKER-SECRET'

describe.skipIf(!pgAvailable)(
  'PostgreSQL FORCE RLS DOKU & Wise background worker reconciliation integration',
  () => {
    const runTag = randomUUID().slice(0, 8)
    const travelerId = `test-wr-traveler-${runTag}`
    const orgId = `test-wr-org-${runTag}`

    const provinceId = randomUUID()
    const regionId = randomUUID()
    const hubId = randomUUID()
    const supplierId = randomUUID()
    const expId = randomUUID()

    const schedDokuSuccess = randomUUID()
    const schedRaceWebhook = randomUUID()
    const schedRaceTimeout = randomUUID()
    const schedDupWorkers = randomUUID()
    const schedManualReview = randomUUID()
    const schedRollback = randomUUID()
    const schedWiseSuccess = randomUUID()
    const schedWiseEmpty = randomUUID()

    const bookingDokuSuccessId = randomUUID()
    const bookingRaceWebhookId = randomUUID()
    const bookingRaceTimeoutId = randomUUID()
    const bookingDupWorkersId = randomUUID()
    const bookingManualReviewId = randomUUID()
    const bookingRollbackId = randomUUID()
    const bookingWiseSuccessId = randomUUID()
    const bookingWiseEmptyId = randomUUID()

    const allBookingIds = [
      bookingDokuSuccessId,
      bookingRaceWebhookId,
      bookingRaceTimeoutId,
      bookingDupWorkersId,
      bookingManualReviewId,
      bookingRollbackId,
      bookingWiseSuccessId,
      bookingWiseEmptyId,
    ]

    const allScheduleIds = [
      schedDokuSuccess,
      schedRaceWebhook,
      schedRaceTimeout,
      schedDupWorkers,
      schedManualReview,
      schedRollback,
      schedWiseSuccess,
      schedWiseEmpty,
    ]

    const noopEnqueueJob = async () => null

    function getRuntimeDb() {
      if (!pool) {
        throw new Error('PostgreSQL test pool is not initialized')
      }
      return drizzle({ client: pool, schema })
    }

    function makeBookingRow(
      id: string,
      bookingStatus: 'AWAITING_PAYMENT' | 'EXPIRED' = 'AWAITING_PAYMENT',
    ) {
      return {
        id,
        bookingCode: `ES-WR-${id.slice(0, 8).toUpperCase()}`,
        userId: travelerId,
        experienceId: expId,
        supplierId,
        serviceStartDate: '2026-12-20',
        serviceEndDate: '2026-12-21',
        scheduledEndAt: new Date('2026-12-21T10:00:00Z'),
        operatorTier: '1P' as const,
        bookedPaxCount: 2,
        bookedUnitCount: 1,
        unitPriceIdr: 500_000,
        grossTotalIdr: 1_000_000,
        pdfCreditAppliedIdr: 0,
        netPayableIdr: 1_000_000,
        commissionRateBps: 0,
        platformCommissionIdr: 0,
        supplierNetIdr: 0,
        communityShareIdr: 0,
        assumedMdrCeilingIdr: 0,
        affiliateCommissionIdr: 0,
        cancelPolicySnapshotJson: { policy: 'standard' },
        productPolicyVersion: 1,
        bookingStatus,
      }
    }

    function buildSignedWebhookReq(
      orderId: string,
      requestId: string,
      amount = 1_000_000,
    ) {
      const requestTimestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
      const rawBody = JSON.stringify({
        order: {
          invoice_number: orderId,
          amount,
          currency: 'IDR',
        },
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

    beforeAll(async () => {
      const dbClient = getRuntimeDb()
      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(user).values({
          id: travelerId,
          name: 'WR Traveler',
          email: `wr-traveler-${runTag}@example.test`,
          emailVerified: true,
          role: 'traveler',
        })

        await tx.insert(organization).values({
          id: orgId,
          name: `WR Org ${runTag}`,
          slug: `wr-org-${runTag}`,
        })

        await tx.insert(provinces).values({
          id: provinceId,
          slug: `wr-prov-${runTag}`,
          nameId: 'Provinsi WR',
          nameEn: 'WR Province',
          expansionWave: 1,
          isBookable: true,
        })

        await tx.insert(regions).values({
          id: regionId,
          provinceId,
          slug: `wr-region-${runTag}`,
          nameId: 'Kabupaten WR',
          nameEn: 'WR Region',
          adminType: 'kabupaten',
          expansionWave: 1,
        })

        await tx.execute(
          sql`INSERT INTO public.transit_hubs (id, province_id, hub_type, code, name, geom, weather_zone_id, requires_h_minus_1)
              VALUES (${hubId}::uuid, ${provinceId}::uuid, 'airport', ${`WRH-${runTag}`}, 'WR Hub', ST_GeogFromText('SRID=4326;POINT(100.3543 -0.9471)'), 'WIB-1', false)`,
        )

        await tx.insert(suppliers).values({
          id: supplierId,
          organizationId: orgId,
          displayName: `WR Supplier ${runTag}`,
          kybStatus: 'APPROVED',
          isActive: true,
          isUrgentApproved: false,
          bankAccountSettlementId: 'bank-wr-1',
        })

        await tx.insert(experiences).values({
          id: expId,
          supplierId,
          regionId,
          transitHubId: hubId,
          slug: `wr-exp-${runTag}`,
          category: 'guided-experience',
          titleId: 'Uji WR',
          titleEn: 'WR Test Experience',
          summaryId: 'Ringkasan',
          summaryEn: 'Summary',
          operatorTier: '1P',
          basePriceIdr: 500_000,
          inventoryMode: 'PER_PAX',
          capacityBasis: 'PAX',
          minimumAdvanceHours: 24,
          supportsUrgentSla: false,
          defaultActivityEndTimeWib: '17:00:00',
          status: 'active',
        })

        await tx.insert(availabilitySchedules).values(
          allScheduleIds.map((id, idx) => ({
            id,
            experienceId: expId,
            serviceDate: '2026-12-20',
            slotLabel: `slot-${idx + 1}`,
            capacityBasis: 'PAX' as const,
            totalCapacity: 10,
            committedCapacity: 0,
            scheduledStartAt: new Date('2026-12-20T08:00:00Z'),
            scheduledEndAt: new Date('2026-12-20T17:00:00Z'),
          })),
        )

        await tx.insert(bookings).values([
          makeBookingRow(bookingDokuSuccessId),
          makeBookingRow(bookingRaceWebhookId),
          makeBookingRow(bookingRaceTimeoutId),
          makeBookingRow(bookingDupWorkersId),
          makeBookingRow(bookingManualReviewId, 'EXPIRED'),
          makeBookingRow(bookingRollbackId),
          makeBookingRow(bookingWiseSuccessId),
          makeBookingRow(bookingWiseEmptyId),
        ])

        const holdConfigs: Array<{
          bookingId: string
          scheduleId: string
          holdStatus: 'ACTIVE' | 'RELEASED'
        }> = [
          {
            bookingId: bookingDokuSuccessId,
            scheduleId: schedDokuSuccess,
            holdStatus: 'ACTIVE',
          },
          {
            bookingId: bookingRaceWebhookId,
            scheduleId: schedRaceWebhook,
            holdStatus: 'ACTIVE',
          },
          {
            bookingId: bookingRaceTimeoutId,
            scheduleId: schedRaceTimeout,
            holdStatus: 'ACTIVE',
          },
          {
            bookingId: bookingDupWorkersId,
            scheduleId: schedDupWorkers,
            holdStatus: 'ACTIVE',
          },
          {
            bookingId: bookingManualReviewId,
            scheduleId: schedManualReview,
            holdStatus: 'RELEASED',
          },
          {
            bookingId: bookingRollbackId,
            scheduleId: schedRollback,
            holdStatus: 'ACTIVE',
          },
          {
            bookingId: bookingWiseSuccessId,
            scheduleId: schedWiseSuccess,
            holdStatus: 'ACTIVE',
          },
          {
            bookingId: bookingWiseEmptyId,
            scheduleId: schedWiseEmpty,
            holdStatus: 'ACTIVE',
          },
        ]

        const futureExp = new Date(Date.now() + 60 * 60_000)
        for (const cfg of holdConfigs) {
          const holdId = randomUUID()
          await tx.insert(inventoryHolds).values({
            id: holdId,
            bookingId: cfg.bookingId,
            holdStatus: cfg.holdStatus,
            expiresAt: futureExp,
            releasedAt: cfg.holdStatus === 'RELEASED' ? new Date() : null,
          })
          await tx.insert(inventoryHoldSchedules).values({
            holdId,
            scheduleId: cfg.scheduleId,
            quantity: 2,
          })
        }

        await tx.insert(payments).values([
          {
            bookingId: bookingDokuSuccessId,
            provider: 'doku',
            paymentChannel: 'QRIS',
            gatewayReference: `WR-DOKU-OK-${runTag}`,
            idempotencyKey: `idem-wr-ok-${runTag}`,
            expectedIdr: 1_000_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'PENDING',
          },
          {
            bookingId: bookingRaceWebhookId,
            provider: 'doku',
            paymentChannel: 'QRIS',
            gatewayReference: `WR-DOKU-WH-${runTag}`,
            idempotencyKey: `idem-wr-wh-${runTag}`,
            expectedIdr: 1_000_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'PENDING',
          },
          {
            bookingId: bookingRaceTimeoutId,
            provider: 'doku',
            paymentChannel: 'QRIS',
            gatewayReference: `WR-DOKU-TO-${runTag}`,
            idempotencyKey: `idem-wr-to-${runTag}`,
            expectedIdr: 1_000_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'PENDING',
          },
          {
            bookingId: bookingDupWorkersId,
            provider: 'doku',
            paymentChannel: 'QRIS',
            gatewayReference: `WR-DOKU-DUP-${runTag}`,
            idempotencyKey: `idem-wr-dup-${runTag}`,
            expectedIdr: 1_000_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'PENDING',
          },
          {
            bookingId: bookingManualReviewId,
            provider: 'doku',
            paymentChannel: 'QRIS',
            gatewayReference: `WR-DOKU-MR-${runTag}`,
            idempotencyKey: `idem-wr-mr-${runTag}`,
            expectedIdr: 1_000_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'PENDING',
          },
          {
            bookingId: bookingRollbackId,
            provider: 'doku',
            paymentChannel: 'QRIS',
            gatewayReference: `WR-DOKU-RB-${runTag}`,
            idempotencyKey: `idem-wr-rb-${runTag}`,
            expectedIdr: 1_000_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'PENDING',
          },
          {
            bookingId: bookingWiseSuccessId,
            provider: 'wise',
            paymentChannel: 'WISE_IDR_BANK',
            idempotencyKey: `idem-wr-wise-ok-${runTag}`,
            wiseRefCode: `ES-WISE-OK${runTag.toUpperCase()}`,
            expectedIdr: 1_000_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'PENDING',
          },
          {
            bookingId: bookingWiseEmptyId,
            provider: 'wise',
            paymentChannel: 'WISE_IDR_BANK',
            idempotencyKey: `idem-wr-wise-empty-${runTag}`,
            wiseRefCode: `ES-WISE-EM${runTag.toUpperCase()}`,
            expectedIdr: 1_000_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'PENDING',
          },
        ])
      })
    })

    afterAll(async () => {
      if (!pool) return
      const dbClient = getRuntimeDb()
      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx
          .delete(ledgerEntries)
          .where(inArray(ledgerEntries.bookingId, allBookingIds))
        await tx
          .delete(notificationsOutbox)
          .where(inArray(notificationsOutbox.bookingId, allBookingIds))
        await tx
          .delete(bookingStatusAuditLogs)
          .where(inArray(bookingStatusAuditLogs.bookingId, allBookingIds))
        await tx
          .delete(payments)
          .where(inArray(payments.bookingId, allBookingIds))
        await tx
          .delete(inventoryHolds)
          .where(inArray(inventoryHolds.bookingId, allBookingIds))
        await tx.delete(bookings).where(inArray(bookings.id, allBookingIds))
        await tx
          .delete(availabilitySchedules)
          .where(eq(availabilitySchedules.experienceId, expId))
        await tx.delete(experiences).where(eq(experiences.id, expId))
        await tx.delete(suppliers).where(eq(suppliers.id, supplierId))
        await tx.execute(
          sql`DELETE FROM public.transit_hubs WHERE id = ${hubId}::uuid`,
        )
        await tx.delete(regions).where(eq(regions.id, regionId))
        await tx.delete(provinces).where(eq(provinces.id, provinceId))
        await tx.delete(organization).where(eq(organization.id, orgId))
        await tx.delete(user).where(eq(user.id, travelerId))
      })
      await pool.end()
    })

    it('1. records the actual PostgreSQL role and FORCE RLS worker context', async () => {
      const dbClient = getRuntimeDb()
      const ctx = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) => {
          const res = await tx.execute(
            sql`SELECT current_user AS current_user, current_setting('app.actor_role', true) AS actor_role`,
          )
          return res.rows.at(0) as { current_user: string; actor_role: string }
        },
      )
      console.info('[pg-worker-integration] role/rls:', ctx)
      expect(ctx.actor_role).toBe('worker')
    })

    it('2. DOKU worker success calls shared finalizer and commits inventory under worker RLS', async () => {
      const dbClient = getRuntimeDb()
      const targetRef = `WR-DOKU-OK-${runTag}`

      await handleDokuReconcileJob(dbClient, {
        queryTransactionStatus: async (ref) =>
          ref === targetRef
            ? {
                gatewayReference: ref,
                paymentStatus: 'SUCCESS',
                amountIdr: 1_000_000n,
                currency: 'IDR',
                paymentChannel: 'QRIS',
                splitSettlementStatus: 'APPLIED',
              }
            : {
                gatewayReference: ref,
                paymentStatus: 'PENDING',
                amountIdr: 0n,
                splitSettlementStatus: 'NOT_APPLICABLE',
              },
        enqueueJob: noopEnqueueJob,
      })

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        const [booking] = await tx
          .select()
          .from(bookings)
          .where(eq(bookings.id, bookingDokuSuccessId))
        const [payment] = await tx
          .select()
          .from(payments)
          .where(eq(payments.bookingId, bookingDokuSuccessId))
        const [hold] = await tx
          .select()
          .from(inventoryHolds)
          .where(eq(inventoryHolds.bookingId, bookingDokuSuccessId))
        const [sched] = await tx
          .select()
          .from(availabilitySchedules)
          .where(eq(availabilitySchedules.id, schedDokuSuccess))
        const audits = await tx
          .select()
          .from(bookingStatusAuditLogs)
          .where(eq(bookingStatusAuditLogs.bookingId, bookingDokuSuccessId))
        const ledgers = await tx
          .select()
          .from(ledgerEntries)
          .where(eq(ledgerEntries.bookingId, bookingDokuSuccessId))

        expect(booking?.bookingStatus).toBe('BOOKING_CONFIRMED')
        expect(booking?.webVoucherCode).toBeTruthy()
        expect(payment?.paymentReconciliationStatus).toBe('MATCHED')
        expect(hold?.holdStatus).toBe('COMMITTED')
        expect(sched?.committedCapacity).toBe(2)
        expect(audits).toHaveLength(1)
        expect(ledgers.some((l) => l.accountCode === 'CASH_DOKU_CLEARING')).toBe(
          true,
        )
      })
    })

    it('3. DOKU worker racing with webhook produces only one settlement', async () => {
      const dbClient = getRuntimeDb()
      const targetRef = `WR-DOKU-WH-${runTag}`

      await Promise.all([
        handleDokuReconcileJob(dbClient, {
          queryTransactionStatus: async (ref) =>
            ref === targetRef
              ? {
                  gatewayReference: ref,
                  paymentStatus: 'SUCCESS',
                  amountIdr: 1_000_000n,
                  currency: 'IDR',
                  splitSettlementStatus: 'NOT_APPLICABLE',
                }
              : {
                  gatewayReference: ref,
                  paymentStatus: 'PENDING',
                  amountIdr: 0n,
                  splitSettlementStatus: 'NOT_APPLICABLE',
                },
          enqueueJob: noopEnqueueJob,
        }),
        handleDokuWebhookPost(
          buildSignedWebhookReq(targetRef, `req-wr-race-${runTag}`),
          {
            dbClient,
            enqueueJob: noopEnqueueJob,
            verifyWebhook: (input) =>
              verifyDokuWebhook(input, {
                config: {
                  clientId: TEST_CLIENT_ID,
                  secretKey: TEST_SECRET,
                  baseUrl: 'https://api-sandbox.doku.com',
                },
              }),
          },
        ),
      ])

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        const [sched] = await tx
          .select()
          .from(availabilitySchedules)
          .where(eq(availabilitySchedules.id, schedRaceWebhook))
        const audits = await tx
          .select()
          .from(bookingStatusAuditLogs)
          .where(eq(bookingStatusAuditLogs.bookingId, bookingRaceWebhookId))
        const outboxes = await tx
          .select()
          .from(notificationsOutbox)
          .where(eq(notificationsOutbox.bookingId, bookingRaceWebhookId))

        expect(sched?.committedCapacity).toBe(2)
        expect(audits).toHaveLength(1)
        expect(outboxes).toHaveLength(1)
      })
    })

    it('4. DOKU worker racing with payment timeout cannot confirm an expired booking', async () => {
      const dbClient = getRuntimeDb()
      const targetRef = `WR-DOKU-TO-${runTag}`

      await Promise.all([
        handlePaymentTimeoutJob(dbClient, { bookingId: bookingRaceTimeoutId }),
        handleDokuReconcileJob(dbClient, {
          queryTransactionStatus: async (ref) =>
            ref === targetRef
              ? {
                  gatewayReference: ref,
                  paymentStatus: 'SUCCESS',
                  amountIdr: 1_000_000n,
                  currency: 'IDR',
                  splitSettlementStatus: 'NOT_APPLICABLE',
                }
              : {
                  gatewayReference: ref,
                  paymentStatus: 'PENDING',
                  amountIdr: 0n,
                  splitSettlementStatus: 'NOT_APPLICABLE',
                },
          enqueueJob: noopEnqueueJob,
        }),
      ])

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        const [booking] = await tx
          .select()
          .from(bookings)
          .where(eq(bookings.id, bookingRaceTimeoutId))
        const [payment] = await tx
          .select()
          .from(payments)
          .where(eq(payments.bookingId, bookingRaceTimeoutId))
        const [sched] = await tx
          .select()
          .from(availabilitySchedules)
          .where(eq(availabilitySchedules.id, schedRaceTimeout))

        if (booking?.bookingStatus === 'EXPIRED') {
          expect(payment?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
          expect(sched?.committedCapacity).toBe(0)
        } else {
          expect(booking?.bookingStatus).toBe('BOOKING_CONFIRMED')
          expect(payment?.paymentReconciliationStatus).toBe('MATCHED')
          expect(sched?.committedCapacity).toBe(2)
        }
      })
    })

    it('5. concurrent duplicate DOKU worker runs create one finalization only', async () => {
      const dbClient = getRuntimeDb()
      const targetRef = `WR-DOKU-DUP-${runTag}`

      const runOnce = () =>
        handleDokuReconcileJob(dbClient, {
          queryTransactionStatus: async (ref) =>
            ref === targetRef
              ? {
                  gatewayReference: ref,
                  paymentStatus: 'SUCCESS',
                  amountIdr: 1_000_000n,
                  currency: 'IDR',
                  splitSettlementStatus: 'NOT_APPLICABLE',
                }
              : {
                  gatewayReference: ref,
                  paymentStatus: 'PENDING',
                  amountIdr: 0n,
                  splitSettlementStatus: 'NOT_APPLICABLE',
                },
          enqueueJob: noopEnqueueJob,
        })

      await Promise.all([runOnce(), runOnce()])

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        const [sched] = await tx
          .select()
          .from(availabilitySchedules)
          .where(eq(availabilitySchedules.id, schedDupWorkers))
        const audits = await tx
          .select()
          .from(bookingStatusAuditLogs)
          .where(eq(bookingStatusAuditLogs.bookingId, bookingDupWorkersId))
        expect(sched?.committedCapacity).toBe(2)
        expect(audits).toHaveLength(1)
      })
    })

    it('6. durable MANUAL_REVIEW outcome commits without partial success side effects', async () => {
      const dbClient = getRuntimeDb()
      const targetRef = `WR-DOKU-MR-${runTag}`

      await handleDokuReconcileJob(dbClient, {
        queryTransactionStatus: async (ref) =>
          ref === targetRef
            ? {
                gatewayReference: ref,
                paymentStatus: 'SUCCESS',
                amountIdr: 1_000_000n,
                currency: 'IDR',
                splitSettlementStatus: 'NOT_APPLICABLE',
              }
            : {
                gatewayReference: ref,
                paymentStatus: 'PENDING',
                amountIdr: 0n,
                splitSettlementStatus: 'NOT_APPLICABLE',
              },
        enqueueJob: noopEnqueueJob,
      })

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        const [payment] = await tx
          .select()
          .from(payments)
          .where(eq(payments.bookingId, bookingManualReviewId))
        const [booking] = await tx
          .select()
          .from(bookings)
          .where(eq(bookings.id, bookingManualReviewId))
        const [sched] = await tx
          .select()
          .from(availabilitySchedules)
          .where(eq(availabilitySchedules.id, schedManualReview))
        const ledgers = await tx
          .select()
          .from(ledgerEntries)
          .where(eq(ledgerEntries.bookingId, bookingManualReviewId))

        expect(payment?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
        expect(payment?.paymentStatus).toBe('LATE_WEBHOOK_POST_EXPIRED')
        expect(booking?.bookingStatus).toBe('EXPIRED')
        expect(sched?.committedCapacity).toBe(0)
        expect(ledgers).toHaveLength(0)
      })
    })

    it('7. database failure rolls back payment, booking, inventory, ledger, audit, outbox, and job mutations', async () => {
      const dbClient = getRuntimeDb()
      const targetRef = `WR-DOKU-RB-${runTag}`

      await expect(
        handleDokuReconcileJob(dbClient, {
          queryTransactionStatus: async (ref) =>
            ref === targetRef
              ? {
                  gatewayReference: ref,
                  paymentStatus: 'SUCCESS',
                  amountIdr: 1_000_000n,
                  currency: 'IDR',
                  splitSettlementStatus: 'NOT_APPLICABLE',
                }
              : {
                  gatewayReference: ref,
                  paymentStatus: 'PENDING',
                  amountIdr: 0n,
                  splitSettlementStatus: 'NOT_APPLICABLE',
                },
          enqueueJob: async () => {
            throw new Error('Simulated pg-boss enqueue failure')
          },
        }),
      ).rejects.toThrow('Simulated pg-boss enqueue failure')

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        const [payment] = await tx
          .select()
          .from(payments)
          .where(eq(payments.bookingId, bookingRollbackId))
        const [booking] = await tx
          .select()
          .from(bookings)
          .where(eq(bookings.id, bookingRollbackId))
        const [hold] = await tx
          .select()
          .from(inventoryHolds)
          .where(eq(inventoryHolds.bookingId, bookingRollbackId))
        const [sched] = await tx
          .select()
          .from(availabilitySchedules)
          .where(eq(availabilitySchedules.id, schedRollback))
        const audits = await tx
          .select()
          .from(bookingStatusAuditLogs)
          .where(eq(bookingStatusAuditLogs.bookingId, bookingRollbackId))
        const ledgers = await tx
          .select()
          .from(ledgerEntries)
          .where(eq(ledgerEntries.bookingId, bookingRollbackId))
        const outboxes = await tx
          .select()
          .from(notificationsOutbox)
          .where(eq(notificationsOutbox.bookingId, bookingRollbackId))

        expect(payment?.paymentReconciliationStatus).toBe('PENDING')
        expect(booking?.bookingStatus).toBe('AWAITING_PAYMENT')
        expect(hold?.holdStatus).toBe('ACTIVE')
        expect(sched?.committedCapacity).toBe(0)
        expect(audits).toHaveLength(0)
        expect(ledgers).toHaveLength(0)
        expect(outboxes).toHaveLength(0)
      })
    })

    it('8. Wise worker injected authenticated mutation follows canonical finalizer under worker RLS', async () => {
      const dbClient = getRuntimeDb()
      const refCode = `ES-WISE-OK${runTag.toUpperCase()}`

      await handleWisePollMutationsJob(dbClient, {
        ingestor: {
          pollIncomingIdrMutations: async () => [
            {
              mutationId: `mut-pg-${runTag}`,
              referenceCode: refCode,
              amountIdr: 1_000_000,
              currency: 'IDR',
              receivedAt: new Date(),
              rawDescription: `Transfer ${refCode}`,
            },
          ],
        },
        enqueueJob: noopEnqueueJob,
      })

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        const [booking] = await tx
          .select()
          .from(bookings)
          .where(eq(bookings.id, bookingWiseSuccessId))
        const [payment] = await tx
          .select()
          .from(payments)
          .where(eq(payments.bookingId, bookingWiseSuccessId))
        const [hold] = await tx
          .select()
          .from(inventoryHolds)
          .where(eq(inventoryHolds.bookingId, bookingWiseSuccessId))
        const [sched] = await tx
          .select()
          .from(availabilitySchedules)
          .where(eq(availabilitySchedules.id, schedWiseSuccess))
        const ledgers = await tx
          .select()
          .from(ledgerEntries)
          .where(eq(ledgerEntries.bookingId, bookingWiseSuccessId))

        expect(booking?.bookingStatus).toBe('BOOKING_CONFIRMED')
        expect(payment?.paymentReconciliationStatus).toBe('MATCHED')
        expect(hold?.holdStatus).toBe('COMMITTED')
        expect(sched?.committedCapacity).toBe(2)
        expect(ledgers.some((l) => l.accountCode === 'CASH_WISE_BANK')).toBe(
          true,
        )
      })
    })

    it('9. empty Wise ingestion creates no payment or booking changes', async () => {
      const dbClient = getRuntimeDb()
      const defaultIngestor = new WiseAnchorIngestor(undefined)

      await handleWisePollMutationsJob(dbClient, {
        ingestor: defaultIngestor,
        enqueueJob: noopEnqueueJob,
      })

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        const [booking] = await tx
          .select()
          .from(bookings)
          .where(eq(bookings.id, bookingWiseEmptyId))
        const [payment] = await tx
          .select()
          .from(payments)
          .where(eq(payments.bookingId, bookingWiseEmptyId))

        expect(booking?.bookingStatus).toBe('AWAITING_PAYMENT')
        expect(payment?.paymentReconciliationStatus).toBe('PENDING')
      })
    })
  },
)

describe.skipIf(!pgAvailable)(
  'PostgreSQL FORCE RLS DOKU itinerary-order background worker reconciliation integration (TASK 25.4.6)',
  () => {
    const runTag = randomUUID().slice(0, 8)
    const travelerId = `test-itin-wr-traveler-${runTag}`
    const otherTravelerId = `test-itin-wr-other-${runTag}`
    const productId = randomUUID()

    const orderSuccessId = randomUUID()
    const orderDupWorkersId = randomUUID()
    const orderRaceWebhookId = randomUUID()
    const orderRollbackId = randomUUID()
    const orderPaidId = randomUUID()
    const orderPdfReadyId = randomUUID()
    const orderPdfFailedId = randomUUID()
    const orderRefundedId = randomUUID()
    const orderPreserveEvidenceId = randomUUID()

    const allOrderIds = [
      orderSuccessId,
      orderDupWorkersId,
      orderRaceWebhookId,
      orderRollbackId,
      orderPaidId,
      orderPdfReadyId,
      orderPdfFailedId,
      orderRefundedId,
      orderPreserveEvidenceId,
    ]

    let itinPool: ReturnType<typeof createDbPool> | null = null

    function getRuntimeDb() {
      if (!itinPool) {
        itinPool = createDbPool(8, databaseUrl!)
      }
      return drizzle({ client: itinPool, schema })
    }

    function buildSignedWebhookReq(
      orderId: string,
      requestId: string,
      amount = 210_000,
    ) {
      const requestTimestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
      const rawBody = JSON.stringify({
        order: {
          invoice_number: orderId,
          amount,
          currency: 'IDR',
        },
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

    beforeAll(async () => {
      const dbClient = getRuntimeDb()
      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(user).values([
          {
            id: travelerId,
            name: 'Itin WR Traveler',
            email: `itin-wr-traveler-${runTag}@example.test`,
            emailVerified: true,
            role: 'traveler',
          },
          {
            id: otherTravelerId,
            name: 'Itin WR Other',
            email: `itin-wr-other-${runTag}@example.test`,
            emailVerified: true,
            role: 'traveler',
          },
        ])

        await tx.insert(itineraryProducts).values({
          id: productId,
          slug: `itin-wr-prod-${runTag}`,
          titleId: 'Uji Itin WR',
          titleEn: 'Itin WR Test Product',
          summaryId: 'Ringkasan',
          summaryEn: 'Summary',
          priceIdr: 210_000,
          isActive: true,
        })

        await tx.insert(itineraryOrders).values([
          {
            id: orderSuccessId,
            userId: travelerId,
            itineraryProductId: productId,
            orderStatus: 'PENDING_PAYMENT',
          },
          {
            id: orderDupWorkersId,
            userId: travelerId,
            itineraryProductId: productId,
            orderStatus: 'PENDING_PAYMENT',
          },
          {
            id: orderRaceWebhookId,
            userId: travelerId,
            itineraryProductId: productId,
            orderStatus: 'PENDING_PAYMENT',
          },
          {
            id: orderRollbackId,
            userId: travelerId,
            itineraryProductId: productId,
            orderStatus: 'PENDING_PAYMENT',
          },
          {
            id: orderPaidId,
            userId: travelerId,
            itineraryProductId: productId,
            orderStatus: 'PAID',
          },
          {
            id: orderPdfReadyId,
            userId: travelerId,
            itineraryProductId: productId,
            orderStatus: 'PDF_READY',
          },
          {
            id: orderPdfFailedId,
            userId: travelerId,
            itineraryProductId: productId,
            orderStatus: 'PDF_FAILED',
          },
          {
            id: orderRefundedId,
            userId: travelerId,
            itineraryProductId: productId,
            orderStatus: 'REFUNDED',
          },
          {
            id: orderPreserveEvidenceId,
            userId: travelerId,
            itineraryProductId: productId,
            orderStatus: 'PENDING_PAYMENT',
          },
        ])

        await tx.insert(payments).values([
          {
            itineraryOrderId: orderSuccessId,
            provider: 'doku',
            paymentChannel: 'CARD,QRIS,VA,EWALLET',
            gatewayReference: `WR-ITIN-OK-${runTag}`,
            idempotencyKey: `idem-wr-itin-ok-${runTag}`,
            expectedIdr: 210_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'INITIATED',
          },
          {
            itineraryOrderId: orderDupWorkersId,
            provider: 'doku',
            paymentChannel: 'CARD,QRIS,VA,EWALLET',
            gatewayReference: `WR-ITIN-DUP-${runTag}`,
            idempotencyKey: `idem-wr-itin-dup-${runTag}`,
            expectedIdr: 210_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'INITIATED',
          },
          {
            itineraryOrderId: orderRaceWebhookId,
            provider: 'doku',
            paymentChannel: 'CARD,QRIS,VA,EWALLET',
            gatewayReference: `WR-ITIN-WH-${runTag}`,
            idempotencyKey: `idem-wr-itin-wh-${runTag}`,
            expectedIdr: 210_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'INITIATED',
          },
          {
            itineraryOrderId: orderRollbackId,
            provider: 'doku',
            paymentChannel: 'CARD,QRIS,VA,EWALLET',
            gatewayReference: `WR-ITIN-RB-${runTag}`,
            idempotencyKey: `idem-wr-itin-rb-${runTag}`,
            expectedIdr: 210_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'INITIATED',
          },
          {
            itineraryOrderId: orderPaidId,
            provider: 'doku',
            paymentChannel: 'CARD,QRIS,VA,EWALLET',
            gatewayReference: `WR-ITIN-PAID-${runTag}`,
            idempotencyKey: `idem-wr-itin-paid-${runTag}`,
            expectedIdr: 210_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'INITIATED',
          },
          {
            itineraryOrderId: orderPdfReadyId,
            provider: 'doku',
            paymentChannel: 'CARD,QRIS,VA,EWALLET',
            gatewayReference: `WR-ITIN-PDFRDY-${runTag}`,
            idempotencyKey: `idem-wr-itin-pdfrdy-${runTag}`,
            expectedIdr: 210_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'INITIATED',
          },
          {
            itineraryOrderId: orderPdfFailedId,
            provider: 'doku',
            paymentChannel: 'CARD,QRIS,VA,EWALLET',
            gatewayReference: `WR-ITIN-PDFFAIL-${runTag}`,
            idempotencyKey: `idem-wr-itin-pdffail-${runTag}`,
            expectedIdr: 210_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'INITIATED',
          },
          {
            itineraryOrderId: orderRefundedId,
            provider: 'doku',
            paymentChannel: 'CARD,QRIS,VA,EWALLET',
            gatewayReference: `WR-ITIN-REFUND-${runTag}`,
            idempotencyKey: `idem-wr-itin-refund-${runTag}`,
            expectedIdr: 210_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'INITIATED',
          },
          {
            itineraryOrderId: orderPreserveEvidenceId,
            provider: 'doku',
            paymentChannel: 'VA_MANDIRI',
            gatewayReference: `WR-ITIN-PRESERVE-${runTag}`,
            idempotencyKey: `idem-wr-itin-preserve-${runTag}`,
            dokuRequestId: `req-pg-itin-existing-${runTag}`,
            splitSettlementStatus: 'FALLBACK_DEFAULT_ACCOUNT',
            expectedIdr: 210_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'INITIATED',
            paidAt: new Date('2026-12-01T08:30:00.000Z'),
          },
        ])
      })
    })

    afterAll(async () => {
      if (!itinPool) return
      const dbClient = getRuntimeDb()
      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx
          .delete(ledgerEntries)
          .where(inArray(ledgerEntries.itineraryOrderId, allOrderIds))
        await tx
          .delete(payments)
          .where(inArray(payments.itineraryOrderId, allOrderIds))
        await tx
          .delete(itineraryOrders)
          .where(inArray(itineraryOrders.id, allOrderIds))
        await tx
          .delete(itineraryProducts)
          .where(eq(itineraryProducts.id, productId))
        await tx
          .delete(user)
          .where(inArray(user.id, [travelerId, otherTravelerId]))
      })
      await itinPool.end()
    })

    it('1. DOKU worker settles pending itinerary-order payment via shared finalizer under worker FORCE RLS', async () => {
      const dbClient = getRuntimeDb()
      const targetRef = `WR-ITIN-OK-${runTag}`
      const enqueuedJobs: Array<{ queue: string; data: object }> = []
      const settledAt = new Date('2026-12-02T11:30:00.000Z')

      await handleDokuReconcileJob(dbClient, {
        queryTransactionStatus: async (ref) =>
          ref === targetRef
            ? {
                gatewayReference: ref,
                paymentStatus: 'SUCCESS',
                amountIdr: 210_000n,
                currency: 'IDR',
                paymentChannel: 'QRIS',
                splitSettlementStatus: 'APPLIED',
              }
            : {
                gatewayReference: ref,
                paymentStatus: 'PENDING',
                amountIdr: 0n,
                splitSettlementStatus: 'NOT_APPLICABLE',
              },
        enqueueJob: async (_tx, queue, data) => {
          enqueuedJobs.push({ queue, data })
          return 'job-itin-ok-1'
        },
        now: settledAt,
      })

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        const [order] = await tx
          .select()
          .from(itineraryOrders)
          .where(eq(itineraryOrders.id, orderSuccessId))
        const [payment] = await tx
          .select()
          .from(payments)
          .where(eq(payments.itineraryOrderId, orderSuccessId))
        const ledgers = await tx
          .select()
          .from(ledgerEntries)
          .where(eq(ledgerEntries.itineraryOrderId, orderSuccessId))

        expect(order?.orderStatus).toBe('PAID')
        expect(payment?.paymentReconciliationStatus).toBe('MATCHED')
        expect(payment?.paymentStatus).toBe('SUCCESS')
        expect(payment?.actualReceivedIdr).toBe(210_000)
        expect(payment?.dokuRequestId).toBeNull()
        expect(payment?.paidAt).toEqual(settledAt)
        expect(payment?.paymentChannel).toBe('QRIS')
        expect(payment?.splitSettlementStatus).toBe('APPLIED')
        expect(payment?.gatewayReference).toBe(targetRef)
        expect(ledgers).toHaveLength(2)
        expect(
          ledgers.find((l) => l.accountCode === 'CASH_DOKU_CLEARING'),
        ).toMatchObject({ direction: 'DEBIT', amountIdr: 210_000 })
        expect(
          ledgers.find((l) => l.accountCode === 'ITINERARY_DIGITAL_REV'),
        ).toMatchObject({ direction: 'CREDIT', amountIdr: 210_000 })
      })

      expect(enqueuedJobs).toEqual([
        { queue: 'itinerary.generate-pdf', data: { orderId: orderSuccessId } },
      ])

      // Cross-tenant isolation check: another traveler cannot see this order or payment under FORCE RLS.
      await withTenantContext(
        dbClient,
        { actorRole: 'traveler', userId: otherTravelerId },
        async (tx) => {
          const crossOrders = await tx
            .select()
            .from(itineraryOrders)
            .where(eq(itineraryOrders.id, orderSuccessId))
          const crossPayments = await tx
            .select()
            .from(payments)
            .where(eq(payments.itineraryOrderId, orderSuccessId))

          expect(crossOrders).toHaveLength(0)
          expect(crossPayments).toHaveLength(0)
        },
      )
    })

    it('2. incompatible itinerary-order statuses (PAID, PDF_READY, PDF_FAILED, REFUNDED) route to MANUAL_REVIEW without ledger or PDF jobs', async () => {
      const dbClient = getRuntimeDb()
      const enqueuedJobs: Array<{ queue: string; data: object }> = []
      const targets = new Map<string, { orderId: string; status: string }>([
        [`WR-ITIN-PAID-${runTag}`, { orderId: orderPaidId, status: 'PAID' }],
        [
          `WR-ITIN-PDFRDY-${runTag}`,
          { orderId: orderPdfReadyId, status: 'PDF_READY' },
        ],
        [
          `WR-ITIN-PDFFAIL-${runTag}`,
          { orderId: orderPdfFailedId, status: 'PDF_FAILED' },
        ],
        [
          `WR-ITIN-REFUND-${runTag}`,
          { orderId: orderRefundedId, status: 'REFUNDED' },
        ],
      ])

      await handleDokuReconcileJob(dbClient, {
        queryTransactionStatus: async (ref) =>
          targets.has(ref)
            ? {
                gatewayReference: ref,
                paymentStatus: 'SUCCESS',
                amountIdr: 210_000n,
                currency: 'IDR',
                paymentChannel: 'QRIS',
                splitSettlementStatus: 'APPLIED',
              }
            : {
                gatewayReference: ref,
                paymentStatus: 'PENDING',
                amountIdr: 0n,
                splitSettlementStatus: 'NOT_APPLICABLE',
              },
        enqueueJob: async (_tx, queue, data) => {
          enqueuedJobs.push({ queue, data })
          return 'job-unexpected'
        },
      })

      expect(enqueuedJobs).toHaveLength(0)

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        for (const { orderId, status } of targets.values()) {
          const [order] = await tx
            .select()
            .from(itineraryOrders)
            .where(eq(itineraryOrders.id, orderId))
          const [payment] = await tx
            .select()
            .from(payments)
            .where(eq(payments.itineraryOrderId, orderId))
          const ledgers = await tx
            .select()
            .from(ledgerEntries)
            .where(eq(ledgerEntries.itineraryOrderId, orderId))

          expect(order?.orderStatus).toBe(status)
          expect(payment?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
          expect(payment?.paymentStatus).toBe(
            `MANUAL_REVIEW_ITINERARY_${status}`,
          )
          expect(payment?.actualReceivedIdr).toBe(210_000)
          expect(payment?.paidAt).toBeInstanceOf(Date)
          expect(payment?.paymentChannel).toBe('QRIS')
          expect(payment?.splitSettlementStatus).toBe('APPLIED')
          expect(ledgers).toHaveLength(0)
        }
      })
    })

    it('3. concurrent duplicate DOKU worker runs settle itinerary order exactly once', async () => {
      const dbClient = getRuntimeDb()
      const targetRef = `WR-ITIN-DUP-${runTag}`
      const enqueuedJobs: Array<{ queue: string; data: object }> = []

      const runOnce = () =>
        handleDokuReconcileJob(dbClient, {
          queryTransactionStatus: async (ref) =>
            ref === targetRef
              ? {
                  gatewayReference: ref,
                  paymentStatus: 'SUCCESS',
                  amountIdr: 210_000n,
                  currency: 'IDR',
                  splitSettlementStatus: 'NOT_APPLICABLE',
                }
              : {
                  gatewayReference: ref,
                  paymentStatus: 'PENDING',
                  amountIdr: 0n,
                  splitSettlementStatus: 'NOT_APPLICABLE',
                },
          enqueueJob: async (_tx, queue, data) => {
            enqueuedJobs.push({ queue, data })
            return `job-dup-${enqueuedJobs.length}`
          },
        })

      await Promise.all([runOnce(), runOnce()])

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        const [order] = await tx
          .select()
          .from(itineraryOrders)
          .where(eq(itineraryOrders.id, orderDupWorkersId))
        const [payment] = await tx
          .select()
          .from(payments)
          .where(eq(payments.itineraryOrderId, orderDupWorkersId))
        const ledgers = await tx
          .select()
          .from(ledgerEntries)
          .where(eq(ledgerEntries.itineraryOrderId, orderDupWorkersId))

        expect(order?.orderStatus).toBe('PAID')
        expect(payment?.paymentReconciliationStatus).toBe('MATCHED')
        expect(ledgers).toHaveLength(2)
      })

      expect(enqueuedJobs).toHaveLength(1)
    })

    it('4. DOKU worker racing with DOKU webhook on itinerary order produces exactly one settlement', async () => {
      const dbClient = getRuntimeDb()
      const targetRef = `WR-ITIN-WH-${runTag}`
      const enqueuedJobs: Array<{ queue: string; data: object }> = []

      const enqueueSpy = async (_tx: unknown, queue: string, data: object) => {
        enqueuedJobs.push({ queue, data })
        return `job-wh-${enqueuedJobs.length}`
      }

      await Promise.all([
        handleDokuReconcileJob(dbClient, {
          queryTransactionStatus: async (ref) =>
            ref === targetRef
              ? {
                  gatewayReference: ref,
                  paymentStatus: 'SUCCESS',
                  amountIdr: 210_000n,
                  currency: 'IDR',
                  splitSettlementStatus: 'NOT_APPLICABLE',
                }
              : {
                  gatewayReference: ref,
                  paymentStatus: 'PENDING',
                  amountIdr: 0n,
                  splitSettlementStatus: 'NOT_APPLICABLE',
                },
          enqueueJob: enqueueSpy,
        }),
        handleDokuWebhookPost(
          buildSignedWebhookReq(targetRef, `req-wr-itin-race-${runTag}`),
          {
            dbClient,
            enqueueJob: enqueueSpy,
            verifyWebhook: (input) =>
              verifyDokuWebhook(input, {
                config: {
                  clientId: TEST_CLIENT_ID,
                  secretKey: TEST_SECRET,
                  baseUrl: 'https://api-sandbox.doku.com',
                },
              }),
          },
        ),
      ])

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        const [order] = await tx
          .select()
          .from(itineraryOrders)
          .where(eq(itineraryOrders.id, orderRaceWebhookId))
        const [payment] = await tx
          .select()
          .from(payments)
          .where(eq(payments.itineraryOrderId, orderRaceWebhookId))
        const ledgers = await tx
          .select()
          .from(ledgerEntries)
          .where(eq(ledgerEntries.itineraryOrderId, orderRaceWebhookId))

        expect(order?.orderStatus).toBe('PAID')
        expect(payment?.paymentReconciliationStatus).toBe('MATCHED')
        expect(ledgers).toHaveLength(2)
      })

      expect(enqueuedJobs).toHaveLength(1)
    })

    it('5. job-enqueue failure rolls back itinerary-order payment, order, and ledger mutations', async () => {
      const dbClient = getRuntimeDb()
      const targetRef = `WR-ITIN-RB-${runTag}`

      await expect(
        handleDokuReconcileJob(dbClient, {
          queryTransactionStatus: async (ref) =>
            ref === targetRef
              ? {
                  gatewayReference: ref,
                  paymentStatus: 'SUCCESS',
                  amountIdr: 210_000n,
                  currency: 'IDR',
                  splitSettlementStatus: 'NOT_APPLICABLE',
                }
              : {
                  gatewayReference: ref,
                  paymentStatus: 'PENDING',
                  amountIdr: 0n,
                  splitSettlementStatus: 'NOT_APPLICABLE',
                },
          enqueueJob: async () => {
            throw new Error('Simulated itinerary pg-boss enqueue failure')
          },
        }),
      ).rejects.toThrow('Simulated itinerary pg-boss enqueue failure')

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        const [order] = await tx
          .select()
          .from(itineraryOrders)
          .where(eq(itineraryOrders.id, orderRollbackId))
        const [payment] = await tx
          .select()
          .from(payments)
          .where(eq(payments.itineraryOrderId, orderRollbackId))
        const ledgers = await tx
          .select()
          .from(ledgerEntries)
          .where(eq(ledgerEntries.itineraryOrderId, orderRollbackId))

        expect(order?.orderStatus).toBe('PENDING_PAYMENT')
        expect(payment?.paymentReconciliationStatus).toBe('PENDING')
        expect(payment?.actualReceivedIdr).toBeNull()
        expect(payment?.paidAt).toBeNull()
        expect(ledgers).toHaveLength(0)
      })
    })

    it('6. DOKU worker preserves pre-existing dokuRequestId, paidAt, paymentChannel, splitSettlementStatus, and gatewayReference when omitted by status response', async () => {
      const dbClient = getRuntimeDb()
      const targetRef = `WR-ITIN-PRESERVE-${runTag}`
      const existingPaidAt = new Date('2026-12-01T08:30:00.000Z')
      const enqueuedJobs: Array<{ queue: string; data: object }> = []

      await handleDokuReconcileJob(dbClient, {
        queryTransactionStatus: async (ref) =>
          ref === targetRef
            ? {
                gatewayReference: ref,
                paymentStatus: 'SUCCESS',
                amountIdr: 210_000n,
                currency: 'IDR',
              }
            : {
                gatewayReference: ref,
                paymentStatus: 'PENDING',
                amountIdr: 0n,
                splitSettlementStatus: 'NOT_APPLICABLE',
              },
        enqueueJob: async (_tx, queue, data) => {
          enqueuedJobs.push({ queue, data })
          return 'job-itin-preserve-1'
        },
        now: new Date('2026-12-02T12:00:00.000Z'),
      })

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        const [order] = await tx
          .select()
          .from(itineraryOrders)
          .where(eq(itineraryOrders.id, orderPreserveEvidenceId))
        const [payment] = await tx
          .select()
          .from(payments)
          .where(eq(payments.itineraryOrderId, orderPreserveEvidenceId))

        expect(order?.orderStatus).toBe('PAID')
        expect(payment?.paymentReconciliationStatus).toBe('MATCHED')
        expect(payment?.paymentStatus).toBe('SUCCESS')
        expect(payment?.actualReceivedIdr).toBe(210_000)
        expect(payment?.dokuRequestId).toBe(`req-pg-itin-existing-${runTag}`)
        expect(payment?.paidAt).toEqual(existingPaidAt)
        expect(payment?.paymentChannel).toBe('VA_MANDIRI')
        expect(payment?.splitSettlementStatus).toBe('FALLBACK_DEFAULT_ACCOUNT')
        expect(payment?.gatewayReference).toBe(targetRef)
      })

      expect(enqueuedJobs).toEqual([
        {
          queue: 'itinerary.generate-pdf',
          data: { orderId: orderPreserveEvidenceId },
        },
      ])
    })

    it('7. DOKU worker keeps payment PENDING under FORCE RLS when SUCCESS status omits currency, then settles on retry with IDR', async () => {
      const dbClient = getRuntimeDb()
      const missingCurrOrderId = randomUUID()
      const missingCurrPaymentId = randomUUID()
      const targetRef = `WR-ITIN-NOCURR-${runTag}`
      const enqueuedJobs: Array<{ queue: string; data: object }> = []

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(itineraryOrders).values({
          id: missingCurrOrderId,
          userId: travelerId,
          itineraryProductId: productId,
          orderStatus: 'PENDING_PAYMENT',
          creditStatus: 'UNREDEEMED',
        })

        await tx.insert(payments).values({
          id: missingCurrPaymentId,
          itineraryOrderId: missingCurrOrderId,
          provider: 'doku',
          paymentChannel: 'QRIS',
          gatewayReference: targetRef,
          idempotencyKey: `idem-pg-nocurr-${runTag}`,
          splitSettlementStatus: 'FALLBACK_DEFAULT_ACCOUNT',
          expectedIdr: 210_000,
          paymentReconciliationStatus: 'PENDING',
          paymentStatus: 'PENDING',
          createdAt: new Date('2026-12-01T00:00:00Z'),
        })
      })

      try {
        // First poll: SUCCESS without currency must leave payment PENDING
        await handleDokuReconcileJob(dbClient, {
          queryTransactionStatus: async (ref) =>
            ref === targetRef
              ? {
                  gatewayReference: ref,
                  paymentStatus: 'SUCCESS',
                  amountIdr: 210_000n,
                }
              : {
                  gatewayReference: ref,
                  paymentStatus: 'PENDING',
                  amountIdr: 0n,
                },
          enqueueJob: async (_tx, queue, data) => {
            enqueuedJobs.push({ queue, data })
            return 'job-should-not-enqueue'
          },
          now: new Date('2026-12-02T12:00:00.000Z'),
        })

        await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
          const [order] = await tx
            .select()
            .from(itineraryOrders)
            .where(eq(itineraryOrders.id, missingCurrOrderId))
          const [payment] = await tx
            .select()
            .from(payments)
            .where(eq(payments.id, missingCurrPaymentId))

          expect(order?.orderStatus).toBe('PENDING_PAYMENT')
          expect(payment?.paymentReconciliationStatus).toBe('PENDING')
          expect(payment?.paymentStatus).toBe('PENDING')
          expect(payment?.actualReceivedIdr).toBeNull()
          expect(payment?.splitSettlementStatus).toBe('FALLBACK_DEFAULT_ACCOUNT')
        })
        expect(enqueuedJobs).toHaveLength(0)

        // Second poll: explicit IDR settles and preserves omitted splitSettlementStatus
        await handleDokuReconcileJob(dbClient, {
          queryTransactionStatus: async (ref) =>
            ref === targetRef
              ? {
                  gatewayReference: ref,
                  paymentStatus: 'SUCCESS',
                  amountIdr: 210_000n,
                  currency: 'IDR',
                }
              : {
                  gatewayReference: ref,
                  paymentStatus: 'PENDING',
                  amountIdr: 0n,
                },
          enqueueJob: async (_tx, queue, data) => {
            enqueuedJobs.push({ queue, data })
            return 'job-itin-nocurr-retry-1'
          },
          now: new Date('2026-12-02T12:05:00.000Z'),
        })

        await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
          const [order] = await tx
            .select()
            .from(itineraryOrders)
            .where(eq(itineraryOrders.id, missingCurrOrderId))
          const [payment] = await tx
            .select()
            .from(payments)
            .where(eq(payments.id, missingCurrPaymentId))

          expect(order?.orderStatus).toBe('PAID')
          expect(payment?.paymentReconciliationStatus).toBe('MATCHED')
          expect(payment?.paymentStatus).toBe('SUCCESS')
          expect(payment?.actualReceivedIdr).toBe(210_000)
          expect(payment?.splitSettlementStatus).toBe('FALLBACK_DEFAULT_ACCOUNT')
        })
        expect(enqueuedJobs).toEqual([
          {
            queue: 'itinerary.generate-pdf',
            data: { orderId: missingCurrOrderId },
          },
        ])
      } finally {
        await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
          await tx
            .delete(ledgerEntries)
            .where(eq(ledgerEntries.itineraryOrderId, missingCurrOrderId))
          await tx.delete(payments).where(eq(payments.id, missingCurrPaymentId))
          await tx
            .delete(itineraryOrders)
            .where(eq(itineraryOrders.id, missingCurrOrderId))
        })
      }
    })
  },
)
