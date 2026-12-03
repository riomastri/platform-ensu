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
import { releaseHoldTx } from '@encounter/domain/inventory'
import { releaseItineraryCreditTx } from '@encounter/domain/itineraries'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { reconcileWiseManualCore } from './wise-reconciliation.server'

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

describe.skipIf(!pgAvailable)(
  'PostgreSQL FORCE RLS Wise manual reconciliation & concurrent settlement integration',
  () => {
    const runTag = randomUUID().slice(0, 8)
    const travelerId = `test-ws-traveler-${runTag}`
    const adminId = `test-ws-admin-${runTag}`
    const orgId = `test-ws-org-${runTag}`

    const provinceId = randomUUID()
    const regionId = randomUUID()
    const hubId = randomUUID()
    const supplierId = randomUUID()
    const expId = randomUUID()
    const itineraryId = randomUUID()

    const schedValid = randomUUID()
    const schedExpiredHold = randomUUID()
    const schedRollback = randomUUID()
    const schedConcurrent = randomUUID()
    const schedTimeoutRace = randomUUID()

    const bookingValidId = randomUUID()
    const bookingExpiredHoldId = randomUUID()
    const bookingMissingHoldId = randomUUID()
    const bookingReleasedHoldId = randomUUID()
    const bookingRollbackId = randomUUID()
    const bookingConcurrentId = randomUUID()
    const bookingTimeoutRaceId = randomUUID()

    const allBookingIds = [
      bookingValidId,
      bookingExpiredHoldId,
      bookingMissingHoldId,
      bookingReleasedHoldId,
      bookingRollbackId,
      bookingConcurrentId,
      bookingTimeoutRaceId,
    ]

    const creditValidOrderId = randomUUID()
    const creditRollbackOrderId = randomUUID()
    const creditTimeoutOrderId = randomUUID()

    const payValidId = randomUUID()
    const payExpiredHoldId = randomUUID()
    const payMissingHoldId = randomUUID()
    const payReleasedHoldId = randomUUID()
    const payRollbackId = randomUUID()
    const payConcurrentWiseId = randomUUID()
    const payTimeoutRaceId = randomUUID()

    function getRuntimeDb() {
      if (!pool) {
        throw new Error('PostgreSQL test pool is not initialized')
      }
      return drizzle({ client: pool, schema })
    }

    function makeBookingRow(id: string, pdfCreditAppliedIdr = 0) {
      return {
        id,
        bookingCode: `ES-WS-${id.slice(0, 8).toUpperCase()}`,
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
        pdfCreditAppliedIdr,
        netPayableIdr: 1_000_000 - pdfCreditAppliedIdr,
        commissionRateBps: 0,
        platformCommissionIdr: 0,
        supplierNetIdr: 0,
        communityShareIdr: 0,
        assumedMdrCeilingIdr: 0,
        affiliateCommissionIdr: 0,
        cancelPolicySnapshotJson: { policy: 'standard' },
        productPolicyVersion: 1,
        bookingStatus: 'AWAITING_PAYMENT' as const,
      }
    }

    beforeAll(async () => {
      const dbClient = getRuntimeDb()
      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(user).values([
          {
            id: travelerId,
            name: 'WS Traveler',
            email: `ws-traveler-${runTag}@example.test`,
            emailVerified: true,
            role: 'traveler',
          },
          {
            id: adminId,
            name: 'WS Admin',
            email: `ws-admin-${runTag}@example.test`,
            emailVerified: true,
            role: 'admin',
          },
        ])

        await tx.insert(organization).values({
          id: orgId,
          name: `WS Org ${runTag}`,
          slug: `ws-org-${runTag}`,
        })

        await tx.insert(provinces).values({
          id: provinceId,
          slug: `ws-prov-${runTag}`,
          nameId: 'Provinsi WS',
          nameEn: 'WS Province',
          expansionWave: 1,
          isBookable: true,
        })

        await tx.insert(regions).values({
          id: regionId,
          provinceId,
          slug: `ws-region-${runTag}`,
          nameId: 'Kabupaten WS',
          nameEn: 'WS Region',
          adminType: 'kabupaten',
          expansionWave: 1,
        })

        await tx.execute(
          sql`INSERT INTO public.transit_hubs (id, province_id, hub_type, code, name, geom, weather_zone_id, requires_h_minus_1)
              VALUES (${hubId}::uuid, ${provinceId}::uuid, 'airport', ${`WSH-${runTag}`}, 'WS Hub', ST_GeogFromText('SRID=4326;POINT(100.3543 -0.9471)'), 'WIB-1', false)`,
        )

        await tx.insert(suppliers).values({
          id: supplierId,
          organizationId: orgId,
          displayName: `WS Supplier ${runTag}`,
          kybStatus: 'APPROVED',
          isActive: true,
          isUrgentApproved: false,
          bankAccountSettlementId: 'bank-ws-1',
        })

        await tx.insert(experiences).values({
          id: expId,
          supplierId,
          regionId,
          transitHubId: hubId,
          slug: `ws-exp-${runTag}`,
          category: 'guided-experience',
          titleId: 'Uji WS',
          titleEn: 'WS Test Experience',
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

        await tx.insert(itineraryProducts).values({
          id: itineraryId,
          slug: `ws-itin-${runTag}`,
          titleId: 'Itin WS',
          titleEn: 'WS Itin',
          summaryId: 'Ringkasan',
          summaryEn: 'Summary',
          priceIdr: 100_000,
          isActive: true,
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
          { ...schedBase, id: schedValid, serviceDate: '2026-12-20', slotLabel: 'val' },
          { ...schedBase, id: schedExpiredHold, serviceDate: '2026-12-21', slotLabel: 'exp' },
          { ...schedBase, id: schedRollback, serviceDate: '2026-12-22', slotLabel: 'rb' },
          { ...schedBase, id: schedConcurrent, serviceDate: '2026-12-23', slotLabel: 'con' },
          { ...schedBase, id: schedTimeoutRace, serviceDate: '2026-12-24', slotLabel: 'to' },
        ])

        await tx.insert(bookings).values([
          makeBookingRow(bookingValidId, 100_000),
          makeBookingRow(bookingExpiredHoldId),
          makeBookingRow(bookingMissingHoldId),
          makeBookingRow(bookingReleasedHoldId),
          makeBookingRow(bookingRollbackId, 100_000),
          makeBookingRow(bookingConcurrentId),
          makeBookingRow(bookingTimeoutRaceId, 100_000),
        ])

        await tx.insert(itineraryOrders).values([
          {
            id: creditValidOrderId,
            userId: travelerId,
            itineraryProductId: itineraryId,
            orderStatus: 'PDF_READY',
            creditStatus: 'RESERVED',
            creditedToBookingId: bookingValidId,
          },
          {
            id: creditRollbackOrderId,
            userId: travelerId,
            itineraryProductId: itineraryId,
            orderStatus: 'PDF_READY',
            creditStatus: 'RESERVED',
            creditedToBookingId: bookingRollbackId,
          },
          {
            id: creditTimeoutOrderId,
            userId: travelerId,
            itineraryProductId: itineraryId,
            orderStatus: 'PDF_READY',
            creditStatus: 'RESERVED',
            creditedToBookingId: bookingTimeoutRaceId,
          },
        ])

        const futureExp = new Date(Date.now() + 60 * 60 * 1000)
        const pastExp = new Date(Date.now() - 60 * 1000)

        const holdValidId = randomUUID()
        const holdExpiredId = randomUUID()
        const holdReleasedId = randomUUID()
        const holdRollbackId = randomUUID()
        const holdConcurrentId = randomUUID()
        const holdTimeoutRaceId = randomUUID()

        await tx.insert(inventoryHolds).values([
          {
            id: holdValidId,
            bookingId: bookingValidId,
            holdStatus: 'ACTIVE',
            expiresAt: futureExp,
          },
          {
            id: holdExpiredId,
            bookingId: bookingExpiredHoldId,
            holdStatus: 'ACTIVE',
            expiresAt: pastExp,
          },
          {
            id: holdReleasedId,
            bookingId: bookingReleasedHoldId,
            holdStatus: 'RELEASED',
            expiresAt: futureExp,
            releasedAt: new Date(),
          },
          {
            id: holdRollbackId,
            bookingId: bookingRollbackId,
            holdStatus: 'ACTIVE',
            expiresAt: futureExp,
          },
          {
            id: holdConcurrentId,
            bookingId: bookingConcurrentId,
            holdStatus: 'ACTIVE',
            expiresAt: futureExp,
          },
          {
            id: holdTimeoutRaceId,
            bookingId: bookingTimeoutRaceId,
            holdStatus: 'ACTIVE',
            expiresAt: futureExp,
          },
        ])

        await tx.insert(inventoryHoldSchedules).values([
          { holdId: holdValidId, scheduleId: schedValid, quantity: 2 },
          { holdId: holdExpiredId, scheduleId: schedExpiredHold, quantity: 2 },
          { holdId: holdReleasedId, scheduleId: schedExpiredHold, quantity: 2 },
          { holdId: holdRollbackId, scheduleId: schedRollback, quantity: 2 },
          { holdId: holdConcurrentId, scheduleId: schedConcurrent, quantity: 2 },
          { holdId: holdTimeoutRaceId, scheduleId: schedTimeoutRace, quantity: 2 },
        ])

        await tx.insert(payments).values([
          {
            id: payValidId,
            bookingId: bookingValidId,
            provider: 'wise',
            paymentChannel: 'WISE_BANK_TRANSFER',
            wiseRefCode: `WS-VAL-${runTag.toUpperCase()}`,
            idempotencyKey: `idem-ws-val-${runTag}`,
            expectedIdr: 900_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'PENDING',
          },
          {
            id: payExpiredHoldId,
            bookingId: bookingExpiredHoldId,
            provider: 'wise',
            paymentChannel: 'WISE_BANK_TRANSFER',
            wiseRefCode: `WS-EXP-${runTag.toUpperCase()}`,
            idempotencyKey: `idem-ws-exp-${runTag}`,
            expectedIdr: 1_000_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'PENDING',
          },
          {
            id: payMissingHoldId,
            bookingId: bookingMissingHoldId,
            provider: 'wise',
            paymentChannel: 'WISE_BANK_TRANSFER',
            wiseRefCode: `WS-MIS-${runTag.toUpperCase()}`,
            idempotencyKey: `idem-ws-mis-${runTag}`,
            expectedIdr: 1_000_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'PENDING',
          },
          {
            id: payReleasedHoldId,
            bookingId: bookingReleasedHoldId,
            provider: 'wise',
            paymentChannel: 'WISE_BANK_TRANSFER',
            wiseRefCode: `WS-REL-${runTag.toUpperCase()}`,
            idempotencyKey: `idem-ws-rel-${runTag}`,
            expectedIdr: 1_000_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'PENDING',
          },
          {
            id: payRollbackId,
            bookingId: bookingRollbackId,
            provider: 'wise',
            paymentChannel: 'WISE_BANK_TRANSFER',
            wiseRefCode: `WS-RB-${runTag.toUpperCase()}`,
            idempotencyKey: `idem-ws-rb-${runTag}`,
            expectedIdr: 900_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'PENDING',
          },
          {
            id: payConcurrentWiseId,
            bookingId: bookingConcurrentId,
            provider: 'wise',
            paymentChannel: 'WISE_BANK_TRANSFER',
            wiseRefCode: `WS-CON-${runTag.toUpperCase()}`,
            idempotencyKey: `idem-ws-con-${runTag}`,
            expectedIdr: 1_000_000,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'PENDING',
          },
          {
            id: payTimeoutRaceId,
            bookingId: bookingTimeoutRaceId,
            provider: 'wise',
            paymentChannel: 'WISE_BANK_TRANSFER',
            wiseRefCode: `WS-TO-${runTag.toUpperCase()}`,
            idempotencyKey: `idem-ws-to-${runTag}`,
            expectedIdr: 900_000,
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
          .delete(itineraryOrders)
          .where(
            inArray(itineraryOrders.id, [
              creditValidOrderId,
              creditRollbackOrderId,
              creditTimeoutOrderId,
            ]),
          )
        await tx
          .delete(inventoryHolds)
          .where(inArray(inventoryHolds.bookingId, allBookingIds))
        await tx.delete(bookings).where(inArray(bookings.id, allBookingIds))
        await tx
          .delete(availabilitySchedules)
          .where(eq(availabilitySchedules.experienceId, expId))
        await tx
          .delete(itineraryProducts)
          .where(eq(itineraryProducts.id, itineraryId))
        await tx.delete(experiences).where(eq(experiences.id, expId))
        await tx.delete(suppliers).where(eq(suppliers.id, supplierId))
        await tx.execute(
          sql`DELETE FROM public.transit_hubs WHERE id = ${hubId}::uuid`,
        )
        await tx.delete(regions).where(eq(regions.id, regionId))
        await tx.delete(provinces).where(eq(provinces.id, provinceId))
        await tx.delete(organization).where(eq(organization.id, orgId))
        await tx.delete(user).where(inArray(user.id, [travelerId, adminId]))
      })
      await pool.end()
    })

    it('1. reports the actual PostgreSQL role and FORCE RLS admin context', async () => {
      const dbClient = getRuntimeDb()
      const ctx = await withTenantContext(
        dbClient,
        { actorRole: 'admin', userId: adminId },
        async (tx) => {
          const r = await tx.execute<{
            current_user: string
            actor_role: string | null
          }>(
            sql`SELECT current_user, current_setting('app.actor_role', true) AS actor_role`,
          )
          return r.rows[0]
        },
      )
      console.info('[pg-wise-integration] role/rls:', ctx)
      expect(ctx?.current_user).toBe('app_runtime')
      expect(ctx?.actor_role).toBe('admin')
    })

    it('2. reconciles valid Wise 1P payment with credit redemption, CASH_WISE_BANK ledger, voucher, audit, outbox, and jobs', async () => {
      const dbClient = getRuntimeDb()
      const enqueued: string[] = []

      const res = await reconcileWiseManualCore(
        {
          paymentId: payValidId,
          receivedRefCode: `WS-VAL-${runTag.toUpperCase()}`,
          actualReceivedIdr: 900_000,
        },
        { userId: adminId, role: 'admin' },
        {
          dbClient,
          enqueueJob: async (_tx, queue) => {
            enqueued.push(queue)
            return `job-${enqueued.length}`
          },
        },
      )

      expect(res).toMatchObject({
        status: 'MATCHED',
        bookingConfirmed: true,
        bookingId: bookingValidId,
      })
      expect(enqueued).toEqual(['voucher.generate-pdf', 'notify.dispatch'])

      const snap = await withTenantContext(
        dbClient,
        { actorRole: 'admin', userId: adminId },
        async (tx) => {
          const [b] = await tx
            .select()
            .from(bookings)
            .where(eq(bookings.id, bookingValidId))
          const [p] = await tx
            .select()
            .from(payments)
            .where(eq(payments.id, payValidId))
          const [h] = await tx
            .select()
            .from(inventoryHolds)
            .where(eq(inventoryHolds.bookingId, bookingValidId))
          const [s] = await tx
            .select()
            .from(availabilitySchedules)
            .where(eq(availabilitySchedules.id, schedValid))
          const [o] = await tx
            .select()
            .from(itineraryOrders)
            .where(eq(itineraryOrders.id, creditValidOrderId))
          const ledgers = await tx
            .select()
            .from(ledgerEntries)
            .where(eq(ledgerEntries.bookingId, bookingValidId))
          const audits = await tx
            .select()
            .from(bookingStatusAuditLogs)
            .where(eq(bookingStatusAuditLogs.bookingId, bookingValidId))
          const outbox = await tx
            .select()
            .from(notificationsOutbox)
            .where(eq(notificationsOutbox.bookingId, bookingValidId))
          return { b, p, h, s, o, ledgers, audits, outbox }
        },
      )

      expect(snap.b?.bookingStatus).toBe('BOOKING_CONFIRMED')
      expect(snap.b?.settlementStatus).toBe('HELD')
      expect(snap.b?.webVoucherCode).toBeTruthy()
      expect(snap.b?.webVoucherToken).toBeTruthy()
      expect(snap.p?.paymentReconciliationStatus).toBe('MATCHED')
      expect(snap.p?.paymentStatus).toBe('PAID')
      expect(snap.h?.holdStatus).toBe('COMMITTED')
      expect(snap.s?.committedCapacity).toBe(2)
      expect(snap.o?.creditStatus).toBe('REDEEMED')
      expect(
        snap.ledgers.some(
          (l) =>
            l.accountCode === 'CASH_WISE_BANK' &&
            l.direction === 'DEBIT' &&
            l.amountIdr === 900_000,
        ),
      ).toBe(true)
      expect(snap.audits).toHaveLength(1)
      expect(snap.outbox).toHaveLength(1)
    })

    it.each([
      {
        name: 'expired hold',
        paymentId: payExpiredHoldId,
        bookingId: bookingExpiredHoldId,
        ref: `WS-EXP-${runTag.toUpperCase()}`,
        reason: 'HOLD_EXPIRED',
      },
      {
        name: 'missing hold',
        paymentId: payMissingHoldId,
        bookingId: bookingMissingHoldId,
        ref: `WS-MIS-${runTag.toUpperCase()}`,
        reason: 'HOLD_NOT_FOUND',
      },
      {
        name: 'released hold',
        paymentId: payReleasedHoldId,
        bookingId: bookingReleasedHoldId,
        ref: `WS-REL-${runTag.toUpperCase()}`,
        reason: 'HOLD_NOT_ACTIVE',
      },
    ])(
      '3. routes $name to durable MANUAL_REVIEW without confirming booking',
      async ({ paymentId, bookingId, ref, reason }) => {
        const dbClient = getRuntimeDb()
        const res = await reconcileWiseManualCore(
          {
            paymentId,
            receivedRefCode: ref,
            actualReceivedIdr: 1_000_000,
          },
          { userId: adminId, role: 'admin' },
          {
            dbClient,
            enqueueJob: async () => 'unused',
          },
        )

        expect(res).toMatchObject({
          status: 'MANUAL_REVIEW',
          reason,
        })

        const [p] = await withTenantContext(
          dbClient,
          { actorRole: 'admin', userId: adminId },
          async (tx) =>
            tx.select().from(payments).where(eq(payments.id, paymentId)),
        )
        const [b] = await withTenantContext(
          dbClient,
          { actorRole: 'admin', userId: adminId },
          async (tx) =>
            tx.select().from(bookings).where(eq(bookings.id, bookingId)),
        )

        expect(p?.paymentReconciliationStatus).toBe('MANUAL_REVIEW')
        expect(p?.paymentStatus).toBe(`MANUAL_REVIEW_${reason}`)
        expect(b?.bookingStatus).toBe('AWAITING_PAYMENT')
      },
    )

    it('4. rolls back inventory commitment, credit redemption, booking, payment, ledger, audit, and outbox on mid-transaction failure', async () => {
      const dbClient = getRuntimeDb()

      await expect(
        reconcileWiseManualCore(
          {
            paymentId: payRollbackId,
            receivedRefCode: `WS-RB-${runTag.toUpperCase()}`,
            actualReceivedIdr: 900_000,
          },
          { userId: adminId, role: 'admin' },
          {
            dbClient,
            enqueueJob: async () => {
              throw new Error('Simulated pg-boss failure after Wise hold commit')
            },
          },
        ),
      ).rejects.toThrow('Simulated pg-boss failure')

      const snap = await withTenantContext(
        dbClient,
        { actorRole: 'admin', userId: adminId },
        async (tx) => {
          const [b] = await tx
            .select()
            .from(bookings)
            .where(eq(bookings.id, bookingRollbackId))
          const [p] = await tx
            .select()
            .from(payments)
            .where(eq(payments.id, payRollbackId))
          const [h] = await tx
            .select()
            .from(inventoryHolds)
            .where(eq(inventoryHolds.bookingId, bookingRollbackId))
          const [s] = await tx
            .select()
            .from(availabilitySchedules)
            .where(eq(availabilitySchedules.id, schedRollback))
          const [o] = await tx
            .select()
            .from(itineraryOrders)
            .where(eq(itineraryOrders.id, creditRollbackOrderId))
          const ledgers = await tx
            .select()
            .from(ledgerEntries)
            .where(eq(ledgerEntries.bookingId, bookingRollbackId))
          return { b, p, h, s, o, ledgers }
        },
      )

      expect(snap.b?.bookingStatus).toBe('AWAITING_PAYMENT')
      expect(snap.p?.paymentReconciliationStatus).toBe('PENDING')
      expect(snap.h?.holdStatus).toBe('ACTIVE')
      expect(snap.s?.committedCapacity).toBe(0)
      expect(snap.o?.creditStatus).toBe('RESERVED')
      expect(snap.ledgers).toHaveLength(0)
    })

    it('5. concurrent Wise settlement attempts on the same payment serialize cleanly with idempotency and no duplicate confirmation', async () => {
      const dbClient = getRuntimeDb()
      const enqueued: string[] = []

      const [resA, resB] = await Promise.all([
        reconcileWiseManualCore(
          {
            paymentId: payConcurrentWiseId,
            receivedRefCode: `WS-CON-${runTag.toUpperCase()}`,
            actualReceivedIdr: 1_000_000,
          },
          { userId: adminId, role: 'admin' },
          {
            dbClient,
            enqueueJob: async (_tx, queue) => {
              enqueued.push(queue)
              return `job-wise-a-${enqueued.length}`
            },
          },
        ),
        reconcileWiseManualCore(
          {
            paymentId: payConcurrentWiseId,
            receivedRefCode: `WS-CON-${runTag.toUpperCase()}`,
            actualReceivedIdr: 1_000_000,
          },
          { userId: adminId, role: 'admin' },
          {
            dbClient,
            enqueueJob: async (_tx, queue) => {
              enqueued.push(queue)
              return `job-wise-b-${enqueued.length}`
            },
          },
        ),
      ])

      const results = [resA, resB]
      const confirmedResults = results.filter(
        (r) => r.status === 'MATCHED' && r.bookingConfirmed === true,
      )
      const idempotentResults = results.filter(
        (r) => r.status === 'MATCHED' && r.idempotent === true,
      )

      expect(confirmedResults).toHaveLength(1)
      expect(idempotentResults).toHaveLength(1)
      expect(enqueued).toEqual(['voucher.generate-pdf', 'notify.dispatch'])

      const snap = await withTenantContext(
        dbClient,
        { actorRole: 'admin', userId: adminId },
        async (tx) => {
          const [b] = await tx
            .select()
            .from(bookings)
            .where(eq(bookings.id, bookingConcurrentId))
          const [s] = await tx
            .select()
            .from(availabilitySchedules)
            .where(eq(availabilitySchedules.id, schedConcurrent))
          const payRows = await tx
            .select()
            .from(payments)
            .where(eq(payments.bookingId, bookingConcurrentId))
          const ledgers = await tx
            .select()
            .from(ledgerEntries)
            .where(eq(ledgerEntries.bookingId, bookingConcurrentId))
          const audits = await tx
            .select()
            .from(bookingStatusAuditLogs)
            .where(eq(bookingStatusAuditLogs.bookingId, bookingConcurrentId))
          const outbox = await tx
            .select()
            .from(notificationsOutbox)
            .where(eq(notificationsOutbox.bookingId, bookingConcurrentId))
          return { b, s, payRows, ledgers, audits, outbox }
        },
      )

      expect(snap.b?.bookingStatus).toBe('BOOKING_CONFIRMED')
      expect(snap.s?.committedCapacity).toBe(2)
      expect(snap.payRows).toHaveLength(1)
      expect(snap.payRows[0]?.paymentReconciliationStatus).toBe('MATCHED')
      expect(snap.payRows[0]?.paymentStatus).toBe('PAID')
      expect(
        snap.ledgers.filter(
          (l) =>
            l.accountCode === 'CASH_WISE_BANK' &&
            l.direction === 'DEBIT' &&
            l.amountIdr === 1_000_000,
        ),
      ).toHaveLength(1)
      expect(snap.audits).toHaveLength(1)
      expect(snap.outbox).toHaveLength(1)
    })

    it('6. payment timeout and payment finalization serialize cleanly on booking lock without deadlock', async () => {
      const dbClient = getRuntimeDb()

      const timeoutPromise = withTenantContext(
        dbClient,
        { actorRole: 'worker' },
        async (tx) => {
          const [b] = await tx
            .select()
            .from(bookings)
            .where(eq(bookings.id, bookingTimeoutRaceId))
            .for('update')
            .limit(1)
          if (!b || b.bookingStatus !== 'AWAITING_PAYMENT') return 'SKIPPED'
          await releaseHoldTx(tx, b.id)
          await releaseItineraryCreditTx(tx, b.id)
          await tx
            .update(bookings)
            .set({ bookingStatus: 'EXPIRED' })
            .where(
              and(
                eq(bookings.id, b.id),
                eq(bookings.bookingStatus, 'AWAITING_PAYMENT'),
              ),
            )
          return 'EXPIRED'
        },
      )

      const wisePromise = reconcileWiseManualCore(
        {
          paymentId: payTimeoutRaceId,
          receivedRefCode: `WS-TO-${runTag.toUpperCase()}`,
          actualReceivedIdr: 900_000,
        },
        { userId: adminId, role: 'admin' },
        {
          dbClient,
          enqueueJob: async () => 'job-to',
        },
      )

      const [timeoutOutcome, wiseOutcome] = await Promise.all([
        timeoutPromise,
        wisePromise,
      ])

      expect(['EXPIRED', 'SKIPPED']).toContain(timeoutOutcome)
      if (timeoutOutcome === 'EXPIRED') {
        expect(wiseOutcome.status).toBe('MANUAL_REVIEW')
      } else {
        expect(wiseOutcome.status).toBe('MATCHED')
      }
    })
  },
)
