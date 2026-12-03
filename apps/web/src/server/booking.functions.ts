import {
  aiEscalations,
  bookingStatusAuditLogs,
  bookings,
  db,
  disputes,
  experiences,
  itineraryOrders,
  suppliers,
  withTenantContext,
} from '@encounter/db'
import { computeTieredRefund } from '@encounter/domain/finance'
import { releaseHoldTx } from '@encounter/domain/inventory'
import { maskContactDetailsBeforeConfirmed } from '@encounter/domain/supplier'
import { createServerFn, createServerOnlyFn } from '@tanstack/react-start'
import { and, desc, eq } from 'drizzle-orm'
import { z } from 'zod'

import { createBookingRequestCore } from './booking-request.server'
import { requireAuthenticatedUser } from './session.server'

const createBookingRequestSchema = z.object({
  experienceId: z.string().uuid(),
  serviceStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  serviceEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  paxCount: z.number().int().min(1).max(50),
  unitCount: z.number().int().min(1).max(20).default(1),
})

export const handleCreateBookingRequest = createServerOnlyFn(
  async (data: z.infer<typeof createBookingRequestSchema>) => {
    const actor = await requireAuthenticatedUser()
    const res = await createBookingRequestCore(data, { userId: actor.userId })

    if (!res.ok) {
      throw new Error(res.message)
    }

    return {
      bookingId: res.bookingId,
      bookingCode: res.bookingCode,
      sla: res.sla,
      capacityPreflight: res.capacityPreflight,
    }
  },
)

export const createBookingRequestFn = createServerFn({ method: 'POST' })
  .validator(createBookingRequestSchema)
  .handler(async ({ data }) => handleCreateBookingRequest(data))

export const getBookingDetailForTravelerFn = createServerFn({ method: 'GET' })
  .validator(z.object({ bookingId: z.string().uuid() }))
  .handler(async ({ data }) => {
    const actor = await requireAuthenticatedUser()

    return withTenantContext(
      db,
      { actorRole: 'traveler', userId: actor.userId },
      async (tx) => {
        const bookingRows = await tx
          .select()
          .from(bookings)
          .where(
            and(
              eq(bookings.id, data.bookingId),
              eq(bookings.userId, actor.userId),
            ),
          )
          .limit(1)
        const booking = bookingRows.at(0)
        if (!booking) return null

        const expRows = await tx
          .select()
          .from(experiences)
          .where(eq(experiences.id, booking.experienceId))
          .limit(1)
        const exp = expRows.at(0)

        const supRows = await tx
          .select({ displayName: suppliers.displayName })
          .from(suppliers)
          .where(eq(suppliers.id, booking.supplierId))
          .limit(1)
        const sup = supRows.at(0)

        const bookingDisputes = await tx
          .select()
          .from(disputes)
          .where(eq(disputes.bookingId, booking.id))

        return {
          booking,
          experience: exp ?? null,
          supplierName: sup?.displayName ?? 'Verified Supplier',
          supplierContact: maskContactDetailsBeforeConfirmed(
            booking.bookingStatus,
            {
              email: 'ops@encountersumatra.com',
              phone: '+62-811-ENCOUNTER',
              whatsapp: '+62-811-ENCOUNTER',
            },
          ),
          disputes: bookingDisputes,
        }
      },
    )
  })

export const getMyBookingsHubFn = createServerFn({ method: 'GET' }).handler(
  async () => {
    const actor = await requireAuthenticatedUser()
    return withTenantContext(
      db,
      { actorRole: 'traveler', userId: actor.userId },
      async (tx) => {
        const [myBookings, myItineraries, myEscalations] = await Promise.all([
          tx
            .select()
            .from(bookings)
            .where(eq(bookings.userId, actor.userId))
            .orderBy(desc(bookings.createdAt))
            .limit(50),
          tx
            .select()
            .from(itineraryOrders)
            .where(eq(itineraryOrders.userId, actor.userId))
            .orderBy(desc(itineraryOrders.createdAt))
            .limit(50),
          tx
            .select()
            .from(aiEscalations)
            .where(eq(aiEscalations.userId, actor.userId))
            .orderBy(desc(aiEscalations.createdAt))
            .limit(30),
        ])

        return {
          bookings: myBookings,
          itineraryOrders: myItineraries,
          escalations: myEscalations,
        }
      },
    )
  },
)

export const cancelBookingByTravelerFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({ bookingId: z.string().uuid(), reason: z.string().min(3) }),
  )
  .handler(async ({ data }) => {
    const actor = await requireAuthenticatedUser()
    return withTenantContext(
      db,
      { actorRole: 'traveler', userId: actor.userId },
      async (tx) => {
        const bookingRows = await tx
          .select()
          .from(bookings)
          .where(
            and(
              eq(bookings.id, data.bookingId),
              eq(bookings.userId, actor.userId),
            ),
          )
          .for('update')
          .limit(1)
        const booking = bookingRows.at(0)

        if (!booking) throw new Error('Booking not found.')
        if (booking.bookingStatus !== 'BOOKING_CONFIRMED') {
          throw new Error('Only BOOKING_CONFIRMED bookings can be cancelled.')
        }

        const startMs = new Date(
          `${booking.serviceStartDate}T08:00:00+07:00`,
        ).getTime()
        const endMs = new Date(
          `${booking.serviceEndDate}T08:00:00+07:00`,
        ).getTime()
        const durationDays = Math.max(
          1,
          Math.round((endMs - startMs) / (1000 * 60 * 60 * 24)) + 1,
        )
        const hoursUntilStart = (startMs - Date.now()) / (1000 * 60 * 60)

        const refundCalc = computeTieredRefund({
          durationDays,
          hoursUntilStart,
          netPayableIdr: booking.netPayableIdr,
          hasPdfCreditApplied: booking.pdfCreditAppliedIdr > 0,
          reasonType: 'TRAVELER_CANCEL',
        })

        if (refundCalc.refundPct > 0) {
          await releaseHoldTx(tx, booking.id)
        }

        await tx
          .update(bookings)
          .set({
            bookingStatus: 'CANCELLED_BY_TRAVELER',
            settlementStatus:
              refundCalc.refundPct > 0
                ? 'REFUND_PENDING'
                : booking.settlementStatus,
          })
          .where(eq(bookings.id, booking.id))

        await tx.insert(bookingStatusAuditLogs).values({
          bookingId: booking.id,
          actorUserId: actor.userId,
          actorRole: 'traveler',
          fromState: 'BOOKING_CONFIRMED',
          toState: 'CANCELLED_BY_TRAVELER',
          notes: `${data.reason} (Tier ${refundCalc.refundPct}% -> IDR ${refundCalc.refundAmountIdr})`,
        })

        return refundCalc
      },
    )
  })

export const submitComplaint24hFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      bookingId: z.string().uuid(),
      description: z.string().min(10).max(2000),
    }),
  )
  .handler(async ({ data }) => {
    const actor = await requireAuthenticatedUser()
    return withTenantContext(
      db,
      { actorRole: 'traveler', userId: actor.userId },
      async (tx) => {
        const bookingRows = await tx
          .select()
          .from(bookings)
          .where(
            and(
              eq(bookings.id, data.bookingId),
              eq(bookings.userId, actor.userId),
            ),
          )
          .for('update')
          .limit(1)
        const booking = bookingRows.at(0)

        if (!booking || booking.bookingStatus !== 'EXPERIENCE_COMPLETED') {
          throw new Error(
            'Complaints can only be opened for completed experiences.',
          )
        }

        if (
          booking.complaintWindowEndsAt &&
          Date.now() > booking.complaintWindowEndsAt.getTime()
        ) {
          throw new Error('The 24-hour complaint window has elapsed.')
        }

        const [dispute] = await tx
          .insert(disputes)
          .values({
            bookingId: booking.id,
            disputeType: '24H_COMPLAINT',
            openedByUserId: actor.userId,
            status: 'OPEN',
            evidenceJson: { description: data.description },
          })
          .returning()

        await tx
          .update(bookings)
          .set({ settlementStatus: 'DISPUTE_HOLD' })
          .where(eq(bookings.id, booking.id))

        return dispute
      },
    )
  })
