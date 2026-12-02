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
} from '@encounter/db'
import * as schema from '@encounter/db/schema'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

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

describe.skipIf(!pgAvailable)(
  'PostgreSQL FORCE RLS single blocking payment per booking invariant (app_runtime)',
  () => {
    const runTag = randomUUID().slice(0, 8)
    const travelerId = `test-traveler-p2541-${runTag}`
    const orgId = `test-org-p2541-${runTag}`
    const provinceId = randomUUID()
    const regionId = randomUUID()
    const hubId = randomUUID()
    const supplierId = randomUUID()
    const expId = randomUUID()
    const itineraryProductId = randomUUID()
    const itineraryOrder1Id = randomUUID()
    const itineraryOrder2Id = randomUUID()

    const createdBookingIds: string[] = []

    function getRuntimeDb() {
      if (!pool) {
        throw new Error('PostgreSQL test pool is not initialized')
      }
      return drizzle({ client: pool, schema })
    }

    async function createBookingFixture(label: string): Promise<string> {
      const bookingId = randomUUID()
      createdBookingIds.push(bookingId)
      const db = getRuntimeDb()
      await withTenantContext(db, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(bookings).values({
          id: bookingId,
          bookingCode: `ES-2541-${label}-${bookingId.slice(0, 6).toUpperCase()}`,
          userId: travelerId,
          experienceId: expId,
          supplierId,
          serviceStartDate: '2026-12-20',
          serviceEndDate: '2026-12-21',
          scheduledEndAt: new Date('2026-12-21T10:00:00Z'),
          operatorTier: '1P',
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
          bookingStatus: 'AWAITING_PAYMENT',
        })
      })
      return bookingId
    }

    function makeBookingPaymentValues(params: {
      bookingId: string
      provider: 'doku' | 'wise'
      paymentReconciliationStatus: 'PENDING' | 'MATCHED' | 'MANUAL_REVIEW' | 'REJECTED'
      paymentStatus: string
      suffix: string
    }) {
      return {
        bookingId: params.bookingId,
        provider: params.provider,
        paymentChannel: params.provider === 'doku' ? 'QRIS' : 'WISE_1P',
        gatewayReference: `gw-${params.provider}-${params.suffix}-${runTag}`,
        idempotencyKey: `idem-${params.provider}-${params.suffix}-${runTag}-${randomUUID().slice(0, 6)}`,
        dokuRequestId:
          params.provider === 'doku'
            ? `doku-req-${params.suffix}-${runTag}-${randomUUID().slice(0, 6)}`
            : null,
        wiseRefCode:
          params.provider === 'wise'
            ? `WISE-${params.suffix.toUpperCase()}-${randomUUID().slice(0, 6)}`
            : null,
        expectedIdr: 1_000_000,
        actualReceivedIdr:
          params.paymentReconciliationStatus === 'MATCHED' ? 1_000_000 : null,
        paymentReconciliationStatus: params.paymentReconciliationStatus,
        paymentStatus: params.paymentStatus,
      }
    }

    beforeAll(async () => {
      const db = getRuntimeDb()
      await withTenantContext(db, { actorRole: 'admin' }, async (tx) => {
        await tx.insert(user).values({
          id: travelerId,
          name: 'Test Traveler 25.4.1',
          email: `traveler-2541-${runTag}@example.test`,
          emailVerified: true,
          role: 'traveler',
        })

        await tx.insert(organization).values({
          id: orgId,
          name: `Test Org 25.4.1 ${runTag}`,
          slug: `test-org-2541-${runTag}`,
        })

        await tx.insert(provinces).values({
          id: provinceId,
          slug: `test-prov-2541-${runTag}`,
          nameId: 'Provinsi Uji 25.4.1',
          nameEn: 'Test Province 25.4.1',
          expansionWave: 1,
          isBookable: true,
        })

        await tx.insert(regions).values({
          id: regionId,
          provinceId,
          slug: `test-region-2541-${runTag}`,
          nameId: 'Kabupaten Uji 25.4.1',
          nameEn: 'Test Region 25.4.1',
          adminType: 'kabupaten',
          expansionWave: 1,
        })

        await tx.execute(
          sql`INSERT INTO public.transit_hubs (id, province_id, hub_type, code, name, geom, weather_zone_id, requires_h_minus_1)
              VALUES (${hubId}::uuid, ${provinceId}::uuid, 'airport', ${`H2541-${runTag}`}, 'Test Hub 25.4.1', ST_GeogFromText('SRID=4326;POINT(100.3543 -0.9471)'), 'WIB-1', false)`,
        )

        await tx.insert(suppliers).values({
          id: supplierId,
          organizationId: orgId,
          displayName: `Test Supplier 25.4.1 ${runTag}`,
          kybStatus: 'APPROVED',
          isActive: true,
          isUrgentApproved: false,
          bankAccountSettlementId: 'bank-test-2541',
        })

        await tx.insert(experiences).values({
          id: expId,
          supplierId,
          regionId,
          transitHubId: hubId,
          slug: `test-exp-2541-${runTag}`,
          category: 'guided-experience',
          titleId: 'Pengalaman Uji 25.4.1',
          titleEn: 'Test Experience 25.4.1',
          summaryId: 'Ringkasan',
          summaryEn: 'Summary',
          operatorTier: '1P',
          basePriceIdr: 500_000,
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
          slug: `test-itin-2541-${runTag}`,
          titleId: 'Itinerary Uji',
          titleEn: 'Test Itinerary',
          summaryId: 'Ringkasan Uji',
          summaryEn: 'Test Summary',
          priceIdr: 250_000,
        })

        await tx.insert(itineraryOrders).values([
          {
            id: itineraryOrder1Id,
            userId: travelerId,
            itineraryProductId,
            orderStatus: 'PENDING_PAYMENT',
            creditStatus: 'UNREDEEMED',
          },
          {
            id: itineraryOrder2Id,
            userId: travelerId,
            itineraryProductId,
            orderStatus: 'PENDING_PAYMENT',
            creditStatus: 'UNREDEEMED',
          },
        ])
      })
    })

    afterAll(async () => {
      if (!pool) return
      const db = getRuntimeDb()
      await withTenantContext(db, { actorRole: 'admin' }, async (tx) => {
        if (createdBookingIds.length > 0) {
          await tx
            .delete(payments)
            .where(inArray(payments.bookingId, createdBookingIds))
          await tx
            .delete(bookings)
            .where(inArray(bookings.id, createdBookingIds))
        }
        await tx
          .delete(payments)
          .where(
            inArray(payments.itineraryOrderId, [
              itineraryOrder1Id,
              itineraryOrder2Id,
            ]),
          )
        await tx
          .delete(itineraryOrders)
          .where(
            inArray(itineraryOrders.id, [
              itineraryOrder1Id,
              itineraryOrder2Id,
            ]),
          )
        await tx
          .delete(itineraryProducts)
          .where(eq(itineraryProducts.id, itineraryProductId))
        await tx.delete(experiences).where(eq(experiences.id, expId))
        await tx.delete(suppliers).where(eq(suppliers.id, supplierId))
        await tx.delete(transitHubs).where(eq(transitHubs.id, hubId))
        await tx.delete(regions).where(eq(regions.id, regionId))
        await tx.delete(provinces).where(eq(provinces.id, provinceId))
        await tx.delete(organization).where(eq(organization.id, orgId))
        await tx.delete(user).where(eq(user.id, travelerId))
      })
      await pool.end()
    })

    it('runs under app_runtime with FORCE ROW LEVEL SECURITY and verified partial unique index', async () => {
      const db = getRuntimeDb()
      await withTenantContext(db, { actorRole: 'worker' }, async (tx) => {
        const roleRes = await tx.execute(
          sql`SELECT current_user AS current_user, current_setting('app.actor_role', true) AS actor_role`,
        )
        const rlsRes = await tx.execute(
          sql`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'payments'`,
        )
        const idxRes = await tx.execute(
          sql`SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'payments' AND indexname = 'payments_one_active_per_booking_idx'`,
        )

        expect(roleRes.rows[0]?.current_user).toBe('app_runtime')
        expect(roleRes.rows[0]?.actor_role).toBe('worker')
        expect(rlsRes.rows[0]?.relrowsecurity).toBe(true)
        expect(rlsRes.rows[0]?.relforcerowsecurity).toBe(true)
        expect(idxRes.rows).toHaveLength(1)
        expect(String(idxRes.rows[0]?.indexdef)).toContain(
          'payments_one_active_per_booking_idx',
        )
        expect(String(idxRes.rows[0]?.indexdef)).toContain(
          "payment_reconciliation_status = 'REJECTED'::payment_reconciliation_status",
        )
        expect(String(idxRes.rows[0]?.indexdef)).toContain(
          "payment_status = 'FAILED'::text",
        )
      })
    })

    describe('A. Blocking states', () => {
      it('1-2. accepts first DOKU PENDING and rejects second DOKU PENDING with different idempotency key', async () => {
        const bookingId = await createBookingFixture('A1')
        const db = getRuntimeDb()

        await withTenantContext(
          db,
          { actorRole: 'traveler', userId: travelerId },
          async (tx) => {
            await tx.insert(payments).values(
              makeBookingPaymentValues({
                bookingId,
                provider: 'doku',
                paymentReconciliationStatus: 'PENDING',
                paymentStatus: 'INITIATED',
                suffix: 'a1-first',
              }),
            )
          },
        )

        let capturedErr: unknown
        try {
          await withTenantContext(
            db,
            { actorRole: 'traveler', userId: travelerId },
            async (tx) => {
              await tx.insert(payments).values(
                makeBookingPaymentValues({
                  bookingId,
                  provider: 'doku',
                  paymentReconciliationStatus: 'PENDING',
                  paymentStatus: 'INITIATED',
                  suffix: 'a1-second',
                }),
              )
            },
          )
        } catch (err) {
          capturedErr = err
        }

        expect(getPgErrorCode(capturedErr)).toBe('23505')
        expect(getPgConstraint(capturedErr)).toBe(
          'payments_one_active_per_booking_idx',
        )
      })

      it('3. rejects Wise PENDING after DOKU PENDING', async () => {
        const bookingId = await createBookingFixture('A3')
        const db = getRuntimeDb()

        await withTenantContext(
          db,
          { actorRole: 'traveler', userId: travelerId },
          async (tx) => {
            await tx.insert(payments).values(
              makeBookingPaymentValues({
                bookingId,
                provider: 'doku',
                paymentReconciliationStatus: 'PENDING',
                paymentStatus: 'INITIATED',
                suffix: 'a3-doku',
              }),
            )
          },
        )

        let capturedErr: unknown
        try {
          await withTenantContext(
            db,
            { actorRole: 'traveler', userId: travelerId },
            async (tx) => {
              await tx.insert(payments).values(
                makeBookingPaymentValues({
                  bookingId,
                  provider: 'wise',
                  paymentReconciliationStatus: 'PENDING',
                  paymentStatus: 'AWAITING_TRANSFER',
                  suffix: 'a3-wise',
                }),
              )
            },
          )
        } catch (err) {
          capturedErr = err
        }

        expect(getPgErrorCode(capturedErr)).toBe('23505')
        expect(getPgConstraint(capturedErr)).toBe(
          'payments_one_active_per_booking_idx',
        )
      })

      it('4. rejects DOKU PENDING after Wise PENDING', async () => {
        const bookingId = await createBookingFixture('A4')
        const db = getRuntimeDb()

        await withTenantContext(
          db,
          { actorRole: 'traveler', userId: travelerId },
          async (tx) => {
            await tx.insert(payments).values(
              makeBookingPaymentValues({
                bookingId,
                provider: 'wise',
                paymentReconciliationStatus: 'PENDING',
                paymentStatus: 'AWAITING_TRANSFER',
                suffix: 'a4-wise',
              }),
            )
          },
        )

        let capturedErr: unknown
        try {
          await withTenantContext(
            db,
            { actorRole: 'traveler', userId: travelerId },
            async (tx) => {
              await tx.insert(payments).values(
                makeBookingPaymentValues({
                  bookingId,
                  provider: 'doku',
                  paymentReconciliationStatus: 'PENDING',
                  paymentStatus: 'INITIATED',
                  suffix: 'a4-doku',
                }),
              )
            },
          )
        } catch (err) {
          capturedErr = err
        }

        expect(getPgErrorCode(capturedErr)).toBe('23505')
        expect(getPgConstraint(capturedErr)).toBe(
          'payments_one_active_per_booking_idx',
        )
      })

      it('5. blocks new payment when existing payment is MATCHED', async () => {
        const bookingId = await createBookingFixture('A5')
        const db = getRuntimeDb()

        await withTenantContext(db, { actorRole: 'worker' }, async (tx) => {
          await tx.insert(payments).values(
            makeBookingPaymentValues({
              bookingId,
              provider: 'doku',
              paymentReconciliationStatus: 'MATCHED',
              paymentStatus: 'SUCCESS',
              suffix: 'a5-matched',
            }),
          )
        })

        let capturedErr: unknown
        try {
          await withTenantContext(
            db,
            { actorRole: 'traveler', userId: travelerId },
            async (tx) => {
              await tx.insert(payments).values(
                makeBookingPaymentValues({
                  bookingId,
                  provider: 'wise',
                  paymentReconciliationStatus: 'PENDING',
                  paymentStatus: 'AWAITING_TRANSFER',
                  suffix: 'a5-wise',
                }),
              )
            },
          )
        } catch (err) {
          capturedErr = err
        }

        expect(getPgErrorCode(capturedErr)).toBe('23505')
      })

      it('6. blocks new payment when existing payment is MANUAL_REVIEW', async () => {
        const bookingId = await createBookingFixture('A6')
        const db = getRuntimeDb()

        await withTenantContext(db, { actorRole: 'worker' }, async (tx) => {
          await tx.insert(payments).values(
            makeBookingPaymentValues({
              bookingId,
              provider: 'doku',
              paymentReconciliationStatus: 'MANUAL_REVIEW',
              paymentStatus: 'LATE_SUCCESS_AFTER_EXPIRED',
              suffix: 'a6-mr',
            }),
          )
        })

        let capturedErr: unknown
        try {
          await withTenantContext(
            db,
            { actorRole: 'traveler', userId: travelerId },
            async (tx) => {
              await tx.insert(payments).values(
                makeBookingPaymentValues({
                  bookingId,
                  provider: 'doku',
                  paymentReconciliationStatus: 'PENDING',
                  paymentStatus: 'INITIATED',
                  suffix: 'a6-doku',
                }),
              )
            },
          )
        } catch (err) {
          capturedErr = err
        }

        expect(getPgErrorCode(capturedErr)).toBe('23505')
      })

      it('7. blocks new payment when existing payment is REJECTED + EXPIRED', async () => {
        const bookingId = await createBookingFixture('A7')
        const db = getRuntimeDb()

        await withTenantContext(db, { actorRole: 'worker' }, async (tx) => {
          await tx.insert(payments).values(
            makeBookingPaymentValues({
              bookingId,
              provider: 'doku',
              paymentReconciliationStatus: 'REJECTED',
              paymentStatus: 'EXPIRED',
              suffix: 'a7-exp',
            }),
          )
        })

        let capturedErr: unknown
        try {
          await withTenantContext(
            db,
            { actorRole: 'traveler', userId: travelerId },
            async (tx) => {
              await tx.insert(payments).values(
                makeBookingPaymentValues({
                  bookingId,
                  provider: 'wise',
                  paymentReconciliationStatus: 'PENDING',
                  paymentStatus: 'AWAITING_TRANSFER',
                  suffix: 'a7-wise',
                }),
              )
            },
          )
        } catch (err) {
          capturedErr = err
        }

        expect(getPgErrorCode(capturedErr)).toBe('23505')
      })

      it('8. blocks new payment when existing payment is REJECTED + other non-definitive reason', async () => {
        const bookingId = await createBookingFixture('A8')
        const db = getRuntimeDb()

        await withTenantContext(db, { actorRole: 'worker' }, async (tx) => {
          await tx.insert(payments).values(
            makeBookingPaymentValues({
              bookingId,
              provider: 'doku',
              paymentReconciliationStatus: 'REJECTED',
              paymentStatus: 'CANCELLED',
              suffix: 'a8-other',
            }),
          )
        })

        let capturedErr: unknown
        try {
          await withTenantContext(
            db,
            { actorRole: 'traveler', userId: travelerId },
            async (tx) => {
              await tx.insert(payments).values(
                makeBookingPaymentValues({
                  bookingId,
                  provider: 'doku',
                  paymentReconciliationStatus: 'PENDING',
                  paymentStatus: 'INITIATED',
                  suffix: 'a8-doku',
                }),
              )
            },
          )
        } catch (err) {
          capturedErr = err
        }

        expect(getPgErrorCode(capturedErr)).toBe('23505')
      })
    })

    describe('B. Definitive failure exception', () => {
      it('9-11. permits new attempt (including different provider) after REJECTED + FAILED and keeps failed row intact', async () => {
        const bookingId = await createBookingFixture('B9')
        const db = getRuntimeDb()

        const failedPayment = makeBookingPaymentValues({
          bookingId,
          provider: 'doku',
          paymentReconciliationStatus: 'REJECTED',
          paymentStatus: 'FAILED',
          suffix: 'b9-failed',
        })

        await withTenantContext(db, { actorRole: 'worker' }, async (tx) => {
          await tx.insert(payments).values(failedPayment)
        })

        const retryPayment = makeBookingPaymentValues({
          bookingId,
          provider: 'wise',
          paymentReconciliationStatus: 'PENDING',
          paymentStatus: 'AWAITING_TRANSFER',
          suffix: 'b9-wise-retry',
        })

        await withTenantContext(
          db,
          { actorRole: 'traveler', userId: travelerId },
          async (tx) => {
            await tx.insert(payments).values(retryPayment)
          },
        )

        const rows = await withTenantContext(
          db,
          { actorRole: 'worker' },
          async (tx) =>
            tx
              .select()
              .from(payments)
              .where(eq(payments.bookingId, bookingId)),
        )

        expect(rows).toHaveLength(2)
        const preservedFailed = rows.find(
          (r) => r.idempotencyKey === failedPayment.idempotencyKey,
        )
        const activeRetry = rows.find(
          (r) => r.idempotencyKey === retryPayment.idempotencyKey,
        )
        expect(preservedFailed?.paymentReconciliationStatus).toBe('REJECTED')
        expect(preservedFailed?.paymentStatus).toBe('FAILED')
        expect(preservedFailed?.provider).toBe('doku')
        expect(activeRetry?.paymentReconciliationStatus).toBe('PENDING')
        expect(activeRetry?.provider).toBe('wise')
      })
    })

    describe('C. Itinerary isolation', () => {
      it('12. permits multiple itinerary-order payment records with NULL booking_id', async () => {
        const db = getRuntimeDb()

        await withTenantContext(
          db,
          { actorRole: 'traveler', userId: travelerId },
          async (tx) => {
            await tx.insert(payments).values([
              {
                itineraryOrderId: itineraryOrder1Id,
                provider: 'doku',
                paymentChannel: 'QRIS',
                gatewayReference: `itin-1-${runTag}`,
                idempotencyKey: `idem-itin-1-${runTag}`,
                dokuRequestId: `doku-itin-1-${runTag}`,
                expectedIdr: 250_000,
                paymentReconciliationStatus: 'REJECTED',
                paymentStatus: 'FAILED',
              },
              {
                itineraryOrderId: itineraryOrder1Id,
                provider: 'doku',
                paymentChannel: 'VA_BCA',
                gatewayReference: `itin-1b-${runTag}`,
                idempotencyKey: `idem-itin-1b-${runTag}`,
                dokuRequestId: `doku-itin-1b-${runTag}`,
                expectedIdr: 250_000,
                paymentReconciliationStatus: 'PENDING',
                paymentStatus: 'INITIATED',
              },
              {
                itineraryOrderId: itineraryOrder2Id,
                provider: 'doku',
                paymentChannel: 'QRIS',
                gatewayReference: `itin-2-${runTag}`,
                idempotencyKey: `idem-itin-2-${runTag}`,
                dokuRequestId: `doku-itin-2-${runTag}`,
                expectedIdr: 250_000,
                paymentReconciliationStatus: 'PENDING',
                paymentStatus: 'INITIATED',
              },
            ])
          },
        )

        const rows = await withTenantContext(
          db,
          { actorRole: 'worker' },
          async (tx) =>
            tx
              .select()
              .from(payments)
              .where(
                inArray(payments.itineraryOrderId, [
                  itineraryOrder1Id,
                  itineraryOrder2Id,
                ]),
              ),
        )

        expect(rows).toHaveLength(3)
        expect(rows.every((r) => r.bookingId === null)).toBe(true)
      })
    })

    describe('D. Concurrent insertion', () => {
      it('13. concurrent DOKU and Wise inserts for the same booking produce at most one blocking payment', async () => {
        const bookingId = await createBookingFixture('D13')
        const db = getRuntimeDb()

        const results = await Promise.allSettled([
          withTenantContext(
            db,
            { actorRole: 'traveler', userId: travelerId },
            async (tx) => {
              await tx.insert(payments).values(
                makeBookingPaymentValues({
                  bookingId,
                  provider: 'doku',
                  paymentReconciliationStatus: 'PENDING',
                  paymentStatus: 'INITIATED',
                  suffix: 'd13-doku',
                }),
              )
            },
          ),
          withTenantContext(
            db,
            { actorRole: 'traveler', userId: travelerId },
            async (tx) => {
              await tx.insert(payments).values(
                makeBookingPaymentValues({
                  bookingId,
                  provider: 'wise',
                  paymentReconciliationStatus: 'PENDING',
                  paymentStatus: 'AWAITING_TRANSFER',
                  suffix: 'd13-wise',
                }),
              )
            },
          ),
        ])

        const fulfilled = results.filter((r) => r.status === 'fulfilled')
        const rejected = results.filter(
          (r): r is PromiseRejectedResult => r.status === 'rejected',
        )

        expect(fulfilled).toHaveLength(1)
        expect(rejected).toHaveLength(1)
        expect(getPgErrorCode(rejected[0].reason)).toBe('23505')
        expect(getPgConstraint(rejected[0].reason)).toBe(
          'payments_one_active_per_booking_idx',
        )

        const rows = await withTenantContext(
          db,
          { actorRole: 'worker' },
          async (tx) =>
            tx
              .select()
              .from(payments)
              .where(eq(payments.bookingId, bookingId)),
        )
        expect(rows).toHaveLength(1)
      })

      it('14. concurrent two-DOKU inserts with different idempotency keys produce at most one blocking payment', async () => {
        const bookingId = await createBookingFixture('D14')
        const db = getRuntimeDb()

        const results = await Promise.allSettled([
          withTenantContext(
            db,
            { actorRole: 'traveler', userId: travelerId },
            async (tx) => {
              await tx.insert(payments).values(
                makeBookingPaymentValues({
                  bookingId,
                  provider: 'doku',
                  paymentReconciliationStatus: 'PENDING',
                  paymentStatus: 'INITIATED',
                  suffix: 'd14-a',
                }),
              )
            },
          ),
          withTenantContext(
            db,
            { actorRole: 'traveler', userId: travelerId },
            async (tx) => {
              await tx.insert(payments).values(
                makeBookingPaymentValues({
                  bookingId,
                  provider: 'doku',
                  paymentReconciliationStatus: 'PENDING',
                  paymentStatus: 'INITIATED',
                  suffix: 'd14-b',
                }),
              )
            },
          ),
        ])

        const fulfilled = results.filter((r) => r.status === 'fulfilled')
        const rejected = results.filter(
          (r): r is PromiseRejectedResult => r.status === 'rejected',
        )

        expect(fulfilled).toHaveLength(1)
        expect(rejected).toHaveLength(1)
        expect(getPgErrorCode(rejected[0].reason)).toBe('23505')

        const rows = await withTenantContext(
          db,
          { actorRole: 'worker' },
          async (tx) =>
            tx
              .select()
              .from(payments)
              .where(eq(payments.bookingId, bookingId)),
        )
        expect(rows).toHaveLength(1)
      })

      it('15. new insert succeeds after REJECTED + FAILED even when concurrent with another retry', async () => {
        const bookingId = await createBookingFixture('D15')
        const db = getRuntimeDb()

        await withTenantContext(db, { actorRole: 'worker' }, async (tx) => {
          await tx.insert(payments).values(
            makeBookingPaymentValues({
              bookingId,
              provider: 'doku',
              paymentReconciliationStatus: 'REJECTED',
              paymentStatus: 'FAILED',
              suffix: 'd15-failed',
            }),
          )
        })

        const results = await Promise.allSettled([
          withTenantContext(
            db,
            { actorRole: 'traveler', userId: travelerId },
            async (tx) => {
              await tx.insert(payments).values(
                makeBookingPaymentValues({
                  bookingId,
                  provider: 'doku',
                  paymentReconciliationStatus: 'PENDING',
                  paymentStatus: 'INITIATED',
                  suffix: 'd15-retry-doku',
                }),
              )
            },
          ),
          withTenantContext(
            db,
            { actorRole: 'traveler', userId: travelerId },
            async (tx) => {
              await tx.insert(payments).values(
                makeBookingPaymentValues({
                  bookingId,
                  provider: 'wise',
                  paymentReconciliationStatus: 'PENDING',
                  paymentStatus: 'AWAITING_TRANSFER',
                  suffix: 'd15-retry-wise',
                }),
              )
            },
          ),
        ])

        const fulfilled = results.filter((r) => r.status === 'fulfilled')
        const rejected = results.filter(
          (r): r is PromiseRejectedResult => r.status === 'rejected',
        )

        expect(fulfilled).toHaveLength(1)
        expect(rejected).toHaveLength(1)
        expect(getPgErrorCode(rejected[0].reason)).toBe('23505')

        const rows = await withTenantContext(
          db,
          { actorRole: 'worker' },
          async (tx) =>
            tx
              .select()
              .from(payments)
              .where(
                and(
                  eq(payments.bookingId, bookingId),
                ),
              ),
        )
        expect(rows).toHaveLength(2)
      })
    })
  },
)
