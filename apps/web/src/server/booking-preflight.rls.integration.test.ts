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
  rateLimitBuckets,
  regions,
  supplierKybDocs,
  suppliers,
  transitHubs,
  user,
  withTenantContext,
} from '@encounter/db'
import * as schema from '@encounter/db/schema'
import { eq, inArray, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { checkProductAvailability } from '#/server/availability.server'
import { createBookingRequestCore } from '#/server/booking-request.server'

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
  'PostgreSQL FORCE RLS booking preflight integration (app_runtime)',
  () => {
    const runTag = randomUUID().slice(0, 8)
    const fixedNow = new Date('2026-12-01T00:00:00Z')

    const travelerAId = `test-traveler-a-${runTag}`
    const travelerBId = `test-traveler-b-${runTag}`
    const orgId = `test-org-${runTag}`
    const provinceId = randomUUID()
    const regionId = randomUUID()
    const hubId = randomUUID()
    const supplierId = randomUUID()
    const highRiskExpId = randomUUID()
    const standardExpId = randomUUID()
    const unrelatedExpId = randomUUID()
    const kybDocId = randomUUID()
    const sched1Id = randomUUID()
    const sched2Id = randomUUID()
    const unrelatedSchedId = randomUUID()
    const bookingAId = randomUUID()
    const expiredBookingId = randomUUID()
    const releasedBookingId = randomUUID()
    const unrelatedBookingId = randomUUID()
    const activeHoldId = randomUUID()
    const expiredHoldId = randomUUID()
    const releasedHoldId = randomUUID()
    const unrelatedHoldId = randomUUID()

    const createdBookingIds: string[] = [
      bookingAId,
      expiredBookingId,
      releasedBookingId,
      unrelatedBookingId,
    ]

    function getRuntimeDb() {
      if (!pool) {
        throw new Error('PostgreSQL test pool is not initialized')
      }
      return drizzle({ client: pool, schema })
    }

    beforeAll(async () => {
      const dbClient = getRuntimeDb()
      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(user).values([
          {
            id: travelerAId,
            name: 'Traveler A',
            email: `traveler-a-${runTag}@example.test`,
            emailVerified: true,
            role: 'traveler',
          },
          {
            id: travelerBId,
            name: 'Traveler B',
            email: `traveler-b-${runTag}@example.test`,
            emailVerified: true,
            role: 'traveler',
          },
        ])

        await tx.insert(organization).values({
          id: orgId,
          name: `Test Supplier Org ${runTag}`,
          slug: `test-supplier-org-${runTag}`,
        })

        await tx.insert(provinces).values({
          id: provinceId,
          slug: `test-prov-${runTag}`,
          nameId: 'Provinsi Uji',
          nameEn: 'Test Province',
          expansionWave: 1,
          isBookable: true,
        })

        await tx.insert(regions).values({
          id: regionId,
          provinceId,
          slug: `test-region-${runTag}`,
          nameId: 'Kabupaten Uji',
          nameEn: 'Test Region',
          adminType: 'kabupaten',
          expansionWave: 1,
        })

        await tx.execute(
          sql`INSERT INTO public.transit_hubs (id, province_id, hub_type, code, name, geom, weather_zone_id, requires_h_minus_1)
              VALUES (${hubId}::uuid, ${provinceId}::uuid, 'airport', ${`HUB-${runTag}`}, 'Test Hub', ST_GeogFromText('SRID=4326;POINT(100.3543 -0.9471)'), 'WIB-1', false)`,
        )

        await tx.insert(suppliers).values({
          id: supplierId,
          organizationId: orgId,
          displayName: `Test Supplier ${runTag}`,
          kybStatus: 'APPROVED',
          isActive: true,
          isUrgentApproved: false,
          bankAccountSettlementId: 'bank-test-1',
        })

        await tx.insert(supplierKybDocs).values({
          id: kybDocId,
          supplierId,
          docType: 'INSURER_WRITTEN_CONFIRMATION',
          r2PrivateKey: `private/kyb/${runTag}/insurer.pdf`,
          insurancePolicyRef: `POL-${runTag}`,
          insurerWrittenConfirmedAt: new Date('2026-11-01T00:00:00Z'),
        })

        await tx.insert(experiences).values([
          {
            id: highRiskExpId,
            supplierId,
            regionId,
            transitHubId: hubId,
            slug: `test-high-risk-${runTag}`,
            category: 'nature-adventure',
            titleId: 'Uji Risiko Tinggi',
            titleEn: 'High Risk Test Experience',
            summaryId: 'Ringkasan',
            summaryEn: 'Summary',
            operatorTier: '3P',
            basePriceIdr: 500_000,
            inventoryMode: 'PER_PAX',
            capacityBasis: 'PAX',
            minimumAdvanceHours: 24,
            supportsUrgentSla: false,
            isHighRisk: true,
            isFrozenSafety: false,
            defaultActivityEndTimeWib: '17:00:00',
            policyVersion: 1,
            status: 'active',
          },
          {
            id: standardExpId,
            supplierId,
            regionId,
            transitHubId: hubId,
            slug: `test-standard-${runTag}`,
            category: 'guided-experience',
            titleId: 'Uji Standar',
            titleEn: 'Standard Test Experience',
            summaryId: 'Ringkasan',
            summaryEn: 'Summary',
            operatorTier: '3P',
            basePriceIdr: 400_000,
            inventoryMode: 'PER_PAX',
            capacityBasis: 'PAX',
            minimumAdvanceHours: 24,
            supportsUrgentSla: false,
            isHighRisk: false,
            isFrozenSafety: false,
            defaultActivityEndTimeWib: '17:00:00',
            policyVersion: 1,
            status: 'active',
          },
          {
            id: unrelatedExpId,
            supplierId,
            regionId,
            transitHubId: hubId,
            slug: `test-unrelated-${runTag}`,
            category: 'nature-adventure',
            titleId: 'Uji Lain',
            titleEn: 'Unrelated Test Experience',
            summaryId: 'Ringkasan',
            summaryEn: 'Summary',
            operatorTier: '3P',
            basePriceIdr: 300_000,
            inventoryMode: 'PER_PAX',
            capacityBasis: 'PAX',
            minimumAdvanceHours: 24,
            supportsUrgentSla: false,
            isHighRisk: false,
            isFrozenSafety: false,
            defaultActivityEndTimeWib: '17:00:00',
            policyVersion: 1,
            status: 'active',
          },
        ])

        await tx.insert(availabilitySchedules).values([
          {
            id: sched1Id,
            experienceId: highRiskExpId,
            serviceDate: '2026-12-20',
            slotLabel: 'default',
            capacityBasis: 'PAX',
            totalCapacity: 10,
            committedCapacity: 0,
            isBlackout: false,
            scheduledStartAt: new Date('2026-12-20T01:00:00Z'),
            scheduledEndAt: new Date('2026-12-20T10:00:00Z'),
          },
          {
            id: sched2Id,
            experienceId: standardExpId,
            serviceDate: '2026-12-21',
            slotLabel: 'default',
            capacityBasis: 'PAX',
            totalCapacity: 5,
            committedCapacity: 1,
            isBlackout: false,
            scheduledStartAt: new Date('2026-12-21T01:00:00Z'),
            scheduledEndAt: new Date('2026-12-21T10:00:00Z'),
          },
          {
            id: unrelatedSchedId,
            experienceId: unrelatedExpId,
            serviceDate: '2026-12-21',
            slotLabel: 'default',
            capacityBasis: 'PAX',
            totalCapacity: 5,
            committedCapacity: 0,
            isBlackout: false,
            scheduledStartAt: new Date('2026-12-21T01:00:00Z'),
            scheduledEndAt: new Date('2026-12-21T10:00:00Z'),
          },
        ])

        const makeBookingRow = (
          id: string,
          code: string,
          expId: string,
          serviceDate: string,
        ) => ({
          id,
          bookingCode: code,
          userId: travelerAId,
          experienceId: expId,
          supplierId,
          serviceStartDate: serviceDate,
          serviceEndDate: serviceDate,
          scheduledEndAt: new Date(`${serviceDate}T10:00:00Z`),
          operatorTier: '3P' as const,
          bookedPaxCount: 1,
          bookedUnitCount: 1,
          unitPriceIdr: 400_000,
          grossTotalIdr: 400_000,
          netPayableIdr: 400_000,
          commissionRateBps: 1500,
          platformCommissionIdr: 60_000,
          supplierNetIdr: 340_000,
          cancelPolicySnapshotJson: {},
          productPolicyVersion: 1,
          bookingStatus: 'AWAITING_PAYMENT' as const,
        })

        await tx.insert(bookings).values([
          makeBookingRow(
            bookingAId,
            `BK-ACT-${runTag}`,
            standardExpId,
            '2026-12-21',
          ),
          makeBookingRow(
            expiredBookingId,
            `BK-EXP-${runTag}`,
            standardExpId,
            '2026-12-21',
          ),
          makeBookingRow(
            releasedBookingId,
            `BK-REL-${runTag}`,
            standardExpId,
            '2026-12-21',
          ),
          makeBookingRow(
            unrelatedBookingId,
            `BK-UNR-${runTag}`,
            unrelatedExpId,
            '2026-12-21',
          ),
        ])

        await tx.insert(inventoryHolds).values([
          {
            id: activeHoldId,
            bookingId: bookingAId,
            holdStatus: 'ACTIVE',
            expiresAt: new Date('2026-12-01T01:00:00Z'), // > fixedNow
          },
          {
            id: expiredHoldId,
            bookingId: expiredBookingId,
            holdStatus: 'ACTIVE',
            expiresAt: new Date('2026-11-30T23:59:59Z'), // < fixedNow
          },
          {
            id: releasedHoldId,
            bookingId: releasedBookingId,
            holdStatus: 'RELEASED',
            expiresAt: new Date('2026-12-01T01:00:00Z'),
            releasedAt: new Date('2026-11-30T12:00:00Z'),
          },
          {
            id: unrelatedHoldId,
            bookingId: unrelatedBookingId,
            holdStatus: 'ACTIVE',
            expiresAt: new Date('2026-12-01T01:00:00Z'),
          },
        ])

        await tx.insert(inventoryHoldSchedules).values([
          { holdId: activeHoldId, scheduleId: sched2Id, quantity: 3 },
          { holdId: expiredHoldId, scheduleId: sched2Id, quantity: 2 },
          { holdId: releasedHoldId, scheduleId: sched2Id, quantity: 2 },
          {
            holdId: unrelatedHoldId,
            scheduleId: unrelatedSchedId,
            quantity: 4,
          },
        ])
      })
    })

    afterAll(async () => {
      if (!pool) return
      const dbClient = getRuntimeDb()
      try {
        await withTenantContext(
          dbClient,
          { actorRole: 'admin' },
          async (tx) => {
            await tx
              .delete(notificationsOutbox)
              .where(inArray(notificationsOutbox.bookingId, createdBookingIds))
            await tx
              .delete(bookingStatusAuditLogs)
              .where(
                inArray(bookingStatusAuditLogs.bookingId, createdBookingIds),
              )
            await tx
              .delete(inventoryHoldSchedules)
              .where(
                inArray(inventoryHoldSchedules.scheduleId, [
                  sched1Id,
                  sched2Id,
                  unrelatedSchedId,
                ]),
              )
            await tx
              .delete(inventoryHolds)
              .where(inArray(inventoryHolds.bookingId, createdBookingIds))
            await tx
              .delete(bookings)
              .where(inArray(bookings.id, createdBookingIds))
            await tx
              .delete(availabilitySchedules)
              .where(
                inArray(availabilitySchedules.id, [
                  sched1Id,
                  sched2Id,
                  unrelatedSchedId,
                ]),
              )
            await tx
              .delete(supplierKybDocs)
              .where(eq(supplierKybDocs.id, kybDocId))
            await tx
              .delete(experiences)
              .where(
                inArray(experiences.id, [
                  highRiskExpId,
                  standardExpId,
                  unrelatedExpId,
                ]),
              )
            await tx.delete(suppliers).where(eq(suppliers.id, supplierId))
            await tx.delete(transitHubs).where(eq(transitHubs.id, hubId))
            await tx.delete(regions).where(eq(regions.id, regionId))
            await tx.delete(provinces).where(eq(provinces.id, provinceId))
            await tx.delete(organization).where(eq(organization.id, orgId))
            await tx
              .delete(rateLimitBuckets)
              .where(
                inArray(rateLimitBuckets.bucketKey, [
                  `booking_request_confirm:${travelerAId}`,
                  `booking_request_confirm:${travelerBId}`,
                ]),
              )
            await tx
              .delete(user)
              .where(inArray(user.id, [travelerAId, travelerBId]))
          },
        )
      } finally {
        await pool.end()
      }
    })

    it('verifies app_runtime role, FORCE RLS, function metadata, and direct table isolation', async () => {
      const dbClient = getRuntimeDb()
      await withTenantContext(
        dbClient,
        { actorRole: 'traveler', userId: travelerBId },
        async (tx) => {
          const roleRes = await tx.execute<{
            current_user: string
            rolsuper: boolean
            rolbypassrls: boolean
          }>(
            sql`SELECT current_user, r.rolsuper, r.rolbypassrls FROM pg_roles r WHERE r.rolname = current_user`,
          )
          expect(roleRes.rows[0]).toEqual({
            current_user: 'app_runtime',
            rolsuper: false,
            rolbypassrls: false,
          })

          const rlsRes = await tx.execute<{
            relname: string
            relrowsecurity: boolean
            relforcerowsecurity: boolean
          }>(
            sql`SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
                FROM pg_class c
                JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = 'public'
                  AND c.relname IN ('supplier_kyb_docs', 'inventory_holds', 'inventory_hold_schedules')
                ORDER BY c.relname`,
          )
          expect(rlsRes.rows).toEqual([
            {
              relname: 'inventory_hold_schedules',
              relrowsecurity: true,
              relforcerowsecurity: true,
            },
            {
              relname: 'inventory_holds',
              relrowsecurity: true,
              relforcerowsecurity: true,
            },
            {
              relname: 'supplier_kyb_docs',
              relrowsecurity: true,
              relforcerowsecurity: true,
            },
          ])

          const privRes = await tx.execute<{
            proname: string
            owner: string
            prosecdef: boolean
            provolatile: string
            public_exec: boolean
            runtime_exec: boolean
          }>(
            sql`SELECT p.proname,
                       pg_get_userbyid(p.proowner) AS owner,
                       p.prosecdef,
                       p.provolatile::text AS provolatile,
                       has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec,
                       has_function_privilege('app_runtime', p.oid, 'EXECUTE') AS runtime_exec
                FROM pg_proc p
                JOIN pg_namespace n ON n.oid = p.pronamespace
                WHERE n.nspname = 'public'
                  AND p.proname IN ('check_experience_insurer_confirmation', 'get_active_inventory_holds_by_schedule')
                ORDER BY p.proname`,
          )
          expect(privRes.rows).toEqual([
            {
              proname: 'check_experience_insurer_confirmation',
              owner: 'app_migrator',
              prosecdef: true,
              provolatile: 's',
              public_exec: false,
              runtime_exec: true,
            },
            {
              proname: 'get_active_inventory_holds_by_schedule',
              owner: 'app_migrator',
              prosecdef: true,
              provolatile: 's',
              public_exec: false,
              runtime_exec: true,
            },
          ])

          // Direct SELECT as traveler MUST NOT expose raw KYB docs or other travelers' holds
          const rawKyb = await tx
            .select({ id: supplierKybDocs.id })
            .from(supplierKybDocs)
            .where(eq(supplierKybDocs.supplierId, supplierId))
          expect(rawKyb).toEqual([])

          const rawHolds = await tx
            .select({ id: inventoryHolds.id })
            .from(inventoryHolds)
            .where(eq(inventoryHolds.bookingId, bookingAId))
          expect(rawHolds).toEqual([])

          const rawHoldSchedules = await tx
            .select({ id: inventoryHoldSchedules.id })
            .from(inventoryHoldSchedules)
            .where(eq(inventoryHoldSchedules.scheduleId, sched2Id))
          expect(rawHoldSchedules).toEqual([])
        },
      )
    })

    it('allows high-risk booking when insurer confirmation exists, and rejects when removed', async () => {
      const dbClient = getRuntimeDb()

      const availWithDoc = await checkProductAvailability(
        {
          experienceId: highRiskExpId,
          startDate: '2026-12-20',
          endDate: '2026-12-20',
          paxCount: 2,
        },
        { dbClient, now: () => fixedNow },
      )
      expect(availWithDoc).toEqual({
        status: 'AVAILABLE',
        available: true,
        remainingCapacity: 10,
        capacityBasis: 'PAX',
      })

      const createdWithDoc = await createBookingRequestCore(
        {
          experienceId: highRiskExpId,
          serviceStartDate: '2026-12-20',
          serviceEndDate: '2026-12-20',
          paxCount: 2,
        },
        { userId: travelerAId },
        {
          dbClient,
          enqueueJob: async () => 'test-job-1',
          now: () => fixedNow,
        },
      )
      expect(createdWithDoc.ok).toBe(true)
      if (createdWithDoc.ok) {
        createdBookingIds.push(createdWithDoc.bookingId)
        expect(createdWithDoc.bookingStatus).toBe('SUPPLIER_REVIEW')
        expect(createdWithDoc.capacityPreflight).toEqual({
          available: true,
          remainingCapacity: 10,
          capacityBasis: 'PAX',
        })
      }

      // Invalidate insurer confirmation and verify both preflight and booking reject
      await withTenantContext(dbClient, { actorRole: 'admin' }, async (tx) => {
        await tx
          .update(supplierKybDocs)
          .set({ insurerWrittenConfirmedAt: null })
          .where(eq(supplierKybDocs.id, kybDocId))
      })

      const availWithoutDoc = await checkProductAvailability(
        {
          experienceId: highRiskExpId,
          startDate: '2026-12-20',
          endDate: '2026-12-20',
          paxCount: 2,
        },
        { dbClient, now: () => fixedNow },
      )
      expect(availWithoutDoc).toEqual({
        status: 'INELIGIBLE',
        available: false,
        remainingCapacity: null,
        reason: 'HIGH_RISK_INSURER_CONFIRMATION_REQUIRED',
      })

      const rejectedWithoutDoc = await createBookingRequestCore(
        {
          experienceId: highRiskExpId,
          serviceStartDate: '2026-12-20',
          serviceEndDate: '2026-12-20',
          paxCount: 2,
        },
        { userId: travelerAId },
        {
          dbClient,
          enqueueJob: async () => 'test-job-2',
          now: () => fixedNow,
        },
      )
      expect(rejectedWithoutDoc).toEqual({
        ok: false,
        status: 'INELIGIBLE',
        reason: 'HIGH_RISK_INSURER_CONFIRMATION_REQUIRED',
        message: 'High-risk experience requires written insurer confirmation.',
      })
    })

    it('counts Traveler A active holds for Traveler B while excluding expired/released/unrelated holds and preserving advisory capacity', async () => {
      const dbClient = getRuntimeDb()

      // totalCapacity(5) - committedCapacity(1) - activeHold(3) = 1 remaining
      const availFor2 = await checkProductAvailability(
        {
          experienceId: standardExpId,
          startDate: '2026-12-21',
          endDate: '2026-12-21',
          paxCount: 2,
        },
        { dbClient, now: () => fixedNow },
      )
      expect(availFor2).toEqual({
        status: 'UNAVAILABLE',
        available: false,
        remainingCapacity: 1,
        capacityBasis: 'PAX',
        reason: 'INSUFFICIENT_CAPACITY',
      })

      // Parity check: createBookingRequestCore as Traveler B sees the exact same remainingCapacity: 1
      // and still creates SUPPLIER_REVIEW per TASK 23 advisory capacity policy
      const bookingFor2 = await createBookingRequestCore(
        {
          experienceId: standardExpId,
          serviceStartDate: '2026-12-21',
          serviceEndDate: '2026-12-21',
          paxCount: 2,
        },
        { userId: travelerBId },
        {
          dbClient,
          enqueueJob: async () => 'test-job-3',
          now: () => fixedNow,
        },
      )
      expect(bookingFor2.ok).toBe(true)
      if (bookingFor2.ok) {
        createdBookingIds.push(bookingFor2.bookingId)
        expect(bookingFor2.capacityPreflight).toEqual({
          available: false,
          remainingCapacity: 1,
          capacityBasis: 'PAX',
          reason: 'INSUFFICIENT_CAPACITY',
        })
      }

      // Requesting paxCount: 1 is AVAILABLE with remainingCapacity: 1
      const availFor1 = await checkProductAvailability(
        {
          experienceId: standardExpId,
          startDate: '2026-12-21',
          endDate: '2026-12-21',
          paxCount: 1,
        },
        { dbClient, now: () => fixedNow },
      )
      expect(availFor1).toEqual({
        status: 'AVAILABLE',
        available: true,
        remainingCapacity: 1,
        capacityBasis: 'PAX',
      })
    })

    it('enforces read-only execution, minimal fields, experience scoping, and preserves traveler identity', async () => {
      const dbClient = getRuntimeDb()

      await withTenantContext(
        dbClient,
        { actorRole: 'traveler', userId: travelerBId },
        async (tx) => {
          // Confirm the transaction can be marked READ ONLY before calling the functions
          await tx.execute(sql`SET TRANSACTION READ ONLY`)

          const holdRes = await tx.execute<Record<string, unknown>>(
            sql`SELECT * FROM public.get_active_inventory_holds_by_schedule(${standardExpId}::uuid, ARRAY[${sched2Id}::uuid, ${unrelatedSchedId}::uuid]::uuid[], ${fixedNow.toISOString()}::timestamptz)`,
          )
          // Only sched2Id (belonging to standardExpId) is returned; unrelatedSchedId is excluded by experience_id check
          expect(holdRes.rows).toEqual([
            {
              schedule_id: sched2Id,
              active_qty: 3,
            },
          ])
          expect(Object.keys(holdRes.rows[0]!).sort()).toEqual([
            'active_qty',
            'schedule_id',
          ])

          // Empty schedule array returns empty
          const emptyRes = await tx.execute(
            sql`SELECT * FROM public.get_active_inventory_holds_by_schedule(${standardExpId}::uuid, ARRAY[]::uuid[], ${fixedNow.toISOString()}::timestamptz)`,
          )
          expect(emptyRes.rows).toEqual([])

          // Nonexistent experience returns false and empty
          const missingExpInsurer = await tx.execute<{
            has_confirmation: boolean
          }>(
            sql`SELECT public.check_experience_insurer_confirmation(${randomUUID()}::uuid) AS has_confirmation`,
          )
          expect(missingExpInsurer.rows[0]?.has_confirmation).toBe(false)

          // Caller's traveler identity MUST remain unchanged
          const ctxRes = await tx.execute<{
            actor_role: string
            user_id: string
          }>(
            sql`SELECT current_setting('app.actor_role', true) AS actor_role, current_setting('app.current_user_id', true) AS user_id`,
          )
          expect(ctxRes.rows[0]).toEqual({
            actor_role: 'traveler',
            user_id: travelerBId,
          })
        },
      )
    })
  },
)
