import { randomUUID } from 'node:crypto'

import {
  bookings,
  createAuthDb,
  createDbPool,
  createRoleDb,
  experiences,
  itineraryOrders,
  itineraryProducts,
  organization,
  payments,
  provinces,
  regions,
  signTenantContextToken,
  suppliers,
  user,
  withTenantContext,
} from '@encounter/db'
import type { DbClient } from '@encounter/db'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  CheckoutEligibilityError,
  compensateDefinitiveDokuFailureCore,
  initiateDokuCheckoutCore,
  persistCheckoutResponseCore,
} from './doku-checkout.server'
import { initiateItineraryDokuCheckoutCore } from './itinerary-checkout.server'

const ADMIN_DB_URL = process.env.TEST_PHASE2_ADMIN_URL?.trim()
const WEB_DB_URL = process.env.DATABASE_WEB_URL?.trim()
const STAFF_DB_URL = process.env.DATABASE_STAFF_URL?.trim()
const WORKER_DB_URL = process.env.DATABASE_WORKER_URL?.trim()
const AUTH_DB_URL = process.env.DATABASE_AUTH_URL?.trim()

const hasDisposableDb = Boolean(
  ADMIN_DB_URL && WEB_DB_URL && STAFF_DB_URL && WORKER_DB_URL && AUTH_DB_URL,
)

describe.skipIf(!hasDisposableDb)(
  'Phase 2 DOKU checkout privilege boundary (role-authenticated pools + signed contexts)',
  () => {
    type DbPool = ReturnType<typeof createDbPool>
    let adminPool: DbPool
    let webPool: DbPool
    let staffPool: DbPool
    let workerPool: DbPool
    let authPool: DbPool

    let adminDb: ReturnType<typeof drizzle>
    let webDb: DbClient
    let staffDb: DbClient
    let workerDb: DbClient
    let authDb: DbClient

    const runTag = randomUUID().slice(0, 8)
    const travelerA = `p2-trav-a-${runTag}`
    const travelerB = `p2-trav-b-${runTag}`
    const provinceId = randomUUID()
    let createdHubId: string | null = null
    const regionId = randomUUID()
    const orgId = `org-${runTag}`
    const supplierId = randomUUID()
    const exp1pId = randomUUID()
    const exp3pId = randomUUID()
    const booking1pId = randomUUID()
    const booking3pId = randomUUID()
    const bookingOtherId = randomUUID()
    const itinProdId = randomUUID()
    const itinOrderId = randomUUID()

    beforeAll(async () => {
      adminPool = createDbPool(5, ADMIN_DB_URL)
      adminDb = drizzle({ client: adminPool })

      const webConn = createRoleDb('web', WEB_DB_URL, 5)
      webPool = webConn.pool
      webDb = webConn.db

      const staffConn = createRoleDb('staff', STAFF_DB_URL, 5)
      staffPool = staffConn.pool
      staffDb = staffConn.db

      const workerConn = createRoleDb('worker', WORKER_DB_URL, 5)
      workerPool = workerConn.pool
      workerDb = workerConn.db

      const authConn = createAuthDb(AUTH_DB_URL, 5)
      authPool = authConn.pool
      authDb = authConn.db

      // Seed baseline fixtures as superuser/owner (app_web has no INSERT on bookings/suppliers)
      await adminDb.insert(user).values([
        {
          id: travelerA,
          name: 'Traveler A',
          email: `trav-a-${runTag}@example.test`,
          emailVerified: true,
        },
        {
          id: travelerB,
          name: 'Traveler B',
          email: `trav-b-${runTag}@example.test`,
          emailVerified: true,
        },
      ])

      await adminDb.insert(provinces).values({
        id: provinceId,
        slug: `prov-${runTag}`,
        nameId: 'Provinsi Uji',
        nameEn: 'Test Province',
        expansionWave: 1,
      })

      await adminDb.insert(regions).values({
        id: regionId,
        provinceId,
        slug: `reg-${runTag}`,
        nameId: 'Wilayah Uji',
        nameEn: 'Test Region',
        adminType: 'kabupaten',
        expansionWave: 1,
      })

      await adminDb.insert(organization).values({
        id: orgId,
        name: `Org ${runTag}`,
        slug: `org-${runTag}`,
        createdAt: new Date(),
      })

      await adminDb.insert(suppliers).values({
        id: supplierId,
        organizationId: orgId,
        displayName: `Supplier ${runTag}`,
        kybStatus: 'APPROVED',
        isActive: true,
        bankAccountSettlementId: 'BANK-3P-SECRET-001',
        dokuSubAccountProfileId: 'SUBACC-V2-SECRET-001',
      })

      const existingHub = await adminDb.execute<{ id: string }>(
        sql`SELECT id FROM public.transit_hubs LIMIT 1`,
      )
      let transitHubId = existingHub.rows[0]?.id
      if (!transitHubId) {
        const insertedHub = await adminDb.execute<{ id: string }>(
          sql`INSERT INTO public.transit_hubs (province_id, hub_type, code, name, geom, weather_zone_id)
              VALUES (${provinceId}::uuid, 'airport', ${`HUB-${runTag}`}, ${`Hub ${runTag}`}, ST_SetSRID(ST_MakePoint(98.67, 3.59), 4326)::geography, 'WIB-SUMUT')
              RETURNING id`,
        )
        transitHubId = insertedHub.rows[0].id
        createdHubId = transitHubId
      }

      await adminDb.insert(experiences).values([
        {
          id: exp1pId,
          supplierId,
          regionId,
          transitHubId,
          slug: `exp-1p-${runTag}`,
          titleId: 'Tur 1P',
          titleEn: '1P Tour',
          summaryId: 'Ringkasan 1P',
          summaryEn: 'Summary 1P',
          category: 'guided-experience',
          operatorTier: '1P',
          inventoryMode: 'PER_PAX',
          capacityBasis: 'PAX',
          basePriceIdr: 3_000_000,
          minimumAdvanceHours: 24,
          defaultActivityEndTimeWib: '17:00:00',
          status: 'active',
        },
        {
          id: exp3pId,
          supplierId,
          regionId,
          transitHubId,
          slug: `exp-3p-${runTag}`,
          titleId: 'Tur 3P',
          titleEn: '3P Tour',
          summaryId: 'Ringkasan 3P',
          summaryEn: 'Summary 3P',
          category: 'guided-experience',
          operatorTier: '3P',
          inventoryMode: 'PER_PAX',
          capacityBasis: 'PAX',
          basePriceIdr: 2_000_000,
          minimumAdvanceHours: 24,
          defaultActivityEndTimeWib: '17:00:00',
          status: 'active',
        },
      ])

      const scheduledEndAt = new Date('2026-12-20T10:00:00Z')
      await adminDb.insert(bookings).values([
        {
          id: booking1pId,
          bookingCode: `ES-1P-${runTag}`,
          userId: travelerA,
          experienceId: exp1pId,
          supplierId,
          serviceStartDate: '2026-12-19',
          serviceEndDate: '2026-12-20',
          scheduledEndAt,
          operatorTier: '1P',
          bookedPaxCount: 1,
          bookedUnitCount: 1,
          unitPriceIdr: 3_000_000,
          grossTotalIdr: 3_000_000,
          pdfCreditAppliedIdr: 0,
          netPayableIdr: 3_000_000,
          commissionRateBps: 1500,
          platformCommissionIdr: 450_000,
          supplierNetIdr: 2_550_000,
          cancelPolicySnapshotJson: {},
          productPolicyVersion: 1,
          bookingStatus: 'AWAITING_PAYMENT',
        },
        {
          id: booking3pId,
          bookingCode: `ES-3P-${runTag}`,
          userId: travelerA,
          experienceId: exp3pId,
          supplierId,
          serviceStartDate: '2026-12-19',
          serviceEndDate: '2026-12-20',
          scheduledEndAt,
          operatorTier: '3P',
          bookedPaxCount: 1,
          bookedUnitCount: 1,
          unitPriceIdr: 2_000_000,
          grossTotalIdr: 2_000_000,
          pdfCreditAppliedIdr: 0,
          netPayableIdr: 2_000_000,
          commissionRateBps: 1500,
          platformCommissionIdr: 300_000,
          supplierNetIdr: 1_700_000,
          cancelPolicySnapshotJson: {},
          productPolicyVersion: 1,
          bookingStatus: 'AWAITING_PAYMENT',
        },
        {
          id: bookingOtherId,
          bookingCode: `ES-B-${runTag}`,
          userId: travelerB,
          experienceId: exp1pId,
          supplierId,
          serviceStartDate: '2026-12-19',
          serviceEndDate: '2026-12-20',
          scheduledEndAt,
          operatorTier: '1P',
          bookedPaxCount: 1,
          bookedUnitCount: 1,
          unitPriceIdr: 3_000_000,
          grossTotalIdr: 3_000_000,
          pdfCreditAppliedIdr: 0,
          netPayableIdr: 3_000_000,
          commissionRateBps: 1500,
          platformCommissionIdr: 450_000,
          supplierNetIdr: 2_550_000,
          cancelPolicySnapshotJson: {},
          productPolicyVersion: 1,
          bookingStatus: 'AWAITING_PAYMENT',
        },
      ])

      await adminDb.insert(itineraryProducts).values({
        id: itinProdId,
        slug: `itin-${runTag}`,
        titleId: 'Panduan Uji',
        titleEn: 'Test Guide',
        summaryId: 'Ringkasan',
        summaryEn: 'Summary',
        priceIdr: 210_000,
      })

      await adminDb.insert(itineraryOrders).values({
        id: itinOrderId,
        userId: travelerA,
        itineraryProductId: itinProdId,
        orderStatus: 'PDF_READY',
        creditStatus: 'UNREDEEMED',
      })
    })

    afterAll(async () => {
      await adminDb.delete(payments).where(sql`booking_id IN (${booking1pId}::uuid, ${booking3pId}::uuid, ${bookingOtherId}::uuid)`)
      await adminDb.delete(itineraryOrders).where(eq(itineraryOrders.id, itinOrderId))
      await adminDb.delete(itineraryProducts).where(eq(itineraryProducts.id, itinProdId))
      await adminDb.delete(bookings).where(sql`id IN (${booking1pId}::uuid, ${booking3pId}::uuid, ${bookingOtherId}::uuid)`)
      await adminDb.delete(experiences).where(sql`id IN (${exp1pId}::uuid, ${exp3pId}::uuid)`)
      await adminDb.delete(suppliers).where(eq(suppliers.id, supplierId))
      await adminDb.delete(organization).where(eq(organization.id, orgId))
      await adminDb.delete(regions).where(eq(regions.id, regionId))
      if (createdHubId) {
        await adminDb.execute(
          sql`DELETE FROM public.transit_hubs WHERE id = ${createdHubId}::uuid`,
        )
      }
      await adminDb.delete(provinces).where(eq(provinces.id, provinceId))
      await adminDb.delete(user).where(sql`id IN (${travelerA}, ${travelerB})`)
      await Promise.all([
        adminPool.end(),
        webPool.end(),
        staffPool.end(),
        workerPool.end(),
        authPool.end(),
      ])
    })

    it('denies app_web direct financial/reconciliation/status DML on bookings, payments, and itinerary_orders', async () => {
      await withTenantContext(
        webDb,
        { actorRole: 'traveler', userId: travelerA },
        async (tx) => {
          await expect(
            tx.execute(
              sql`UPDATE public.bookings SET net_payable_idr = 1, pdf_credit_applied_idr = 999999 WHERE id = ${booking1pId}::uuid`,
            ),
          ).rejects.toMatchObject({ cause: { code: '42501' } })
        },
      )

      await withTenantContext(
        webDb,
        { actorRole: 'traveler', userId: travelerA },
        async (tx) => {
          await expect(
            tx.execute(
              sql`UPDATE public.itinerary_orders SET credit_status = 'REDEEMED' WHERE id = ${itinOrderId}::uuid`,
            ),
          ).rejects.toMatchObject({ cause: { code: '42501' } })
        },
      )

      await withTenantContext(
        webDb,
        { actorRole: 'traveler', userId: travelerA },
        async (tx) => {
          await expect(
            tx.execute(
              sql`UPDATE public.payments SET payment_status = 'PAID', payment_reconciliation_status = 'MATCHED'`,
            ),
          ).rejects.toMatchObject({ cause: { code: '42501' } })
        },
      )

      await withTenantContext(
        webDb,
        { actorRole: 'traveler', userId: travelerA },
        async (tx) => {
          await expect(
            tx.execute(
              sql`INSERT INTO public.payments (
                id, booking_id, provider, payment_channel, idempotency_key,
                expected_idr, payment_reconciliation_status, payment_status
              ) VALUES (
                gen_random_uuid(), ${booking1pId}::uuid, 'doku', 'QRIS', 'evil-paid-' || gen_random_uuid()::text,
                3000000, 'PENDING', 'PAID'
              )`,
            ),
          ).rejects.toMatchObject({ cause: { code: '42501' } })
        },
      )

      await withTenantContext(
        webDb,
        { actorRole: 'traveler', userId: travelerA },
        async (tx) => {
          await expect(
            tx.execute(
              sql`INSERT INTO public.payments (
                id, booking_id, provider, payment_channel, idempotency_key,
                expected_idr, payment_reconciliation_status, payment_status
              ) VALUES (
                gen_random_uuid(), ${booking1pId}::uuid, 'doku', 'QRIS', 'evil-matched-' || gen_random_uuid()::text,
                3000000, 'MATCHED', 'CREATING_SESSION'
              )`,
            ),
          ).rejects.toMatchObject({ cause: { code: '42501' } })
        },
      )
    })

    it('allows traveler to initiate SUB_ACCOUNT_V2 checkout with credit, preserves idempotency, and isolates from other travelers', async () => {
      const createHostedCheckout = vi.fn(async () => ({
        checkoutUrl: `https://sandbox.doku.test/checkout/${runTag}-1p`,
        checkoutExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
        gatewayReference: `DOKU-${runTag}`,
        splitModeApplied: 'SUB_ACCOUNT_V2' as const,
      }))

      // Traveler B cannot initiate checkout for Traveler A's booking
      await expect(
        initiateDokuCheckoutCore(
          { bookingId: booking1pId },
          { userId: travelerB, name: 'B', email: 'b@example.test' },
          {
            dbClient: webDb,
            gateway: { createHostedCheckout, queryTransactionStatus: vi.fn() },
            settlementMode: 'SUB_ACCOUNT_V2',
            skipRateLimit: true,
          },
        ),
      ).rejects.toBeInstanceOf(CheckoutEligibilityError)
      expect(createHostedCheckout).not.toHaveBeenCalled()

      // Traveler A initiates SUB_ACCOUNT_V2 checkout with itinerary credit
      const first = await initiateDokuCheckoutCore(
        { bookingId: booking1pId, applyItineraryOrderId: itinOrderId },
        { userId: travelerA, name: 'A', email: 'a@example.test' },
        {
          dbClient: webDb,
          gateway: { createHostedCheckout, queryTransactionStatus: vi.fn() },
          settlementMode: 'SUB_ACCOUNT_V2',
          skipRateLimit: true,
        },
      )

      expect(createHostedCheckout).toHaveBeenCalledTimes(1)
      const callArg = (
        createHostedCheckout.mock.calls as unknown as Array<[Record<string, unknown>]>
      )[0][0]
      expect(callArg.amountIdr).toBe(2_790_000n)
      expect(callArg.subAccountProfileId).toBe('SUBACC-V2-SECRET-001')
      expect(callArg.holdSettlement).toBe(false)

      // Repeated checkout request preserves idempotency (reuses URL without calling gateway)
      const second = await initiateDokuCheckoutCore(
        { bookingId: booking1pId, applyItineraryOrderId: itinOrderId },
        { userId: travelerA, name: 'A', email: 'a@example.test' },
        {
          dbClient: webDb,
          gateway: { createHostedCheckout, queryTransactionStatus: vi.fn() },
          settlementMode: 'SUB_ACCOUNT_V2',
          skipRateLimit: true,
        },
      )
      expect(second).toEqual(first)
      expect(createHostedCheckout).toHaveBeenCalledTimes(1)

      // Traveler B sees 0 payment rows and cannot resolve Traveler A's settlement
      await withTenantContext(
        webDb,
        { actorRole: 'traveler', userId: travelerB },
        async (tx) => {
          const rows = await tx
            .select()
            .from(payments)
            .where(eq(payments.id, first.paymentId))
          expect(rows).toHaveLength(0)

          await expect(
            tx.execute(
              sql`SELECT * FROM public.get_doku_settlement_for_booking(${booking1pId}::uuid)`,
            ),
          ).rejects.toThrow()
        },
      )

      // Traveler B cannot persist checkout response for Traveler A's payment
      await expect(
        persistCheckoutResponseCore(
          {
            paymentId: first.paymentId,
            checkoutUrl: 'https://evil.test/hijack',
          },
          { userId: travelerB },
          { dbClient: webDb },
        ),
      ).rejects.toThrow()

      // Blank checkoutUrl is rejected
      await expect(
        persistCheckoutResponseCore(
          {
            paymentId: first.paymentId,
            checkoutUrl: '   ',
          },
          { userId: travelerA },
          { dbClient: webDb },
        ),
      ).rejects.toThrow()

      // Already-INITIATED payment cannot be compensated, and mismatched bookingId fails closed
      const compInitiated = await compensateDefinitiveDokuFailureCore(
        { paymentId: first.paymentId, bookingId: booking1pId },
        { userId: travelerA },
        { dbClient: webDb },
      )
      expect(compInitiated.compensated).toBe(false)

      const compMismatch = await compensateDefinitiveDokuFailureCore(
        { paymentId: first.paymentId, bookingId: booking3pId },
        { userId: travelerA },
        { dbClient: webDb },
      )
      expect(compMismatch.compensated).toBe(false)
    })

    it('supports 3P split-settlement in HOLD_RELEASE and compensates definitive failure', async () => {
      const createHostedCheckout = vi.fn(async () => ({
        checkoutUrl: `https://sandbox.doku.test/checkout/${runTag}-3p`,
        checkoutExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
        gatewayReference: `DOKU-${runTag}-3p`,
        splitModeApplied: 'FIX' as const,
      }))

      const res3p = await initiateDokuCheckoutCore(
        { bookingId: booking3pId },
        { userId: travelerA, name: 'A', email: 'a@example.test' },
        {
          dbClient: webDb,
          gateway: { createHostedCheckout, queryTransactionStatus: vi.fn() },
          settlementMode: 'HOLD_RELEASE',
          skipRateLimit: true,
        },
      )

      const arg = (
        createHostedCheckout.mock.calls as unknown as Array<[Record<string, unknown>]>
      )[0][0]
      expect(arg.holdSettlement).toBe(true)
      expect(arg.splitFixTarget).toEqual({
        accountId: 'BANK-3P-SECRET-001',
        amountIdr: 1_700_000n,
      })

      // Already-INITIATED payment cannot be compensated
      const compInitiated = await compensateDefinitiveDokuFailureCore(
        { paymentId: res3p.paymentId, bookingId: booking3pId },
        { userId: travelerA },
        { dbClient: webDb },
      )
      expect(compInitiated.compensated).toBe(false)

      // Prepare a CREATING_SESSION payment on bookingOtherId (Traveler B) and test compensation isolation
      const prepB = await withTenantContext(
        webDb,
        { actorRole: 'traveler', userId: travelerB },
        async (tx) => {
          const r = await tx.execute<{ payment_id: string }>(
            sql`SELECT payment_id FROM public.prepare_doku_booking_checkout(${bookingOtherId}::uuid, NULL, 'QRIS', NOW())`,
          )
          return r.rows[0].payment_id
        },
      )

      // Traveler A cannot compensate Traveler B's CREATING_SESSION payment
      const unauthComp = await compensateDefinitiveDokuFailureCore(
        { paymentId: prepB, bookingId: bookingOtherId },
        { userId: travelerA },
        { dbClient: webDb },
      )
      expect(unauthComp.compensated).toBe(false)

      // Traveler B can compensate their own CREATING_SESSION DOKU attempt
      const comp = await compensateDefinitiveDokuFailureCore(
        { paymentId: prepB, bookingId: bookingOtherId },
        { userId: travelerB },
        { dbClient: webDb },
      )
      expect(comp.compensated).toBe(true)
    })

    it('fails closed on invalid, expired, tampered, and cross-session signed tokens and keeps DEFINER roles NOBYPASSRLS', async () => {
      const dbName = 'platform_ensu_disposable'

      // 1. Tampered token on app_web pool
      await webDb.transaction(async (tx) => {
        await tx.execute(
          sql`SELECT set_config('app.ctx_token', 'v1:web-std-test-1:' || repeat('0', 64) || ':e30', true)`,
        )
        const r = await tx.execute(sql`SELECT * FROM public.rls_ctx()`)
        expect(r.rows).toHaveLength(0)
      })

      // 2. Expired token on app_web pool
      const expiredToken = signTenantContextToken(
        { actorRole: 'traveler', userId: travelerA },
        {
          kid: 'web-std-test-1',
          hmacKeyHex: process.env.RLS_WEB_SIGNING_KEY_HEX!,
          environment: 'local',
          databaseName: dbName,
          service: 'web',
        },
        { nowMs: Date.now() - 120_000, ttlSeconds: 30 },
      )
      await webDb.transaction(async (tx) => {
        await tx.execute(
          sql`SELECT set_config('app.ctx_token', ${expiredToken}, true)`,
        )
        const r = await tx.execute(sql`SELECT * FROM public.rls_ctx()`)
        expect(r.rows).toHaveLength(0)
      })

      // 3. Cross-session token: staff token presented on app_web pool
      const staffToken = signTenantContextToken(
        { actorRole: 'admin', userId: 'staff-1' },
        {
          kid: 'staff-test-1',
          hmacKeyHex: process.env.RLS_STAFF_SIGNING_KEY_HEX!,
          environment: 'local',
          databaseName: dbName,
          service: 'staff',
        },
      )
      await webDb.transaction(async (tx) => {
        await tx.execute(
          sql`SELECT set_config('app.ctx_token', ${staffToken}, true)`,
        )
        const r = await tx.execute(sql`SELECT * FROM public.rls_ctx()`)
        expect(r.rows).toHaveLength(0)
      })

      // 4. Verify staffDb, workerDb, authDb pools work with their respective identities
      await withTenantContext(
        staffDb,
        { actorRole: 'admin', userId: 'staff-1' },
        async (tx) => {
          const r = await tx.execute<{ actor_role: string }>(
            sql`SELECT actor_role FROM public.rls_ctx()`,
          )
          expect(r.rows[0]?.actor_role).toBe('admin')
        },
      )
      await withTenantContext(workerDb, { actorRole: 'worker' }, async (tx) => {
        const r = await tx.execute<{ actor_role: string }>(
          sql`SELECT actor_role FROM public.rls_ctx()`,
        )
        expect(r.rows[0]?.actor_role).toBe('worker')
      })
      const authRows = await authDb
        .select({ id: user.id })
        .from(user)
        .where(eq(user.id, travelerA))
      expect(authRows).toHaveLength(1)

      // 5. Missing/invalid context on app_web rejects all 3 DOKU checkout RPCs (42501)
      await expect(
        webDb.transaction((tx) =>
          tx.execute(
            sql`SELECT * FROM public.prepare_doku_booking_checkout(${booking1pId}::uuid)`,
          ),
        ),
      ).rejects.toMatchObject({ cause: { code: '42501' } })

      await expect(
        webDb.transaction((tx) =>
          tx.execute(
            sql`SELECT public.persist_doku_checkout_response(${randomUUID()}::uuid, 'https://sandbox.doku.test/x', NULL)`,
          ),
        ),
      ).rejects.toMatchObject({ cause: { code: '42501' } })

      await expect(
        webDb.transaction((tx) =>
          tx.execute(
            sql`SELECT public.compensate_definitive_doku_failure(${randomUUID()}::uuid, ${booking1pId}::uuid)`,
          ),
        ),
      ).rejects.toMatchObject({ cause: { code: '42501' } })

      // 6. app_staff, app_worker, and app_auth cannot execute any of the 3 DOKU checkout RPCs
      for (const dbRole of [staffDb, workerDb, authDb]) {
        await expect(
          dbRole.transaction((tx) =>
            tx.execute(
              sql`SELECT * FROM public.prepare_doku_booking_checkout(${booking1pId}::uuid)`,
            ),
          ),
        ).rejects.toMatchObject({ cause: { code: '42501' } })

        await expect(
          dbRole.transaction((tx) =>
            tx.execute(
              sql`SELECT public.persist_doku_checkout_response(${randomUUID()}::uuid, 'https://sandbox.doku.test/x', NULL)`,
            ),
          ),
        ).rejects.toMatchObject({ cause: { code: '42501' } })

        await expect(
          dbRole.transaction((tx) =>
            tx.execute(
              sql`SELECT public.compensate_definitive_doku_failure(${randomUUID()}::uuid, ${booking1pId}::uuid)`,
            ),
          ),
        ).rejects.toMatchObject({ cause: { code: '42501' } })
      }

      // 7. Verify SECURITY DEFINER roles are NOBYPASSRLS & NOLOGIN
      const roleCheck = await adminDb.execute<{
        rolname: string
        rolbypassrls: boolean
        rolcanlogin: boolean
      }>(
        sql`SELECT rolname, rolbypassrls, rolcanlogin FROM pg_catalog.pg_roles WHERE rolname IN ('doku_checkout_definer', 'doku_settlement_definer') ORDER BY rolname`,
      )
      expect(roleCheck.rows).toEqual([
        { rolname: 'doku_checkout_definer', rolbypassrls: false, rolcanlogin: false },
        { rolname: 'doku_settlement_definer', rolbypassrls: false, rolcanlogin: false },
      ])
    })

    it('enforces payments_traveler_insert boundary: denies direct DOKU booking INSERT, allows authorized DOKU itinerary & Wise booking INSERTs, and rejects cross-traveler/invalid states', async () => {
      const bookingWiseId = randomUUID()
      const bookingConfirmedId = randomUUID()
      const itinPendingBId = randomUUID()
      let createdItinOrderId: string | null = null

      await adminDb.insert(bookings).values([
        {
          id: bookingWiseId,
          bookingCode: `ES-WISE-${runTag}`,
          userId: travelerA,
          experienceId: exp1pId,
          supplierId,
          serviceStartDate: '2026-12-19',
          serviceEndDate: '2026-12-20',
          scheduledEndAt: new Date('2026-12-20T10:00:00Z'),
          operatorTier: '1P',
          bookedPaxCount: 1,
          bookedUnitCount: 1,
          unitPriceIdr: 16_000_000,
          grossTotalIdr: 16_000_000,
          pdfCreditAppliedIdr: 0,
          netPayableIdr: 16_000_000,
          commissionRateBps: 1500,
          platformCommissionIdr: 2_400_000,
          supplierNetIdr: 13_600_000,
          cancelPolicySnapshotJson: {},
          productPolicyVersion: 1,
          bookingStatus: 'AWAITING_PAYMENT',
        },
        {
          id: bookingConfirmedId,
          bookingCode: `ES-CONF-${runTag}`,
          userId: travelerA,
          experienceId: exp1pId,
          supplierId,
          serviceStartDate: '2026-12-19',
          serviceEndDate: '2026-12-20',
          scheduledEndAt: new Date('2026-12-20T10:00:00Z'),
          operatorTier: '1P',
          bookedPaxCount: 1,
          bookedUnitCount: 1,
          unitPriceIdr: 16_000_000,
          grossTotalIdr: 16_000_000,
          pdfCreditAppliedIdr: 0,
          netPayableIdr: 16_000_000,
          commissionRateBps: 1500,
          platformCommissionIdr: 2_400_000,
          supplierNetIdr: 13_600_000,
          cancelPolicySnapshotJson: {},
          productPolicyVersion: 1,
          bookingStatus: 'BOOKING_CONFIRMED',
        },
      ])

      await adminDb.insert(itineraryOrders).values({
        id: itinPendingBId,
        userId: travelerB,
        itineraryProductId: itinProdId,
        orderStatus: 'PENDING_PAYMENT',
        creditStatus: 'UNREDEEMED',
      })

      try {
        // 1. Direct DOKU booking INSERT is DENIED for app_web (booking checkout is exclusively RPC-managed)
        await withTenantContext(
          webDb,
          { actorRole: 'traveler', userId: travelerA },
          async (tx) => {
            await expect(
              tx.execute(
                sql`INSERT INTO public.payments (
                  id, booking_id, provider, payment_channel, idempotency_key,
                  expected_idr, payment_reconciliation_status, payment_status
                ) VALUES (
                  gen_random_uuid(), ${bookingWiseId}::uuid, 'doku', 'QRIS', 'direct-doku-booking-' || gen_random_uuid()::text,
                  16000000, 'PENDING', 'CREATING_SESSION'
                )`,
              ),
            ).rejects.toMatchObject({ cause: { code: '42501' } })
          },
        )

        // 2. Authorized DOKU itinerary INSERT flow still succeeds via app_web + signed context
        const itinCheckout = await initiateItineraryDokuCheckoutCore(
          { itineraryProductId: itinProdId },
          { userId: travelerA, name: 'Traveler A', email: 'a@example.test' },
          {
            dbClient: webDb,
            skipRateLimit: true,
            gateway: {
              createHostedCheckout: vi.fn(async () => ({
                checkoutUrl: `https://sandbox.doku.test/itin/${runTag}`,
                checkoutExpiresAt: new Date(Date.now() + 3600_000),
                gatewayReference: `ITIN-${runTag}`,
                splitModeApplied: 'NONE' as const,
              })),
              queryTransactionStatus: vi.fn(),
            },
          },
        )
        createdItinOrderId = itinCheckout.orderId
        expect(itinCheckout.checkoutUrl).toBe(
          `https://sandbox.doku.test/itin/${runTag}`,
        )

        // 3. Existing Wise initial-payment INSERT behavior remains unchanged (payments_traveler_insert allows exact Wise INSERT payload; note initiateWise1pTransferCore's bookings FOR UPDATE remains separate future Wise RPC work)
        const wisePaymentId = randomUUID()
        const [wiseInserted] = await withTenantContext(
          webDb,
          { actorRole: 'traveler', userId: travelerA },
          async (tx) =>
            tx
              .insert(payments)
              .values({
                id: wisePaymentId,
                bookingId: bookingWiseId,
                provider: 'wise',
                paymentChannel: 'WISE_IDR_BANK_TRANSFER',
                idempotencyKey: `wise-init-${wisePaymentId}`,
                wiseRefCode: `WISE-${runTag}`,
                wiseQuoteExpiresAt: new Date(Date.now() + 30 * 60 * 1000),
                expectedIdr: 16_000_000,
                paymentReconciliationStatus: 'PENDING',
                paymentStatus: 'AWAITING_WISE_TRANSFER',
              })
              .returning(),
        )
        expect(wiseInserted.provider).toBe('wise')
        expect(wiseInserted.paymentStatus).toBe('AWAITING_WISE_TRANSFER')
        expect(wiseInserted.paymentReconciliationStatus).toBe('PENDING')

        const expectInsertDenied = async (query: ReturnType<typeof sql>) => {
          await withTenantContext(
            webDb,
            { actorRole: 'traveler', userId: travelerA },
            async (tx) => {
              await expect(tx.execute(query)).rejects.toMatchObject({
                cause: { code: '42501' },
              })
            },
          )
        }

        // 4. Cross-traveler booking (Wise) and cross-traveler itinerary (DOKU) INSERTs are DENIED
        await expectInsertDenied(
          sql`INSERT INTO public.payments (
            id, booking_id, provider, payment_channel, idempotency_key,
            expected_idr, payment_reconciliation_status, payment_status
          ) VALUES (
            gen_random_uuid(), ${bookingOtherId}::uuid, 'wise', 'WISE_IDR_BANK_TRANSFER', 'cross-wise-' || gen_random_uuid()::text,
            3000000, 'PENDING', 'AWAITING_WISE_TRANSFER'
          )`,
        )

        await expectInsertDenied(
          sql`INSERT INTO public.payments (
            id, itinerary_order_id, provider, payment_channel, idempotency_key,
            expected_idr, payment_reconciliation_status, payment_status
          ) VALUES (
            gen_random_uuid(), ${itinPendingBId}::uuid, 'doku', 'CARD,QRIS,VA,EWALLET', 'cross-itin-' || gen_random_uuid()::text,
            210000, 'PENDING', 'CREATING_SESSION'
          )`,
        )

        // 5. Missing, non-existent, mismatched, and wrong-status parent references are DENIED
        // Missing parent (both null)
        await expectInsertDenied(
          sql`INSERT INTO public.payments (
            id, provider, payment_channel, idempotency_key,
            expected_idr, payment_reconciliation_status, payment_status
          ) VALUES (
            gen_random_uuid(), 'doku', 'QRIS', 'missing-parent-' || gen_random_uuid()::text,
            210000, 'PENDING', 'CREATING_SESSION'
          )`,
        )

        // Non-existent booking UUID
        await expectInsertDenied(
          sql`INSERT INTO public.payments (
            id, booking_id, provider, payment_channel, idempotency_key,
            expected_idr, payment_reconciliation_status, payment_status
          ) VALUES (
            gen_random_uuid(), ${randomUUID()}::uuid, 'wise', 'WISE_IDR_BANK_TRANSFER', 'nonexistent-b-' || gen_random_uuid()::text,
            16000000, 'PENDING', 'AWAITING_WISE_TRANSFER'
          )`,
        )

        // Mismatched provider/target: Wise against itinerary order
        await expectInsertDenied(
          sql`INSERT INTO public.payments (
            id, itinerary_order_id, provider, payment_channel, idempotency_key,
            expected_idr, payment_reconciliation_status, payment_status
          ) VALUES (
            gen_random_uuid(), ${itinOrderId}::uuid, 'wise', 'WISE_IDR_BANK_TRANSFER', 'wise-itin-' || gen_random_uuid()::text,
            210000, 'PENDING', 'AWAITING_WISE_TRANSFER'
          )`,
        )

        // Wrong parent status: Wise against BOOKING_CONFIRMED booking
        await expectInsertDenied(
          sql`INSERT INTO public.payments (
            id, booking_id, provider, payment_channel, idempotency_key,
            expected_idr, payment_reconciliation_status, payment_status
          ) VALUES (
            gen_random_uuid(), ${bookingConfirmedId}::uuid, 'wise', 'WISE_IDR_BANK_TRANSFER', 'confirmed-wise-' || gen_random_uuid()::text,
            16000000, 'PENDING', 'AWAITING_WISE_TRANSFER'
          )`,
        )

        // Wrong parent status: DOKU against PDF_READY itinerary order
        await expectInsertDenied(
          sql`INSERT INTO public.payments (
            id, itinerary_order_id, provider, payment_channel, idempotency_key,
            expected_idr, payment_reconciliation_status, payment_status
          ) VALUES (
            gen_random_uuid(), ${itinOrderId}::uuid, 'doku', 'QRIS', 'pdf-ready-itin-' || gen_random_uuid()::text,
            210000, 'PENDING', 'CREATING_SESSION'
          )`,
        )

        // Invalid split_settlement_status on Wise booking INSERT
        await expectInsertDenied(
          sql`INSERT INTO public.payments (
            id, booking_id, provider, payment_channel, idempotency_key,
            split_settlement_status, expected_idr, payment_reconciliation_status, payment_status
          ) VALUES (
            gen_random_uuid(), ${bookingWiseId}::uuid, 'wise', 'WISE_IDR_BANK_TRANSFER', 'bad-split-' || gen_random_uuid()::text,
            'RECONCILED', 16000000, 'PENDING', 'AWAITING_WISE_TRANSFER'
          )`,
        )

        // Invalid payment_status on DOKU itinerary INSERT
        await expectInsertDenied(
          sql`INSERT INTO public.payments (
            id, itinerary_order_id, provider, payment_channel, gateway_reference, idempotency_key,
            expected_idr, payment_reconciliation_status, payment_status
          ) VALUES (
            gen_random_uuid(), ${createdItinOrderId}::uuid, 'doku', 'CARD,QRIS,VA,EWALLET', 'DOKU-BAD-' || gen_random_uuid()::text, 'bad-itin-paid-' || gen_random_uuid()::text,
            210000, 'PENDING', 'PAID'
          )`,
        )

        // Backdated created_at on payments INSERT is DENIED
        await expectInsertDenied(
          sql`INSERT INTO public.payments (
            id, booking_id, provider, payment_channel, idempotency_key,
            wise_ref_code, wise_quote_expires_at, expected_idr,
            payment_reconciliation_status, payment_status, created_at
          ) VALUES (
            gen_random_uuid(), ${bookingWiseId}::uuid, 'wise', 'WISE_IDR_BANK_TRANSFER', 'backdated-wise-' || gen_random_uuid()::text,
            'WISE-BACKDATE-' || gen_random_uuid()::text, now() + interval '30 minutes', 16000000,
            'PENDING', 'AWAITING_WISE_TRANSFER', '2020-01-01T00:00:00Z'::timestamptz
          )`,
        )

        // Cross-provider column pollution: Wise with non-null gateway_reference is DENIED
        await expectInsertDenied(
          sql`INSERT INTO public.payments (
            id, booking_id, provider, payment_channel, gateway_reference, idempotency_key,
            wise_ref_code, wise_quote_expires_at, expected_idr,
            payment_reconciliation_status, payment_status
          ) VALUES (
            gen_random_uuid(), ${bookingWiseId}::uuid, 'wise', 'WISE_IDR_BANK_TRANSFER', 'DOKU-SPOOF-' || gen_random_uuid()::text, 'wise-gw-' || gen_random_uuid()::text,
            'WISE-GW-' || gen_random_uuid()::text, now() + interval '30 minutes', 16000000,
            'PENDING', 'AWAITING_WISE_TRANSFER'
          )`,
        )

        // Cross-provider column pollution: DOKU itinerary with wise_ref_code is DENIED
        await expectInsertDenied(
          sql`INSERT INTO public.payments (
            id, itinerary_order_id, provider, payment_channel, gateway_reference, idempotency_key,
            wise_ref_code, expected_idr, payment_reconciliation_status, payment_status
          ) VALUES (
            gen_random_uuid(), ${createdItinOrderId}::uuid, 'doku', 'CARD,QRIS,VA,EWALLET', 'DOKU-WISE-POLLUTE-' || gen_random_uuid()::text, 'itin-wise-pollute-' || gen_random_uuid()::text,
            'WISE-POLLUTE-' || gen_random_uuid()::text, 210000, 'PENDING', 'CREATING_SESSION'
          )`,
        )

        // Backdated created_at on itinerary_orders INSERT is DENIED
        await expectInsertDenied(
          sql`INSERT INTO public.itinerary_orders (
            id, user_id, itinerary_product_id, order_status, credit_status, pdf_version, created_at
          ) VALUES (
            gen_random_uuid(), ${travelerA}, ${itinProdId}::uuid, 'PENDING_PAYMENT', 'UNREDEEMED', 1, '2020-01-01T00:00:00Z'::timestamptz
          )`,
        )

        // Mismatched pdf_version on itinerary_orders INSERT is DENIED
        await expectInsertDenied(
          sql`INSERT INTO public.itinerary_orders (
            id, user_id, itinerary_product_id, order_status, credit_status, pdf_version
          ) VALUES (
            gen_random_uuid(), ${travelerA}, ${itinProdId}::uuid, 'PENDING_PAYMENT', 'UNREDEEMED', 999
          )`,
        )
      } finally {
        await adminDb
          .delete(payments)
          .where(eq(payments.bookingId, bookingWiseId))
        if (createdItinOrderId) {
          await adminDb
            .delete(payments)
            .where(eq(payments.itineraryOrderId, createdItinOrderId))
          await adminDb
            .delete(itineraryOrders)
            .where(eq(itineraryOrders.id, createdItinOrderId))
        }
        await adminDb
          .delete(itineraryOrders)
          .where(eq(itineraryOrders.id, itinPendingBId))
        await adminDb
          .delete(bookings)
          .where(
            sql`id IN (${bookingWiseId}::uuid, ${bookingConfirmedId}::uuid)`,
          )
      }
    })
  },
)
