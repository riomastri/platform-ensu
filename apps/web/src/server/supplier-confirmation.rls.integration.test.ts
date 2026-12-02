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
  notificationsOutbox,
  organization,
  provinces,
  regions,
  supplierKybDocs,
  suppliers,
  user,
  withTenantContext,
} from '@encounter/db'
import * as schema from '@encounter/db/schema'
import { eq, inArray, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { confirmSupplierBookingCore } from '#/server/supplier-confirmation.server'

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
    const testPool = createDbPool(4, databaseUrl)
    await testPool.query('SELECT 1')
    pool = testPool
    pgAvailable = true
  } catch {
    pgAvailable = false
  }
}

describe.skipIf(!pgAvailable)(
  'PostgreSQL FORCE RLS supplier booking confirmation integration (app_runtime)',
  () => {
    const runTag = randomUUID().slice(0, 8)
    const fixedNow = new Date('2026-12-02T10:00:00Z')

    const travelerId = `test-sc-traveler-${runTag}`
    const supplierUserId = `test-sc-sup-user-${runTag}`
    const otherSupplierUserId = `test-sc-other-user-${runTag}`
    const orgId = `test-sc-org-${runTag}`
    const otherOrgId = `test-sc-other-org-${runTag}`

    const provinceId = randomUUID()
    const regionId = randomUUID()
    const hubId = randomUUID()
    const supplierId = randomUUID()
    const otherSupplierId = randomUUID()

    const stdExpId = randomUUID()
    const highRiskExpId = randomUUID()
    const pausedExpId = randomUUID()
    const frozenExpId = randomUUID()
    const blockedExpId = randomUUID()

    const schedStd1 = randomUUID()
    const schedStd2 = randomUUID()
    const schedHr1 = randomUUID()
    const schedPaused1 = randomUUID()
    const schedFrozen1 = randomUUID()
    const schedBlocked1 = randomUUID()

    const bookingStdId = randomUUID()
    const bookingConcurrentId = randomUUID()
    const bookingHrId = randomUUID()
    const bookingPausedId = randomUUID()
    const bookingFrozenId = randomUUID()
    const bookingBlockedId = randomUUID()
    const bookingInsufficientId = randomUUID()

    const kybDocId = randomUUID()

    const allBookingIds = [
      bookingStdId,
      bookingConcurrentId,
      bookingHrId,
      bookingPausedId,
      bookingFrozenId,
      bookingBlockedId,
      bookingInsufficientId,
    ]

    function getRuntimeDb() {
      if (!pool) {
        throw new Error('PostgreSQL test pool is not initialized')
      }
      return drizzle({ client: pool, schema })
    }

    function makeBookingRow(id: string, experienceId: string, paxCount = 2) {
      return {
        id,
        bookingCode: `ES-SC-${id.slice(0, 8).toUpperCase()}`,
        userId: travelerId,
        experienceId,
        supplierId,
        serviceStartDate: '2026-12-20',
        serviceEndDate:
          experienceId === stdExpId ? '2026-12-21' : '2026-12-20',
        scheduledEndAt: new Date('2026-12-21T10:00:00Z'),
        operatorTier: '3P' as const,
        bookedPaxCount: paxCount,
        bookedUnitCount: 1,
        unitPriceIdr: 500_000,
        grossTotalIdr: 500_000 * paxCount,
        pdfCreditAppliedIdr: 0,
        netPayableIdr: 500_000 * paxCount,
        commissionRateBps: 2000,
        platformCommissionIdr: 100_000 * paxCount,
        supplierNetIdr: 400_000 * paxCount,
        communityShareIdr: 0,
        assumedMdrCeilingIdr: 0,
        affiliateCommissionIdr: 0,
        cancelPolicySnapshotJson: { policy: 'standard' },
        productPolicyVersion: 1,
        bookingStatus: 'SUPPLIER_REVIEW' as const,
      }
    }

    beforeAll(async () => {
      const dbClient = getRuntimeDb()
      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(user).values([
          {
            id: travelerId,
            name: 'SC Traveler',
            email: `sc-traveler-${runTag}@example.test`,
            emailVerified: true,
            role: 'traveler',
          },
          {
            id: supplierUserId,
            name: 'SC Supplier User',
            email: `sc-supplier-${runTag}@example.test`,
            emailVerified: true,
            role: 'traveler',
          },
          {
            id: otherSupplierUserId,
            name: 'SC Other Supplier User',
            email: `sc-other-${runTag}@example.test`,
            emailVerified: true,
            role: 'traveler',
          },
        ])

        await tx.insert(organization).values([
          {
            id: orgId,
            name: `SC Org ${runTag}`,
            slug: `sc-org-${runTag}`,
          },
          {
            id: otherOrgId,
            name: `SC Other Org ${runTag}`,
            slug: `sc-other-org-${runTag}`,
          },
        ])

        await tx.insert(provinces).values({
          id: provinceId,
          slug: `sc-prov-${runTag}`,
          nameId: 'Provinsi SC',
          nameEn: 'SC Province',
          expansionWave: 1,
          isBookable: true,
        })

        await tx.insert(regions).values({
          id: regionId,
          provinceId,
          slug: `sc-region-${runTag}`,
          nameId: 'Kabupaten SC',
          nameEn: 'SC Region',
          adminType: 'kabupaten',
          expansionWave: 1,
        })

        await tx.execute(
          sql`INSERT INTO public.transit_hubs (id, province_id, hub_type, code, name, geom, weather_zone_id, requires_h_minus_1)
              VALUES (${hubId}::uuid, ${provinceId}::uuid, 'airport', ${`SCH-${runTag}`}, 'SC Hub', ST_GeogFromText('SRID=4326;POINT(100.3543 -0.9471)'), 'WIB-1', false)`,
        )

        await tx.insert(suppliers).values([
          {
            id: supplierId,
            organizationId: orgId,
            displayName: `SC Supplier ${runTag}`,
            kybStatus: 'APPROVED',
            isActive: true,
            isUrgentApproved: false,
            bankAccountSettlementId: 'bank-sc-1',
          },
          {
            id: otherSupplierId,
            organizationId: otherOrgId,
            displayName: `SC Other Supplier ${runTag}`,
            kybStatus: 'APPROVED',
            isActive: true,
            isUrgentApproved: false,
            bankAccountSettlementId: 'bank-sc-2',
          },
        ])

        const baseExp = {
          supplierId,
          regionId,
          transitHubId: hubId,
          titleId: 'Uji SC',
          titleEn: 'SC Test Experience',
          summaryId: 'Ringkasan',
          summaryEn: 'Summary',
          operatorTier: '3P' as const,
          basePriceIdr: 500_000,
          inventoryMode: 'PER_PAX' as const,
          capacityBasis: 'PAX' as const,
          minimumAdvanceHours: 24,
          supportsUrgentSla: false,
          defaultActivityEndTimeWib: '17:00:00',
          policyVersion: 1,
        }

        await tx.insert(experiences).values([
          {
            ...baseExp,
            id: stdExpId,
            slug: `sc-std-${runTag}`,
            category: 'guided-experience',
            isHighRisk: false,
            isFrozenSafety: false,
            status: 'active',
          },
          {
            ...baseExp,
            id: highRiskExpId,
            slug: `sc-hr-${runTag}`,
            category: 'nature-adventure',
            isHighRisk: true,
            isFrozenSafety: false,
            status: 'active',
          },
          {
            ...baseExp,
            id: pausedExpId,
            slug: `sc-paused-${runTag}`,
            category: 'guided-experience',
            isHighRisk: false,
            isFrozenSafety: false,
            status: 'paused',
          },
          {
            ...baseExp,
            id: frozenExpId,
            slug: `sc-frozen-${runTag}`,
            category: 'guided-experience',
            isHighRisk: false,
            isFrozenSafety: true,
            status: 'active',
          },
          {
            ...baseExp,
            id: blockedExpId,
            slug: `gunung-marapi-${runTag}`,
            category: 'nature-adventure',
            isHighRisk: false,
            isFrozenSafety: false,
            status: 'active',
          },
        ])

        await tx.insert(availabilitySchedules).values([
          {
            id: schedStd1,
            experienceId: stdExpId,
            serviceDate: '2026-12-20',
            slotLabel: 'default',
            capacityBasis: 'PAX',
            totalCapacity: 5,
            committedCapacity: 0,
            isBlackout: false,
            scheduledStartAt: new Date('2026-12-20T01:00:00Z'),
            scheduledEndAt: new Date('2026-12-20T10:00:00Z'),
          },
          {
            id: schedStd2,
            experienceId: stdExpId,
            serviceDate: '2026-12-21',
            slotLabel: 'default',
            capacityBasis: 'PAX',
            totalCapacity: 5,
            committedCapacity: 0,
            isBlackout: false,
            scheduledStartAt: new Date('2026-12-21T01:00:00Z'),
            scheduledEndAt: new Date('2026-12-21T10:00:00Z'),
          },
          {
            id: schedHr1,
            experienceId: highRiskExpId,
            serviceDate: '2026-12-20',
            slotLabel: 'default',
            capacityBasis: 'PAX',
            totalCapacity: 5,
            committedCapacity: 0,
            isBlackout: false,
            scheduledStartAt: new Date('2026-12-20T01:00:00Z'),
            scheduledEndAt: new Date('2026-12-20T10:00:00Z'),
          },
          {
            id: schedPaused1,
            experienceId: pausedExpId,
            serviceDate: '2026-12-20',
            slotLabel: 'default',
            capacityBasis: 'PAX',
            totalCapacity: 5,
            committedCapacity: 0,
            isBlackout: false,
            scheduledStartAt: new Date('2026-12-20T01:00:00Z'),
            scheduledEndAt: new Date('2026-12-20T10:00:00Z'),
          },
          {
            id: schedFrozen1,
            experienceId: frozenExpId,
            serviceDate: '2026-12-20',
            slotLabel: 'default',
            capacityBasis: 'PAX',
            totalCapacity: 5,
            committedCapacity: 0,
            isBlackout: false,
            scheduledStartAt: new Date('2026-12-20T01:00:00Z'),
            scheduledEndAt: new Date('2026-12-20T10:00:00Z'),
          },
          {
            id: schedBlocked1,
            experienceId: blockedExpId,
            serviceDate: '2026-12-20',
            slotLabel: 'default',
            capacityBasis: 'PAX',
            totalCapacity: 5,
            committedCapacity: 0,
            isBlackout: false,
            scheduledStartAt: new Date('2026-12-20T01:00:00Z'),
            scheduledEndAt: new Date('2026-12-20T10:00:00Z'),
          },
        ])

        await tx.insert(bookings).values([
          makeBookingRow(bookingStdId, stdExpId, 2),
          makeBookingRow(bookingConcurrentId, stdExpId, 2),
          makeBookingRow(bookingHrId, highRiskExpId, 2),
          makeBookingRow(bookingPausedId, pausedExpId, 2),
          makeBookingRow(bookingFrozenId, frozenExpId, 2),
          makeBookingRow(bookingBlockedId, blockedExpId, 2),
          makeBookingRow(bookingInsufficientId, stdExpId, 10),
        ])
      })
    })

    afterAll(async () => {
      if (!pool) return
      const dbClient = getRuntimeDb()
      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx
          .delete(notificationsOutbox)
          .where(inArray(notificationsOutbox.bookingId, allBookingIds))
        await tx
          .delete(bookingStatusAuditLogs)
          .where(inArray(bookingStatusAuditLogs.bookingId, allBookingIds))
        const holds = await tx
          .select({ id: inventoryHolds.id })
          .from(inventoryHolds)
          .where(inArray(inventoryHolds.bookingId, allBookingIds))
        const holdIds = holds.map((h) => h.id)
        if (holdIds.length > 0) {
          await tx
            .delete(inventoryHoldSchedules)
            .where(inArray(inventoryHoldSchedules.holdId, holdIds))
          await tx
            .delete(inventoryHolds)
            .where(inArray(inventoryHolds.id, holdIds))
        }
        await tx.delete(bookings).where(inArray(bookings.id, allBookingIds))
        await tx
          .delete(availabilitySchedules)
          .where(
            inArray(availabilitySchedules.experienceId, [
              stdExpId,
              highRiskExpId,
              pausedExpId,
              frozenExpId,
              blockedExpId,
            ]),
          )
        await tx
          .delete(experiences)
          .where(
            inArray(experiences.id, [
              stdExpId,
              highRiskExpId,
              pausedExpId,
              frozenExpId,
              blockedExpId,
            ]),
          )
        await tx
          .delete(supplierKybDocs)
          .where(inArray(supplierKybDocs.supplierId, [supplierId, otherSupplierId]))
        await tx
          .delete(suppliers)
          .where(inArray(suppliers.id, [supplierId, otherSupplierId]))
        await tx
          .execute(sql`DELETE FROM public.transit_hubs WHERE id = ${hubId}::uuid`)
        await tx.delete(regions).where(eq(regions.id, regionId))
        await tx.delete(provinces).where(eq(provinces.id, provinceId))
        await tx
          .delete(organization)
          .where(inArray(organization.id, [orgId, otherOrgId]))
        await tx
          .delete(user)
          .where(
            inArray(user.id, [travelerId, supplierUserId, otherSupplierUserId]),
          )
      })
      await pool.end()
    })

    it('denies unrelated supplier via FORCE RLS and creates no hold', async () => {
      const dbClient = getRuntimeDb()
      const jobs: string[] = []

      const res = await confirmSupplierBookingCore(
        { bookingId: bookingStdId },
        { userId: otherSupplierUserId, supplierId: otherSupplierId },
        {
          dbClient,
          enqueueJob: async (_tx, name) => {
            jobs.push(name)
            return 'j-1'
          },
          now: () => fixedNow,
        },
      )

      expect(res).toEqual({
        ok: false,
        status: 'NOT_FOUND',
        code: 'BOOKING_NOT_FOUND_OR_UNAUTHORIZED',
        message: 'Booking not found or not authorized for this supplier.',
      })
      expect(jobs).toEqual([])
    })

    it('rejects paused, frozen-safety, blocked-destination, and insufficient-inventory bookings without holds or transitions', async () => {
      const dbClient = getRuntimeDb()
      const jobs: string[] = []
      const deps = {
        dbClient,
        enqueueJob: async (_tx: unknown, name: string) => {
          jobs.push(name)
          return 'j-1'
        },
        now: () => fixedNow,
      }

      const pausedRes = await confirmSupplierBookingCore(
        { bookingId: bookingPausedId },
        { userId: supplierUserId, supplierId },
        deps,
      )
      expect(pausedRes).toMatchObject({
        ok: false,
        code: 'EXPERIENCE_NOT_ACTIVE',
      })

      const frozenRes = await confirmSupplierBookingCore(
        { bookingId: bookingFrozenId },
        { userId: supplierUserId, supplierId },
        deps,
      )
      expect(frozenRes).toMatchObject({
        ok: false,
        code: 'EMERGENCY_FREEZE_ACTIVE',
      })

      const blockedRes = await confirmSupplierBookingCore(
        { bookingId: bookingBlockedId },
        { userId: supplierUserId, supplierId },
        deps,
      )
      expect(blockedRes).toMatchObject({
        ok: false,
        code: 'DESTINATION_BLOCKED_SAFETY',
      })

      const insufficientRes = await confirmSupplierBookingCore(
        { bookingId: bookingInsufficientId },
        { userId: supplierUserId, supplierId },
        deps,
      )
      expect(insufficientRes).toMatchObject({
        ok: false,
        code: 'INVENTORY_CONFLICT',
      })

      expect(jobs).toEqual([])

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        const holds = await tx
          .select()
          .from(inventoryHolds)
          .where(
            inArray(inventoryHolds.bookingId, [
              bookingPausedId,
              bookingFrozenId,
              bookingBlockedId,
              bookingInsufficientId,
            ]),
          )
        expect(holds).toHaveLength(0)
      })
    })

    it('enforces high-risk insurer confirmation via check_experience_insurer_confirmation under supplier RLS', async () => {
      const dbClient = getRuntimeDb()
      const jobs: string[] = []
      const deps = {
        dbClient,
        enqueueJob: async (_tx: unknown, name: string) => {
          jobs.push(name)
          return 'j-hr'
        },
        now: () => fixedNow,
      }

      const withoutInsurer = await confirmSupplierBookingCore(
        { bookingId: bookingHrId },
        { userId: supplierUserId, supplierId },
        deps,
      )
      expect(withoutInsurer).toEqual({
        ok: false,
        status: 'INELIGIBLE',
        code: 'HIGH_RISK_INSURER_CONFIRMATION_REQUIRED',
        message: 'High-risk experience requires written insurer confirmation.',
      })
      expect(jobs).toEqual([])

      // Now add written insurer confirmation
      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(supplierKybDocs).values({
          id: kybDocId,
          supplierId,
          docType: 'INSURER_WRITTEN_CONFIRMATION',
          r2PrivateKey: `private/kyb/${runTag}/insurer.pdf`,
          insurancePolicyRef: `POL-${runTag}`,
          insurerWrittenConfirmedAt: new Date('2026-11-01T00:00:00Z'),
        })
      })

      const withInsurer = await confirmSupplierBookingCore(
        { bookingId: bookingHrId },
        { userId: supplierUserId, supplierId },
        deps,
      )
      expect(withInsurer.ok).toBe(true)
      expect(jobs).toEqual(['booking.payment-timeout', 'notify.dispatch'])
    })

    it('confirms eligible booking atomically and enforces PostgreSQL FOR UPDATE concurrency safety', async () => {
      const dbClient = getRuntimeDb()
      const jobs: Array<{ queueName: string; singletonKey?: unknown }> = []

      const res = await confirmSupplierBookingCore(
        { bookingId: bookingStdId },
        { userId: supplierUserId, supplierId },
        {
          dbClient,
          enqueueJob: async (_tx, queueName, _data, options) => {
            jobs.push({ queueName, singletonKey: options?.singletonKey })
            return 'j-std'
          },
          now: () => fixedNow,
        },
      )

      expect(res.ok).toBe(true)
      expect(jobs).toEqual([
        {
          queueName: 'booking.payment-timeout',
          singletonKey: `payment-timeout:${bookingStdId}`,
        },
        {
          queueName: 'notify.dispatch',
          singletonKey: expect.stringMatching(/^notify:/),
        },
      ])

      // Verify single hold + 2 schedule rows + audit + outbox in PostgreSQL
      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        const holds = await tx
          .select()
          .from(inventoryHolds)
          .where(eq(inventoryHolds.bookingId, bookingStdId))
        expect(holds).toHaveLength(1)
        expect(holds[0]!.holdStatus).toBe('ACTIVE')

        const holdScheds = await tx
          .select()
          .from(inventoryHoldSchedules)
          .where(eq(inventoryHoldSchedules.holdId, holds[0]!.id))
        expect(holdScheds).toHaveLength(2)
        expect(holdScheds.every((s) => s.quantity === 2)).toBe(true)

        const audits = await tx
          .select()
          .from(bookingStatusAuditLogs)
          .where(eq(bookingStatusAuditLogs.bookingId, bookingStdId))
        expect(audits).toHaveLength(1)
        expect(audits[0]!.toState).toBe('AWAITING_PAYMENT')
      })

      // Real concurrent confirmation race on bookingConcurrentId
      const concurrentJobs: string[] = []
      const [r1, r2] = await Promise.all([
        confirmSupplierBookingCore(
          { bookingId: bookingConcurrentId },
          { userId: supplierUserId, supplierId },
          {
            dbClient,
            enqueueJob: async (_tx, name) => {
              concurrentJobs.push(name)
              return 'j-c1'
            },
            now: () => fixedNow,
          },
        ),
        confirmSupplierBookingCore(
          { bookingId: bookingConcurrentId },
          { userId: supplierUserId, supplierId },
          {
            dbClient,
            enqueueJob: async (_tx, name) => {
              concurrentJobs.push(name)
              return 'j-c2'
            },
            now: () => fixedNow,
          },
        ),
      ])

      const successes = [r1, r2].filter((r) => r.ok)
      const failures = [r1, r2].filter((r) => !r.ok)
      expect(successes).toHaveLength(1)
      expect(failures).toHaveLength(1)
      expect(failures[0]).toMatchObject({
        ok: false,
        code: 'BOOKING_NOT_IN_SUPPLIER_REVIEW',
      })
      expect(concurrentJobs).toHaveLength(2) // only 1 winner enqueued payment-timeout + notify.dispatch

      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        const holds = await tx
          .select()
          .from(inventoryHolds)
          .where(eq(inventoryHolds.bookingId, bookingConcurrentId))
        expect(holds).toHaveLength(1)
      })
    })
  },
)
