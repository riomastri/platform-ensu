import {
  availabilitySchedules,
  bookingStatusAuditLogs,
  bookings,
  db,
  experiences,
  notificationsOutbox,
  suppliers,
  withTenantContext,
} from '@encounter/db'
import { canSupplierEditCapacityBasis } from '@encounter/domain/catalog'
import {
  acquireMultiDayHoldTx,
  resolveRequestedQuantity,
} from '@encounter/domain/inventory'
import {
  RATE_LIMIT_POLICIES,
  consumePgRateLimitTx,
} from '@encounter/domain/rate-limit'
import { maskContactDetailsBeforeConfirmed } from '@encounter/domain/supplier'
import { ACTIVE_CAPACITY_BOOKING_STATUSES } from '@encounter/shared'
import { createServerFn } from '@tanstack/react-start'
import { and, asc, desc, eq, gte, inArray, lte } from 'drizzle-orm'
import { z } from 'zod'

import { enqueueJobInTx } from '#/lib/boss.server'
import { requireSupplierActor } from './session.server'

export const getSupplierDashboardFn = createServerFn({ method: 'GET' }).handler(
  async () => {
    const { actor, supplierId } = await requireSupplierActor()

    return withTenantContext(
      db,
      { actorRole: 'supplier', userId: actor.userId, supplierId },
      async (tx) => {
        const supplierRows = await tx
          .select()
          .from(suppliers)
          .where(eq(suppliers.id, supplierId))
          .limit(1)
        const supplier = supplierRows.at(0)

        const supplierExperiences = await tx
          .select()
          .from(experiences)
          .where(eq(experiences.supplierId, supplierId))

        const supplierBookings = await tx
          .select()
          .from(bookings)
          .where(eq(bookings.supplierId, supplierId))
          .orderBy(desc(bookings.createdAt))
          .limit(50)

        const maskedBookings = supplierBookings.map((b) => ({
          ...b,
          travelerContact: maskContactDetailsBeforeConfirmed(b.bookingStatus, {
            email: 'traveler@masked.local',
            phone: '+62811000000',
            whatsapp: '+62811000000',
          }),
        }))

        const expIds = supplierExperiences.map((e) => e.id)
        const schedules =
          expIds.length > 0
            ? await tx
                .select()
                .from(availabilitySchedules)
                .where(inArray(availabilitySchedules.experienceId, expIds))
                .orderBy(asc(availabilitySchedules.serviceDate))
                .limit(60)
            : []

        return {
          supplier: supplier ?? null,
          experiences: supplierExperiences,
          bookings: maskedBookings,
          schedules,
        }
      },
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
          throw new Error('Booking is not in SUPPLIER_REVIEW state.')
        }

        const expRows = await tx
          .select()
          .from(experiences)
          .where(eq(experiences.id, booking.experienceId))
          .limit(1)
        const exp = expRows.at(0)
        if (!exp || exp.isFrozenSafety) {
          throw new Error('Experience is frozen by safety protocol.')
        }

        const scheduleRows = await tx
          .select({ id: availabilitySchedules.id })
          .from(availabilitySchedules)
          .where(
            and(
              eq(availabilitySchedules.experienceId, booking.experienceId),
              gte(availabilitySchedules.serviceDate, booking.serviceStartDate),
              lte(availabilitySchedules.serviceDate, booking.serviceEndDate),
            ),
          )
          .orderBy(asc(availabilitySchedules.id))

        if (scheduleRows.length === 0) {
          throw new Error(
            'No availability schedules configured for requested dates.',
          )
        }

        const paymentExpiresAt = new Date(Date.now() + 6 * 60 * 60 * 1000)
        const requestedQty = resolveRequestedQuantity({
          inventoryMode: exp.inventoryMode,
          capacityBasis: exp.capacityBasis,
          paxCount: booking.bookedPaxCount,
          unitCount: booking.bookedUnitCount,
          maxPaxPerUnit: exp.maxPaxPerUnit,
        })

        await acquireMultiDayHoldTx(tx, {
          bookingId: booking.id,
          experienceId: booking.experienceId,
          serviceStartDate: booking.serviceStartDate,
          serviceEndDate: booking.serviceEndDate,
          requestedQty,
          expiresAt: paymentExpiresAt,
        })

        await tx
          .update(bookings)
          .set({ bookingStatus: 'AWAITING_PAYMENT' })
          .where(eq(bookings.id, booking.id))

        await tx.insert(bookingStatusAuditLogs).values({
          bookingId: booking.id,
          actorUserId: actor.userId,
          actorRole: 'supplier',
          fromState: 'SUPPLIER_REVIEW',
          toState: 'AWAITING_PAYMENT',
          notes: 'Supplier confirmed; 6-hour atomic inventory hold created.',
        })

        const outboxRows = await tx
          .insert(notificationsOutbox)
          .values({
            bookingId: booking.id,
            recipientUserId: booking.userId,
            channel: 'email',
            templateCode: 'BOOKING_SUPPLIER_CONFIRMED',
            payloadJson: {
              bookingCode: booking.bookingCode,
              expiresAt: paymentExpiresAt.toISOString(),
            },
          })
          .returning({ id: notificationsOutbox.id })
        const outbox = outboxRows.at(0)

        await enqueueJobInTx(
          tx,
          'booking.payment-timeout',
          { bookingId: booking.id },
          {
            singletonKey: `payment-timeout:${booking.id}`,
            startAfter: paymentExpiresAt,
          },
        )
        if (outbox) {
          await enqueueJobInTx(
            tx,
            'notify.dispatch',
            { outboxId: outbox.id },
            {
              singletonKey: `notify:${outbox.id}`,
              retryLimit: 5,
              retryBackoff: true,
            },
          )
        }

        return { bookingStatus: 'AWAITING_PAYMENT', paymentExpiresAt }
      },
    )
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
