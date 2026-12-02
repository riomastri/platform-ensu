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
import { commitHoldTx } from '@encounter/domain/inventory'
import { signDokuRequest, verifyDokuWebhook } from '@encounter/integrations/doku'
import { eq, inArray, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { handleDokuReconcileJob } from '../../../worker/src/jobs/doku-reconcile'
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
    const testPool = createDbPool(6, databaseUrl)
    await testPool.query('SELECT 1')
    pool = testPool
    pgAvailable = true
  } catch {
    pgAvailable = false
  }
}

const TEST_CLIENT_ID = 'BRN-PG-INT-TEST'
const TEST_SECRET = 'SK-PG-INT-SECRET'

describe.skipIf(!pgAvailable)(
  'PostgreSQL FORCE RLS commitHoldTx & DOKU booking settlement integration',
  () => {
    const runTag = randomUUID().slice(0, 8)
    const travelerId = `test-ds-traveler-${runTag}`
    const orgId = `test-ds-org-${runTag}`

    const provinceId = randomUUID()
    const regionId = randomUUID()
    const hubId = randomUUID()
    const supplierId = randomUUID()
    const expId = randomUUID()

    const schedDay1 = randomUUID()
    const schedDay2 = randomUUID()
    const schedExpired = randomUUID()
    const schedConcurrent = randomUUID()
    const schedLockWait = randomUUID()
    const schedRollback = randomUUID()
    const schedLateSuccess = randomUUID()
    const schedLateMismatchAmt = randomUUID()
    const schedLateMismatchCurr = randomUUID()

    const bookingValidId = randomUUID()
    const bookingExpiredHoldId = randomUUID()
    const bookingReleasedHoldId = randomUUID()
    const bookingMissingHoldId = randomUUID()
    const bookingConcurrentId = randomUUID()
    const bookingLockWaitId = randomUUID()
    const bookingRollbackId = randomUUID()
    const bookingLatePaymentId = randomUUID()
    const bookingExpiredWorkerId = randomUUID()
    const bookingFailedId = randomUUID()
    const bookingMatchedId = randomUUID()
    const bookingManualReviewId = randomUUID()
    const bookingConcurrencyRaceId = randomUUID()
    const bookingLateMismatchAmtId = randomUUID()
    const bookingLateMismatchCurrId = randomUUID()
    const bookingLateConcurrentMismatchId = randomUUID()

    const allBookingIds = [
      bookingValidId,
      bookingExpiredHoldId,
      bookingReleasedHoldId,
      bookingMissingHoldId,
      bookingConcurrentId,
      bookingLockWaitId,
      bookingRollbackId,
      bookingLatePaymentId,
      bookingExpiredWorkerId,
      bookingFailedId,
      bookingMatchedId,
      bookingManualReviewId,
      bookingConcurrencyRaceId,
      bookingLateMismatchAmtId,
      bookingLateMismatchCurrId,
      bookingLateConcurrentMismatchId,
    ]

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
        bookingCode: `ES-DS-${id.slice(0, 8).toUpperCase()}`,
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
      currency = 'IDR',
    ) {
      const requestTimestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
      const rawBody = JSON.stringify({
        order: {
          invoice_number: orderId,
          amount,
          currency,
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
          name: 'DS Traveler',
          email: `ds-traveler-${runTag}@example.test`,
          emailVerified: true,
          role: 'traveler',
        })

        await tx.insert(organization).values({
          id: orgId,
          name: `DS Org ${runTag}`,
          slug: `ds-org-${runTag}`,
        })

        await tx.insert(provinces).values({
          id: provinceId,
          slug: `ds-prov-${runTag}`,
          nameId: 'Provinsi DS',
          nameEn: 'DS Province',
          expansionWave: 1,
          isBookable: true,
        })

        await tx.insert(regions).values({
          id: regionId,
          provinceId,
          slug: `ds-region-${runTag}`,
          nameId: 'Kabupaten DS',
          nameEn: 'DS Region',
          adminType: 'kabupaten',
          expansionWave: 1,
        })

        await tx.execute(
          sql`INSERT INTO public.transit_hubs (id, province_id, hub_type, code, name, geom, weather_zone_id, requires_h_minus_1)
              VALUES (${hubId}::uuid, ${provinceId}::uuid, 'airport', ${`DSH-${runTag}`}, 'DS Hub', ST_GeogFromText('SRID=4326;POINT(100.3543 -0.9471)'), 'WIB-1', false)`,
        )

        await tx.insert(suppliers).values({
          id: supplierId,
          organizationId: orgId,
          displayName: `DS Supplier ${runTag}`,
          kybStatus: 'APPROVED',
          isActive: true,
          isUrgentApproved: false,
          bankAccountSettlementId: 'bank-ds-1',
        })

        await tx.insert(experiences).values({
          id: expId,
          supplierId,
          regionId,
          transitHubId: hubId,
          slug: `ds-exp-${runTag}`,
          category: 'guided-experience',
          titleId: 'Uji DS',
          titleEn: 'DS Test Experience',
          summaryId: 'Ringkasan',
          summaryEn: 'Summary',
          operatorTier: '1P',
          basePriceIdr: 500_000,
          inventoryMode: 'PER_PAX',
          capacityBasis: 'PAX',
          minimumAdvanceHours: 24,
          supportsUrgentSla: false,
          defaultActivityEndTimeWib: '17:00:00',
          policyVersion: 1,
        })

        const schedBase = {
          experienceId: expId,
          capacityBasis: 'PAX' as const,
          totalCapacity: 10,
          committedCapacity: 0,
          isBlackout: false,
          scheduledStartAt: new Date('2026-12-20T01:00:00Z'),
          scheduledEndAt: new Date('2026-12-20T10:00:00Z'),
        }

        await tx.insert(availabilitySchedules).values([
          { ...schedBase, id: schedDay1, serviceDate: '2026-12-20', slotLabel: 'd1' },
          { ...schedBase, id: schedDay2, serviceDate: '2026-12-21', slotLabel: 'd2' },
          { ...schedBase, id: schedExpired, serviceDate: '2026-12-22', slotLabel: 'exp' },
          { ...schedBase, id: schedConcurrent, serviceDate: '2026-12-23', slotLabel: 'conc' },
          { ...schedBase, id: schedLockWait, serviceDate: '2026-12-24', slotLabel: 'lock' },
          { ...schedBase, id: schedRollback, serviceDate: '2026-12-25', slotLabel: 'rb' },
          { ...schedBase, id: schedLateSuccess, serviceDate: '2026-12-26', slotLabel: 'late' },
          { ...schedBase, id: schedLateMismatchAmt, serviceDate: '2026-12-27', slotLabel: 'late-amt' },
          { ...schedBase, id: schedLateMismatchCurr, serviceDate: '2026-12-28', slotLabel: 'late-curr' },
        ])

        await tx.insert(bookings).values([
          makeBookingRow(bookingValidId),
          makeBookingRow(bookingExpiredHoldId),
          makeBookingRow(bookingReleasedHoldId),
          makeBookingRow(bookingMissingHoldId),
          makeBookingRow(bookingConcurrentId),
          makeBookingRow(bookingLockWaitId),
          makeBookingRow(bookingRollbackId),
          makeBookingRow(bookingLatePaymentId, 'EXPIRED'),
          makeBookingRow(bookingExpiredWorkerId, 'EXPIRED'),
          makeBookingRow(bookingFailedId, 'AWAITING_PAYMENT'),
          makeBookingRow(bookingMatchedId, 'AWAITING_PAYMENT'),
          makeBookingRow(bookingManualReviewId, 'AWAITING_PAYMENT'),
          makeBookingRow(bookingConcurrencyRaceId, 'EXPIRED'),
          makeBookingRow(bookingLateMismatchAmtId, 'EXPIRED'),
          makeBookingRow(bookingLateMismatchCurrId, 'EXPIRED'),
          makeBookingRow(bookingLateConcurrentMismatchId, 'EXPIRED'),
        ])

        const futureExpiry = new Date(Date.now() + 60 * 60_000)
        const pastExpiry = new Date(Date.now() - 60_000)

        const holdValidId = randomUUID()
        const holdExpiredId = randomUUID()
        const holdReleasedId = randomUUID()
        const holdConcurrentId = randomUUID()
        const holdRollbackId = randomUUID()
        const holdLateSuccessId = randomUUID()
        const holdLateMismatchAmtId = randomUUID()
        const holdLateMismatchCurrId = randomUUID()

        await tx.insert(inventoryHolds).values([
          { id: holdValidId, bookingId: bookingValidId, holdStatus: 'ACTIVE', expiresAt: futureExpiry },
          { id: holdExpiredId, bookingId: bookingExpiredHoldId, holdStatus: 'ACTIVE', expiresAt: pastExpiry },
          { id: holdReleasedId, bookingId: bookingReleasedHoldId, holdStatus: 'RELEASED', expiresAt: futureExpiry, releasedAt: new Date() },
          { id: holdConcurrentId, bookingId: bookingConcurrentId, holdStatus: 'ACTIVE', expiresAt: futureExpiry },
          { id: holdRollbackId, bookingId: bookingRollbackId, holdStatus: 'ACTIVE', expiresAt: futureExpiry },
          { id: holdLateSuccessId, bookingId: bookingExpiredWorkerId, holdStatus: 'RELEASED', expiresAt: pastExpiry, releasedAt: pastExpiry },
          { id: holdLateMismatchAmtId, bookingId: bookingLateMismatchAmtId, holdStatus: 'RELEASED', expiresAt: pastExpiry, releasedAt: pastExpiry },
          { id: holdLateMismatchCurrId, bookingId: bookingLateMismatchCurrId, holdStatus: 'RELEASED', expiresAt: pastExpiry, releasedAt: pastExpiry },
        ])

        await tx.insert(inventoryHoldSchedules).values([
          { holdId: holdValidId, scheduleId: schedDay1, quantity: 2 },
          { holdId: holdValidId, scheduleId: schedDay2, quantity: 2 },
          { holdId: holdExpiredId, scheduleId: schedExpired, quantity: 2 },
          { holdId: holdReleasedId, scheduleId: schedDay1, quantity: 2 },
          { holdId: holdConcurrentId, scheduleId: schedConcurrent, quantity: 3 },
          { holdId: holdRollbackId, scheduleId: schedRollback, quantity: 2 },
          { holdId: holdLateSuccessId, scheduleId: schedLateSuccess, quantity: 2 },
          { holdId: holdLateMismatchAmtId, scheduleId: schedLateMismatchAmt, quantity: 2 },
          { holdId: holdLateMismatchCurrId, scheduleId: schedLateMismatchCurr, quantity: 2 },
        ])

        await tx.insert(payments).values([
          {
            bookingId: bookingRollbackId,
            provider: 'doku',
            paymentChannel: 'QRIS',
            gatewayReference: `ES-DS-${bookingRollbackId.slice(0, 8).toUpperCase()}`,
            idempotencyKey: `doku-chk:${bookingRollbackId}:1000000`,
            expectedIdr: 1_000_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'INITIATED',
          },
          {
            bookingId: bookingLatePaymentId,
            provider: 'doku',
            paymentChannel: 'QRIS',
            gatewayReference: `ES-DS-${bookingLatePaymentId.slice(0, 8).toUpperCase()}`,
            idempotencyKey: `doku-chk:${bookingLatePaymentId}:1000000`,
            expectedIdr: 1_000_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'INITIATED',
          },
          {
            bookingId: bookingExpiredWorkerId,
            provider: 'doku',
            paymentChannel: 'VA_BCA',
            gatewayReference: `ES-DS-${bookingExpiredWorkerId.slice(0, 8).toUpperCase()}`,
            idempotencyKey: `doku-chk:${bookingExpiredWorkerId}:1000000`,
            expectedIdr: 1_000_000,
            paymentReconciliationStatus: 'REJECTED',
            paymentStatus: 'EXPIRED',
          },
          {
            bookingId: bookingFailedId,
            provider: 'doku',
            paymentChannel: 'QRIS',
            gatewayReference: `ES-DS-${bookingFailedId.slice(0, 8).toUpperCase()}`,
            idempotencyKey: `doku-chk:${bookingFailedId}:1000000`,
            expectedIdr: 1_000_000,
            paymentReconciliationStatus: 'REJECTED',
            paymentStatus: 'FAILED',
          },
          {
            bookingId: bookingMatchedId,
            provider: 'doku',
            paymentChannel: 'QRIS',
            gatewayReference: `ES-DS-${bookingMatchedId.slice(0, 8).toUpperCase()}`,
            idempotencyKey: `doku-chk:${bookingMatchedId}:1000000`,
            expectedIdr: 1_000_000,
            actualReceivedIdr: 1_000_000,
            dokuRequestId: `req-matched-orig-${runTag}`,
            paymentReconciliationStatus: 'MATCHED',
            paymentStatus: 'SUCCESS',
            paidAt: new Date(),
          },
          {
            bookingId: bookingManualReviewId,
            provider: 'doku',
            paymentChannel: 'QRIS',
            gatewayReference: `ES-DS-${bookingManualReviewId.slice(0, 8).toUpperCase()}`,
            idempotencyKey: `doku-chk:${bookingManualReviewId}:1000000`,
            expectedIdr: 1_000_000,
            actualReceivedIdr: 900_000,
            dokuRequestId: `req-mr-orig-${runTag}`,
            paymentReconciliationStatus: 'MANUAL_REVIEW',
            paymentStatus: 'MANUAL_REVIEW_AMOUNT_MISMATCH',
            paidAt: new Date(),
          },
          {
            bookingId: bookingConcurrencyRaceId,
            provider: 'doku',
            paymentChannel: 'QRIS',
            gatewayReference: `ES-DS-${bookingConcurrencyRaceId.slice(0, 8).toUpperCase()}`,
            idempotencyKey: `doku-chk:${bookingConcurrencyRaceId}:1000000`,
            expectedIdr: 1_000_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'INITIATED',
          },
          {
            bookingId: bookingLateMismatchAmtId,
            provider: 'doku',
            paymentChannel: 'VA_BCA',
            gatewayReference: `ES-DS-${bookingLateMismatchAmtId.slice(0, 8).toUpperCase()}`,
            idempotencyKey: `doku-chk:${bookingLateMismatchAmtId}:1000000`,
            expectedIdr: 1_000_000,
            paymentReconciliationStatus: 'REJECTED',
            paymentStatus: 'EXPIRED',
          },
          {
            bookingId: bookingLateMismatchCurrId,
            provider: 'doku',
            paymentChannel: 'VA_BCA',
            gatewayReference: `ES-DS-${bookingLateMismatchCurrId.slice(0, 8).toUpperCase()}`,
            idempotencyKey: `doku-chk:${bookingLateMismatchCurrId}:1000000`,
            expectedIdr: 1_000_000,
            paymentReconciliationStatus: 'REJECTED',
            paymentStatus: 'EXPIRED',
          },
          {
            bookingId: bookingLateConcurrentMismatchId,
            provider: 'doku',
            paymentChannel: 'VA_BCA',
            gatewayReference: `ES-DS-${bookingLateConcurrentMismatchId.slice(0, 8).toUpperCase()}`,
            idempotencyKey: `doku-chk:${bookingLateConcurrentMismatchId}:1000000`,
            expectedIdr: 1_000_000,
            paymentReconciliationStatus: 'REJECTED',
            paymentStatus: 'EXPIRED',
          },
        ])
      })
    })

    afterAll(async () => {
      if (!pool) return
      const dbClient = getRuntimeDb()
      try {
        await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
          await tx
            .delete(payments)
            .where(inArray(payments.bookingId, allBookingIds))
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
            .delete(bookings)
            .where(inArray(bookings.id, allBookingIds))
          await tx.delete(experiences).where(eq(experiences.id, expId))
          await tx.delete(suppliers).where(eq(suppliers.id, supplierId))
          await tx.delete(regions).where(eq(regions.id, regionId))
          await tx
            .execute(sql`DELETE FROM public.transit_hubs WHERE id = ${hubId}::uuid`)
          await tx.delete(provinces).where(eq(provinces.id, provinceId))
          await tx.delete(organization).where(eq(organization.id, orgId))
          await tx.delete(user).where(eq(user.id, travelerId))
        })
      } finally {
        await pool.end()
      }
    })

    it('records the actual PostgreSQL role and FORCE RLS context', async () => {
      const dbClient = getRuntimeDb()
      const info = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) => {
          const res = await tx.execute<{
            current_user: string
            actor_role: string
          }>(
            sql`SELECT current_user, current_setting('app.actor_role', true) AS actor_role`,
          )
          return res.rows.at(0)
        },
      )
      console.info('[pg-integration] role/rls:', info)
      expect(info?.current_user).toBeTruthy()
      expect(info?.actor_role).toBe('worker')
    })

    it('1. rejects an expired active hold in PostgreSQL without incrementing capacity', async () => {
      const dbClient = getRuntimeDb()
      const res = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) => commitHoldTx(tx, bookingExpiredHoldId),
      )
      expect(res).toEqual({
        committed: false,
        alreadyCommitted: false,
        reason: 'HOLD_EXPIRED',
      })

      const [sched] = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) =>
          tx
            .select()
            .from(availabilitySchedules)
            .where(eq(availabilitySchedules.id, schedExpired)),
      )
      expect(sched?.committedCapacity).toBe(0)
    })

    it('2 & 4. commits valid multi-day active hold atomically and is idempotent on repeat', async () => {
      const dbClient = getRuntimeDb()
      const first = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) => commitHoldTx(tx, bookingValidId),
      )
      expect(first.committed).toBe(true)
      expect(first.alreadyCommitted).toBe(false)

      const second = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) => commitHoldTx(tx, bookingValidId),
      )
      expect(second.committed).toBe(true)
      expect(second.alreadyCommitted).toBe(true)

      const scheds = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) =>
          tx
            .select()
            .from(availabilitySchedules)
            .where(inArray(availabilitySchedules.id, [schedDay1, schedDay2])),
      )
      for (const s of scheds) {
        expect(s.committedCapacity).toBe(2)
      }
    })

    it('3. rejects released and missing holds', async () => {
      const dbClient = getRuntimeDb()
      const releasedRes = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) => commitHoldTx(tx, bookingReleasedHoldId),
      )
      expect(releasedRes).toEqual({
        committed: false,
        alreadyCommitted: false,
        reason: 'HOLD_NOT_ACTIVE',
        holdStatus: 'RELEASED',
      })

      const missingRes = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) => commitHoldTx(tx, bookingMissingHoldId),
      )
      expect(missingRes).toEqual({
        committed: false,
        alreadyCommitted: false,
        reason: 'HOLD_NOT_FOUND',
      })
    })

    it('5. concurrent commitHoldTx attempts in PostgreSQL do not double-increment capacity', async () => {
      const dbClient = getRuntimeDb()
      const [resA, resB] = await Promise.all([
        withTenantContext(dbClient, { actorRole: 'worker' }, async (tx) =>
          commitHoldTx(tx, bookingConcurrentId),
        ),
        withTenantContext(dbClient, { actorRole: 'worker' }, async (tx) =>
          commitHoldTx(tx, bookingConcurrentId),
        ),
      ])

      expect(resA.committed).toBe(true)
      expect(resB.committed).toBe(true)
      expect([resA.alreadyCommitted, resB.alreadyCommitted].sort()).toEqual([
        false,
        true,
      ])

      const [sched] = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) =>
          tx
            .select()
            .from(availabilitySchedules)
            .where(eq(availabilitySchedules.id, schedConcurrent)),
      )
      expect(sched?.committedCapacity).toBe(3)
    })

    it('6. hold that expires while waiting for PostgreSQL row lock is rejected by clock_timestamp()', async () => {
      const dbClient = getRuntimeDb()
      const holdLockId = randomUUID()
      const nearExpiry = new Date(Date.now() + 250)

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(inventoryHolds).values({
          id: holdLockId,
          bookingId: bookingLockWaitId,
          holdStatus: 'ACTIVE',
          expiresAt: nearExpiry,
        })
        await tx.insert(inventoryHoldSchedules).values({
          holdId: holdLockId,
          scheduleId: schedLockWait,
          quantity: 2,
        })
      })

      let releaseLock!: () => void
      const lockAcquired = new Promise<void>((resolve) => {
        releaseLock = resolve
      })
      let lockHeldResolve!: () => void
      const lockHeld = new Promise<void>((resolve) => {
        lockHeldResolve = resolve
      })

      const lockerTx = withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) => {
          await tx
            .select()
            .from(availabilitySchedules)
            .where(eq(availabilitySchedules.id, schedLockWait))
            .for('update')
          lockHeldResolve()
          await lockAcquired
        },
      )

      await lockHeld

      const committerPromise = withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) => commitHoldTx(tx, bookingLockWaitId),
      )

      // Hold the lock until after expiresAt has passed in PostgreSQL wall-clock time
      await new Promise((r) => setTimeout(r, 450))
      releaseLock()

      const [, commitRes] = await Promise.all([lockerTx, committerPromise])
      expect(commitRes).toEqual({
        committed: false,
        alreadyCommitted: false,
        reason: 'HOLD_EXPIRED',
      })
    })

    it('7. rolls back all DOKU settlement mutations (including hold commitment) if a post-commit DB/job operation fails', async () => {
      const dbClient = getRuntimeDb()
      const orderId = `ES-DS-${bookingRollbackId.slice(0, 8).toUpperCase()}`
      const req = buildSignedWebhookReq(orderId, `req-rb-${runTag}`)

      await expect(
        handleDokuWebhookPost(req, {
          dbClient,
          enqueueJob: async () => {
            throw new Error('Simulated pg-boss failure after hold commit')
          },
          verifyWebhook: (input) =>
            verifyDokuWebhook(input, {
              config: {
                clientId: TEST_CLIENT_ID,
                secretKey: TEST_SECRET,
                baseUrl: 'https://api-sandbox.doku.com',
              },
            }),
        }),
      ).rejects.toThrow('Simulated pg-boss failure')

      const snapshot = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) => {
          const [b] = await tx
            .select()
            .from(bookings)
            .where(eq(bookings.id, bookingRollbackId))
          const [p] = await tx
            .select()
            .from(payments)
            .where(eq(payments.bookingId, bookingRollbackId))
          const [h] = await tx
            .select()
            .from(inventoryHolds)
            .where(eq(inventoryHolds.bookingId, bookingRollbackId))
          const [s] = await tx
            .select()
            .from(availabilitySchedules)
            .where(eq(availabilitySchedules.id, schedRollback))
          const ledgers = await tx
            .select()
            .from(ledgerEntries)
            .where(eq(ledgerEntries.bookingId, bookingRollbackId))
          return { b, p, h, s, ledgers }
        },
      )

      expect(snapshot.b?.bookingStatus).toBe('AWAITING_PAYMENT')
      expect(snapshot.p?.paymentReconciliationStatus).toBe('PENDING')
      expect(snapshot.h?.holdStatus).toBe('ACTIVE')
      expect(snapshot.s?.committedCapacity).toBe(0)
      expect(snapshot.ledgers).toHaveLength(0)
    })

    it('8. durably records verified late payment as MANUAL_REVIEW without confirming booking', async () => {
      const dbClient = getRuntimeDb()
      const orderId = `ES-DS-${bookingLatePaymentId.slice(0, 8).toUpperCase()}`
      const req = buildSignedWebhookReq(orderId, `req-late-${runTag}`)

      const res = await handleDokuWebhookPost(req, {
        dbClient,
        enqueueJob: async () => 'unused-job-id',
        verifyWebhook: (input) =>
          verifyDokuWebhook(input, {
            config: {
              clientId: TEST_CLIENT_ID,
              secretKey: TEST_SECRET,
              baseUrl: 'https://api-sandbox.doku.com',
            },
          }),
      })

      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({
        ok: true,
        manualReview: true,
        reason: 'BOOKING_EXPIRED',
      })

      const [p] = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) =>
          tx
            .select()
            .from(payments)
            .where(eq(payments.bookingId, bookingLatePaymentId)),
      )
      const [b] = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) =>
          tx.select().from(bookings).where(eq(bookings.id, bookingLatePaymentId)),
      )

      expect(p?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
      expect(p?.paymentStatus).toBe('LATE_WEBHOOK_POST_EXPIRED')
      expect(p?.actualReceivedIdr).toBe(1_000_000)
      expect(b?.bookingStatus).toBe('EXPIRED')
    })

    it('9. REJECTED+EXPIRED payment receiving verified SUCCESS becomes durable MANUAL_REVIEW with zero booking/inventory/ledger/job side effects and duplicate is idempotent', async () => {
      const dbClient = getRuntimeDb()
      const orderId = `ES-DS-${bookingExpiredWorkerId.slice(0, 8).toUpperCase()}`
      const firstReqId = `req-exp-succ-1-${runTag}`
      const secondReqId = `req-exp-succ-2-${runTag}`
      let enqueuedCount = 0

      const verifyWebhook = (input: Parameters<typeof verifyDokuWebhook>[0]) =>
        verifyDokuWebhook(input, {
          config: {
            clientId: TEST_CLIENT_ID,
            secretKey: TEST_SECRET,
            baseUrl: 'https://api-sandbox.doku.com',
          },
        })

      const res = await handleDokuWebhookPost(
        buildSignedWebhookReq(orderId, firstReqId),
        {
          dbClient,
          enqueueJob: async () => {
            enqueuedCount++
            return 'unused-job-id'
          },
          verifyWebhook,
        },
      )

      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        ok: true,
        manualReview: true,
        reason: 'LATE_SUCCESS_AFTER_EXPIRED',
      })

      // Duplicate with same requestId and new requestId
      const dupSame = await handleDokuWebhookPost(
        buildSignedWebhookReq(orderId, firstReqId),
        {
          dbClient,
          enqueueJob: async () => {
            enqueuedCount++
            return 'unused-job-id'
          },
          verifyWebhook,
        },
      )
      expect(dupSame.status).toBe(200)
      expect(await dupSame.json()).toEqual({ ok: true, idempotent: true })

      const dupNew = await handleDokuWebhookPost(
        buildSignedWebhookReq(orderId, secondReqId),
        {
          dbClient,
          enqueueJob: async () => {
            enqueuedCount++
            return 'unused-job-id'
          },
          verifyWebhook,
        },
      )
      expect(dupNew.status).toBe(200)
      expect(await dupNew.json()).toEqual({
        ok: true,
        idempotent: true,
        reconciliationStatus: 'MANUAL_REVIEW',
      })

      expect(enqueuedCount).toBe(0)

      const snapshot = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) => {
          const [p] = await tx
            .select()
            .from(payments)
            .where(eq(payments.bookingId, bookingExpiredWorkerId))
          const [b] = await tx
            .select()
            .from(bookings)
            .where(eq(bookings.id, bookingExpiredWorkerId))
          const [h] = await tx
            .select()
            .from(inventoryHolds)
            .where(eq(inventoryHolds.bookingId, bookingExpiredWorkerId))
          const [s] = await tx
            .select()
            .from(availabilitySchedules)
            .where(eq(availabilitySchedules.id, schedLateSuccess))
          const ledgers = await tx
            .select()
            .from(ledgerEntries)
            .where(eq(ledgerEntries.bookingId, bookingExpiredWorkerId))
          const audits = await tx
            .select()
            .from(bookingStatusAuditLogs)
            .where(eq(bookingStatusAuditLogs.bookingId, bookingExpiredWorkerId))
          const outbox = await tx
            .select()
            .from(notificationsOutbox)
            .where(eq(notificationsOutbox.bookingId, bookingExpiredWorkerId))
          return { p, b, h, s, ledgers, audits, outbox }
        },
      )

      expect(snapshot.p?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
      expect(snapshot.p?.paymentStatus).toBe('LATE_SUCCESS_AFTER_EXPIRED')
      expect(snapshot.p?.actualReceivedIdr).toBe(1_000_000)
      expect(snapshot.p?.dokuRequestId).toBe(firstReqId)
      expect(snapshot.p?.gatewayReference).toBe(orderId)
      expect(snapshot.p?.paymentChannel).toBe('QRIS')
      expect(snapshot.p?.paidAt).toBeInstanceOf(Date)

      expect(snapshot.b?.bookingStatus).toBe('EXPIRED')
      expect(snapshot.b?.settlementStatus).toBe('UNPAID')
      expect(snapshot.b?.webVoucherCode).toBeNull()
      expect(snapshot.b?.webVoucherToken).toBeNull()
      expect(snapshot.h?.holdStatus).toBe('RELEASED')
      expect(snapshot.s?.committedCapacity).toBe(0)
      expect(snapshot.ledgers).toHaveLength(0)
      expect(snapshot.audits).toHaveLength(0)
      expect(snapshot.outbox).toHaveLength(0)
    })

    it('10. genuine FAILED, already MATCHED, and already MANUAL_REVIEW payments remain unchanged on SUCCESS webhook', async () => {
      const dbClient = getRuntimeDb()
      const verifyWebhook = (input: Parameters<typeof verifyDokuWebhook>[0]) =>
        verifyDokuWebhook(input, {
          config: {
            clientId: TEST_CLIENT_ID,
            secretKey: TEST_SECRET,
            baseUrl: 'https://api-sandbox.doku.com',
          },
        })

      const failedOrderId = `ES-DS-${bookingFailedId.slice(0, 8).toUpperCase()}`
      const failedRes = await handleDokuWebhookPost(
        buildSignedWebhookReq(failedOrderId, `req-failed-${runTag}`),
        { dbClient, enqueueJob: async () => null, verifyWebhook },
      )
      expect(failedRes.status).toBe(200)
      expect(await failedRes.json()).toEqual({
        ok: true,
        idempotent: true,
        reconciliationStatus: 'REJECTED',
      })

      const matchedOrderId = `ES-DS-${bookingMatchedId.slice(0, 8).toUpperCase()}`
      const matchedRes = await handleDokuWebhookPost(
        buildSignedWebhookReq(matchedOrderId, `req-matched-${runTag}`),
        { dbClient, enqueueJob: async () => null, verifyWebhook },
      )
      expect(matchedRes.status).toBe(200)
      expect(await matchedRes.json()).toEqual({ ok: true, idempotent: true })

      const mrOrderId = `ES-DS-${bookingManualReviewId.slice(0, 8).toUpperCase()}`
      const mrRes = await handleDokuWebhookPost(
        buildSignedWebhookReq(mrOrderId, `req-mr-${runTag}`),
        { dbClient, enqueueJob: async () => null, verifyWebhook },
      )
      expect(mrRes.status).toBe(200)
      expect(await mrRes.json()).toEqual({
        ok: true,
        idempotent: true,
        reconciliationStatus: 'MANUAL_REVIEW',
      })

      const rows = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) =>
          tx
            .select()
            .from(payments)
            .where(
              inArray(payments.bookingId, [
                bookingFailedId,
                bookingMatchedId,
                bookingManualReviewId,
              ]),
            ),
      )

      const pFailed = rows.find((r) => r.bookingId === bookingFailedId)
      const pMatched = rows.find((r) => r.bookingId === bookingMatchedId)
      const pMr = rows.find((r) => r.bookingId === bookingManualReviewId)

      expect(pFailed?.paymentReconciliationStatus).toBe('REJECTED')
      expect(pFailed?.paymentStatus).toBe('FAILED')
      expect(pFailed?.actualReceivedIdr).toBeNull()

      expect(pMatched?.paymentReconciliationStatus).toBe('MATCHED')
      expect(pMatched?.dokuRequestId).toBe(`req-matched-orig-${runTag}`)

      expect(pMr?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
      expect(pMr?.paymentStatus).toBe('MANUAL_REVIEW_AMOUNT_MISMATCH')
      expect(pMr?.dokuRequestId).toBe(`req-mr-orig-${runTag}`)
    })

    it('11. concurrent worker EXPIRED query and webhook SUCCESS cannot overwrite MANUAL_REVIEW in PostgreSQL', async () => {
      const dbClient = getRuntimeDb()
      const orderId = `ES-DS-${bookingConcurrencyRaceId.slice(0, 8).toUpperCase()}`
      const reqId = `req-race-${runTag}`

      const verifyWebhook = (input: Parameters<typeof verifyDokuWebhook>[0]) =>
        verifyDokuWebhook(input, {
          config: {
            clientId: TEST_CLIENT_ID,
            secretKey: TEST_SECRET,
            baseUrl: 'https://api-sandbox.doku.com',
          },
        })

      await Promise.all([
        handleDokuReconcileJob(dbClient, {
          queryTransactionStatus: async (ref) => ({
            gatewayReference: ref,
            paymentStatus: 'EXPIRED',
            amountIdr: 0n,
            splitSettlementStatus: 'NOT_APPLICABLE',
          }),
          enqueueJob: async () => null,
        }),
        handleDokuWebhookPost(buildSignedWebhookReq(orderId, reqId), {
          dbClient,
          enqueueJob: async () => null,
          verifyWebhook,
        }),
      ])

      const [p] = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) =>
          tx
            .select()
            .from(payments)
            .where(eq(payments.bookingId, bookingConcurrencyRaceId)),
      )

      expect(p?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
      expect([
        'LATE_WEBHOOK_POST_EXPIRED',
        'LATE_SUCCESS_AFTER_EXPIRED',
      ]).toContain(p?.paymentStatus)
      expect(p?.actualReceivedIdr).toBe(1_000_000)
      expect(p?.dokuRequestId).toBe(reqId)
    })

    it('12. REJECTED+EXPIRED payment with mismatched IDR amount becomes durable MANUAL_REVIEW with zero finalization side effects and idempotent duplicates', async () => {
      const dbClient = getRuntimeDb()
      const orderId = `ES-DS-${bookingLateMismatchAmtId.slice(0, 8).toUpperCase()}`
      const firstReqId = `req-late-amt-1-${runTag}`
      const secondReqId = `req-late-amt-2-${runTag}`
      let enqueuedCount = 0

      const verifyWebhook = (input: Parameters<typeof verifyDokuWebhook>[0]) =>
        verifyDokuWebhook(input, {
          config: {
            clientId: TEST_CLIENT_ID,
            secretKey: TEST_SECRET,
            baseUrl: 'https://api-sandbox.doku.com',
          },
        })

      const res = await handleDokuWebhookPost(
        buildSignedWebhookReq(orderId, firstReqId, 500_000, 'IDR'),
        {
          dbClient,
          enqueueJob: async () => {
            enqueuedCount++
            return 'unused-job-id'
          },
          verifyWebhook,
        },
      )

      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        ok: true,
        manualReview: true,
        reason: 'LATE_SUCCESS_AFTER_EXPIRED_AMOUNT_MISMATCH',
      })

      const dupSame = await handleDokuWebhookPost(
        buildSignedWebhookReq(orderId, firstReqId, 500_000, 'IDR'),
        {
          dbClient,
          enqueueJob: async () => {
            enqueuedCount++
            return 'unused-job-id'
          },
          verifyWebhook,
        },
      )
      expect(dupSame.status).toBe(200)
      expect(await dupSame.json()).toEqual({ ok: true, idempotent: true })

      const dupNew = await handleDokuWebhookPost(
        buildSignedWebhookReq(orderId, secondReqId, 1_000_000, 'IDR'),
        {
          dbClient,
          enqueueJob: async () => {
            enqueuedCount++
            return 'unused-job-id'
          },
          verifyWebhook,
        },
      )
      expect(dupNew.status).toBe(200)
      expect(await dupNew.json()).toEqual({
        ok: true,
        idempotent: true,
        reconciliationStatus: 'MANUAL_REVIEW',
      })
      expect(enqueuedCount).toBe(0)

      const snapshot = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) => {
          const [p] = await tx
            .select()
            .from(payments)
            .where(eq(payments.bookingId, bookingLateMismatchAmtId))
          const [b] = await tx
            .select()
            .from(bookings)
            .where(eq(bookings.id, bookingLateMismatchAmtId))
          const [h] = await tx
            .select()
            .from(inventoryHolds)
            .where(eq(inventoryHolds.bookingId, bookingLateMismatchAmtId))
          const [s] = await tx
            .select()
            .from(availabilitySchedules)
            .where(eq(availabilitySchedules.id, schedLateMismatchAmt))
          const ledgers = await tx
            .select()
            .from(ledgerEntries)
            .where(eq(ledgerEntries.bookingId, bookingLateMismatchAmtId))
          const audits = await tx
            .select()
            .from(bookingStatusAuditLogs)
            .where(eq(bookingStatusAuditLogs.bookingId, bookingLateMismatchAmtId))
          const outbox = await tx
            .select()
            .from(notificationsOutbox)
            .where(eq(notificationsOutbox.bookingId, bookingLateMismatchAmtId))
          return { p, b, h, s, ledgers, audits, outbox }
        },
      )

      expect(snapshot.p?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
      expect(snapshot.p?.paymentStatus).toBe(
        'LATE_SUCCESS_AFTER_EXPIRED_AMOUNT_MISMATCH',
      )
      expect(snapshot.p?.expectedIdr).toBe(1_000_000)
      expect(snapshot.p?.actualReceivedIdr).toBe(500_000)
      expect(snapshot.p?.dokuRequestId).toBe(firstReqId)
      expect(snapshot.p?.gatewayReference).toBe(orderId)
      expect(snapshot.p?.paymentChannel).toBe('QRIS')
      expect(snapshot.p?.paidAt).toBeInstanceOf(Date)

      expect(snapshot.b?.bookingStatus).toBe('EXPIRED')
      expect(snapshot.b?.settlementStatus).toBe('UNPAID')
      expect(snapshot.b?.webVoucherCode).toBeNull()
      expect(snapshot.h?.holdStatus).toBe('RELEASED')
      expect(snapshot.s?.committedCapacity).toBe(0)
      expect(snapshot.ledgers).toHaveLength(0)
      expect(snapshot.audits).toHaveLength(0)
      expect(snapshot.outbox).toHaveLength(0)
    })

    it('13. REJECTED+EXPIRED payment with authenticated non-IDR currency becomes durable MANUAL_REVIEW with actualReceivedIdr=null and zero side effects', async () => {
      const dbClient = getRuntimeDb()
      const orderId = `ES-DS-${bookingLateMismatchCurrId.slice(0, 8).toUpperCase()}`
      const firstReqId = `req-late-curr-1-${runTag}`
      const secondReqId = `req-late-curr-2-${runTag}`
      let enqueuedCount = 0

      const verifyWebhook = (input: Parameters<typeof verifyDokuWebhook>[0]) =>
        verifyDokuWebhook(input, {
          config: {
            clientId: TEST_CLIENT_ID,
            secretKey: TEST_SECRET,
            baseUrl: 'https://api-sandbox.doku.com',
          },
        })

      const res = await handleDokuWebhookPost(
        buildSignedWebhookReq(orderId, firstReqId, 65, 'USD'),
        {
          dbClient,
          enqueueJob: async () => {
            enqueuedCount++
            return 'unused-job-id'
          },
          verifyWebhook,
        },
      )

      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        ok: true,
        manualReview: true,
        reason: 'LATE_SUCCESS_AFTER_EXPIRED_CURRENCY_MISMATCH',
      })

      const dupNew = await handleDokuWebhookPost(
        buildSignedWebhookReq(orderId, secondReqId, 1_000_000, 'IDR'),
        {
          dbClient,
          enqueueJob: async () => {
            enqueuedCount++
            return 'unused-job-id'
          },
          verifyWebhook,
        },
      )
      expect(dupNew.status).toBe(200)
      expect(await dupNew.json()).toEqual({
        ok: true,
        idempotent: true,
        reconciliationStatus: 'MANUAL_REVIEW',
      })
      expect(enqueuedCount).toBe(0)

      const snapshot = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) => {
          const [p] = await tx
            .select()
            .from(payments)
            .where(eq(payments.bookingId, bookingLateMismatchCurrId))
          const [b] = await tx
            .select()
            .from(bookings)
            .where(eq(bookings.id, bookingLateMismatchCurrId))
          const [h] = await tx
            .select()
            .from(inventoryHolds)
            .where(eq(inventoryHolds.bookingId, bookingLateMismatchCurrId))
          const [s] = await tx
            .select()
            .from(availabilitySchedules)
            .where(eq(availabilitySchedules.id, schedLateMismatchCurr))
          const ledgers = await tx
            .select()
            .from(ledgerEntries)
            .where(eq(ledgerEntries.bookingId, bookingLateMismatchCurrId))
          const audits = await tx
            .select()
            .from(bookingStatusAuditLogs)
            .where(eq(bookingStatusAuditLogs.bookingId, bookingLateMismatchCurrId))
          const outbox = await tx
            .select()
            .from(notificationsOutbox)
            .where(eq(notificationsOutbox.bookingId, bookingLateMismatchCurrId))
          return { p, b, h, s, ledgers, audits, outbox }
        },
      )

      expect(snapshot.p?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
      expect(snapshot.p?.paymentStatus).toBe(
        'LATE_SUCCESS_AFTER_EXPIRED_CURRENCY_MISMATCH',
      )
      expect(snapshot.p?.expectedIdr).toBe(1_000_000)
      expect(snapshot.p?.actualReceivedIdr).toBeNull()
      expect(snapshot.p?.dokuRequestId).toBe(firstReqId)
      expect(snapshot.p?.gatewayReference).toBe(orderId)
      expect(snapshot.p?.paymentChannel).toBe('QRIS')
      expect(snapshot.p?.paidAt).toBeInstanceOf(Date)

      expect(snapshot.b?.bookingStatus).toBe('EXPIRED')
      expect(snapshot.b?.settlementStatus).toBe('UNPAID')
      expect(snapshot.b?.webVoucherCode).toBeNull()
      expect(snapshot.h?.holdStatus).toBe('RELEASED')
      expect(snapshot.s?.committedCapacity).toBe(0)
      expect(snapshot.ledgers).toHaveLength(0)
      expect(snapshot.audits).toHaveLength(0)
      expect(snapshot.outbox).toHaveLength(0)
    })

    it('14. concurrent late mismatched webhooks and worker reconciliation preserve single durable MANUAL_REVIEW evidence in PostgreSQL', async () => {
      const dbClient = getRuntimeDb()
      const orderId = `ES-DS-${bookingLateConcurrentMismatchId.slice(0, 8).toUpperCase()}`
      const req1 = `req-late-conc-1-${runTag}`
      const req2 = `req-late-conc-2-${runTag}`

      const verifyWebhook = (input: Parameters<typeof verifyDokuWebhook>[0]) =>
        verifyDokuWebhook(input, {
          config: {
            clientId: TEST_CLIENT_ID,
            secretKey: TEST_SECRET,
            baseUrl: 'https://api-sandbox.doku.com',
          },
        })

      await Promise.all([
        handleDokuWebhookPost(
          buildSignedWebhookReq(orderId, req1, 750_000, 'IDR'),
          { dbClient, enqueueJob: async () => null, verifyWebhook },
        ),
        handleDokuWebhookPost(
          buildSignedWebhookReq(orderId, req2, 850_000, 'IDR'),
          { dbClient, enqueueJob: async () => null, verifyWebhook },
        ),
        handleDokuReconcileJob(dbClient, {
          queryTransactionStatus: async (ref) => ({
            gatewayReference: ref,
            paymentStatus: 'EXPIRED',
            amountIdr: 0n,
            splitSettlementStatus: 'NOT_APPLICABLE',
          }),
          enqueueJob: async () => null,
        }),
      ])

      const [p] = await withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) =>
          tx
            .select()
            .from(payments)
            .where(eq(payments.bookingId, bookingLateConcurrentMismatchId)),
      )

      expect(p?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
      expect(p?.paymentStatus).toBe(
        'LATE_SUCCESS_AFTER_EXPIRED_AMOUNT_MISMATCH',
      )
      expect(p?.expectedIdr).toBe(1_000_000)
      expect([750_000, 850_000]).toContain(p?.actualReceivedIdr)
      expect([req1, req2]).toContain(p?.dokuRequestId)
    })
  },
)
