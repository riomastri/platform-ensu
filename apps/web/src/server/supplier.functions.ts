import {
  availabilitySchedules,
  bookingStatusAuditLogs,
  bookings,
  db,
  withTenantContext,
} from '@encounter/db'
import { canSupplierEditCapacityBasis } from '@encounter/domain/catalog'
import {
  RATE_LIMIT_POLICIES,
  consumePgRateLimitTx,
} from '@encounter/domain/rate-limit'
import { maskContactDetailsBeforeConfirmed } from '@encounter/domain/supplier'
import { ACTIVE_CAPACITY_BOOKING_STATUSES } from '@encounter/shared'
import { createServerFn } from '@tanstack/react-start'
import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'

import { enqueueJobInTx } from '#/lib/boss.server'
import { requireSupplierActor } from './session.server'
import { loadSupplierDashboardTx } from './supplier-projections.server'
import {
  SupplierConfirmationError,
  confirmSupplierBookingCore,
} from './supplier-confirmation.server'

export const getSupplierDashboardFn = createServerFn({ method: 'GET' }).handler(
  async () => {
    const { actor, supplierId } = await requireSupplierActor()

    return withTenantContext(
      db,
      { actorRole: 'supplier', userId: actor.userId, supplierId },
      // Explicit supplier projection (no settlement credentials): see supplier-projections.server.ts
      (tx) => loadSupplierDashboardTx(tx, supplierId),
    )
  },
)

export const updateSupplierScheduleQuotaFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      scheduleId: z.string().uuid(),
      totalCapacity: z.number().int().min(0).max(500),
      isBlackout: z.boolean(),
    }),
  )
  .handler(async ({ data }) => {
    const { actor, supplierId } = await requireSupplierActor()

    return withTenantContext(
      db,
      { actorRole: 'supplier', userId: actor.userId, supplierId },
      async (tx) => {
        const scheduleRows = await tx
          .select()
          .from(availabilitySchedules)
          .where(eq(availabilitySchedules.id, data.scheduleId))
          .for('update')
          .limit(1)
        const schedule = scheduleRows.at(0)
        if (!schedule) throw new Error('Schedule not found.')

        if (data.totalCapacity < schedule.committedCapacity) {
          throw new Error(
            'Total capacity cannot be reduced below committed capacity.',
          )
        }

        const activeBookings = await tx
          .select({ id: bookings.id })
          .from(bookings)
          .where(
            and(
              eq(bookings.experienceId, schedule.experienceId),
              inArray(bookings.bookingStatus, [
                ...ACTIVE_CAPACITY_BOOKING_STATUSES,
              ]),
            ),
          )
          .limit(1)

        // capacity_basis tetap terkunci jika ada booking aktif
        const basisEditable = canSupplierEditCapacityBasis(
          activeBookings.length > 0 ? ['BOOKING_REQUESTED'] : [],
        )

        const [updated] = await tx
          .update(availabilitySchedules)
          .set({
            totalCapacity: data.totalCapacity,
            isBlackout: data.isBlackout,
          })
          .where(eq(availabilitySchedules.id, schedule.id))
          .returning()

        return { schedule: updated, basisEditable }
      },
    )
  })

export const getSupplierBookingDetailFn = createServerFn({ method: 'GET' })
  .validator(z.object({ bookingId: z.string().uuid() }))
  .handler(async ({ data }) => {
    const { actor, supplierId } = await requireSupplierActor()

    return withTenantContext(
      db,
      { actorRole: 'supplier', userId: actor.userId, supplierId },
      async (tx) => {
        const bookingRows = await tx
          .select()
          .from(bookings)
          .where(
            and(
              eq(bookings.id, data.bookingId),
              eq(bookings.supplierId, supplierId),
            ),
          )
          .limit(1)
        const booking = bookingRows.at(0)
        if (!booking) return null

        return {
          booking,
          travelerContact: maskContactDetailsBeforeConfirmed(
            booking.bookingStatus,
            {
              email: 'traveler@encountersumatra.com',
              phone: '+62811000000',
              whatsapp: '+62811000000',
            },
          ),
        }
      },
    )
  })

export const confirmSupplierBookingFn = createServerFn({ method: 'POST' })
  .validator(z.object({ bookingId: z.string().uuid() }))
  .handler(async ({ data }) => {
    const { actor, supplierId } = await requireSupplierActor()
    const result = await confirmSupplierBookingCore(
      { bookingId: data.bookingId },
      { userId: actor.userId, supplierId },
    )

    if (!result.ok) {
      throw new SupplierConfirmationError(
        result.status,
        result.code,
        result.message,
      )
    }

    return {
      bookingStatus: result.bookingStatus,
      paymentExpiresAt: result.paymentExpiresAt,
    }
  })

export const rejectSupplierBookingFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({ bookingId: z.string().uuid(), reason: z.string().min(3) }),
  )
  .handler(async ({ data }) => {
    const { actor, supplierId } = await requireSupplierActor()

    return withTenantContext(
      db,
      { actorRole: 'supplier', userId: actor.userId, supplierId },
      async (tx) => {
        const bookingRows = await tx
          .select()
          .from(bookings)
          .where(
            and(
              eq(bookings.id, data.bookingId),
              eq(bookings.supplierId, supplierId),
            ),
          )
          .for('update')
          .limit(1)
        const booking = bookingRows.at(0)

        if (!booking || booking.bookingStatus !== 'SUPPLIER_REVIEW') {
          throw new Error('Booking cannot be rejected in its current state.')
        }

        await tx
          .update(bookings)
          .set({ bookingStatus: 'REJECTED_BY_SUPPLIER' })
          .where(eq(bookings.id, booking.id))

        await tx.insert(bookingStatusAuditLogs).values({
          bookingId: booking.id,
          actorUserId: actor.userId,
          actorRole: 'supplier',
          fromState: 'SUPPLIER_REVIEW',
          toState: 'REJECTED_BY_SUPPLIER',
          notes: data.reason,
        })

        return { bookingStatus: 'REJECTED_BY_SUPPLIER' }
      },
    )
  })

export const verifyOpaqueVoucherTokenFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      bookingId: z.string().uuid(),
      token: z.string().min(16),
    }),
  )
  .handler(async ({ data }) => {
    const { actor, supplierId } = await requireSupplierActor()

    return withTenantContext(
      db,
      { actorRole: 'supplier', userId: actor.userId, supplierId },
      async (tx) => {
        const rate = await consumePgRateLimitTx(
          tx,
          `voucher_verify_fail:${supplierId}`,
          RATE_LIMIT_POLICIES.voucher_verify_fail,
        )
        if (!rate.allowed) {
          throw new Error(
            'Too many voucher verification attempts. Locked 15 minutes.',
          )
        }

        const bookingRows = await tx
          .select()
          .from(bookings)
          .where(
            and(
              eq(bookings.id, data.bookingId),
              eq(bookings.supplierId, supplierId),
              eq(bookings.bookingStatus, 'BOOKING_CONFIRMED'),
            ),
          )
          .limit(1)
        const booking = bookingRows.at(0)

        if (!booking || booking.webVoucherToken !== data.token.trim()) {
          return { valid: false, bookingCode: null }
        }

        return { valid: true, bookingCode: booking.bookingCode }
      },
    )
  })

export const markExperienceCompletedBySupplierFn = createServerFn({
  method: 'POST',
})
  .validator(
    z.object({
      bookingId: z.string().uuid(),
      verificationMethod: z.enum([
        'voucher_code',
        'traveler_otp',
        'recorded_acknowledgement',
      ]),
      evidenceReference: z.string().min(3),
    }),
  )
  .handler(async ({ data }) => {
    const { actor, supplierId } = await requireSupplierActor()

    return withTenantContext(
      db,
      { actorRole: 'supplier', userId: actor.userId, supplierId },
      async (tx) => {
        const bookingRows = await tx
          .select()
          .from(bookings)
          .where(
            and(
              eq(bookings.id, data.bookingId),
              eq(bookings.supplierId, supplierId),
            ),
          )
          .for('update')
          .limit(1)
        const booking = bookingRows.at(0)

        if (!booking) throw new Error('Booking not found.')
        if (booking.bookingStatus !== 'BOOKING_CONFIRMED') {
          throw new Error('Only BOOKING_CONFIRMED bookings can be completed.')
        }
        if (booking.experienceCompletedAt !== null) {
          throw new Error('Experience already marked as completed.')
        }
        if (
          booking.settlementStatus === 'DISPUTE_HOLD' ||
          booking.settlementStatus === 'CHARGEBACK_OPEN'
        ) {
          throw new Error('Blocked by active dispute or chargeback.')
        }
        if (Date.now() < booking.scheduledEndAt.getTime()) {
          throw new Error(
            'Temporal guard: cannot mark completed before scheduled_end_at.',
          )
        }

        const completedAt = new Date()
        const windowEndsAt = new Date(
          completedAt.getTime() + 24 * 60 * 60 * 1000,
        )

        await tx
          .update(bookings)
          .set({
            bookingStatus: 'EXPERIENCE_COMPLETED',
            reviewStatus: 'REVIEW_ELIGIBLE',
            experienceCompletedAt: completedAt,
            complaintWindowStartsAt: completedAt,
            complaintWindowEndsAt: windowEndsAt,
          })
          .where(eq(bookings.id, booking.id))

        await tx.insert(bookingStatusAuditLogs).values({
          bookingId: booking.id,
          actorUserId: actor.userId,
          actorRole: 'supplier',
          fromState: 'BOOKING_CONFIRMED',
          toState: 'EXPERIENCE_COMPLETED',
          completionSource: 'supplier_portal',
          verificationMethod: data.verificationMethod,
          evidenceReference: data.evidenceReference,
          notes: 'Supplier portal completion.',
        })

        await enqueueJobInTx(
          tx,
          'settlement.complaint-window-elapsed',
          { bookingId: booking.id },
          {
            singletonKey: `complaint-elapsed:${booking.id}`,
            startAfter: windowEndsAt,
          },
        )

        return {
          bookingStatus: 'EXPERIENCE_COMPLETED',
          complaintWindowEndsAt: windowEndsAt,
        }
      },
    )
  })
