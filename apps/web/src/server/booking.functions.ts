import {
  aiEscalations,
  bookingStatusAuditLogs,
  bookings,
  db,
  disputes,
  experiences,
  itineraryOrders,
  notificationsOutbox,
  suppliers,
  withTenantContext,
} from '@encounter/db'
import {
  computeBookingFinancialSnapshot,
  evaluateSupplierReviewSla,
  generateBookingCode,
} from '@encounter/domain/booking'
import { computeTieredRefund } from '@encounter/domain/finance'
import { releaseHoldTx } from '@encounter/domain/inventory'
import {
  RATE_LIMIT_POLICIES,
  consumePgRateLimitTx,
} from '@encounter/domain/rate-limit'
import { isDestinationBlocked } from '@encounter/domain/safety'
import { maskContactDetailsBeforeConfirmed } from '@encounter/domain/supplier'
import { createServerFn } from '@tanstack/react-start'
import { and, desc, eq } from 'drizzle-orm'
import { z } from 'zod'

import { enqueueJobInTx } from '#/lib/boss.server'
import { requireAuthenticatedUser } from './session.server'

export const createBookingRequestFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      experienceId: z.string().uuid(),
      serviceStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      serviceEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      paxCount: z.number().int().min(1).max(50),
      unitCount: z.number().int().min(1).max(20).default(1),
    }),
  )
  .handler(async ({ data }) => {
    const actor = await requireAuthenticatedUser()

    return withTenantContext(
      db,
      { actorRole: 'traveler', userId: actor.userId },
      async (tx) => {
        const rate = await consumePgRateLimitTx(
          tx,
          `booking_request_confirm:${actor.userId}`,
          RATE_LIMIT_POLICIES.booking_request_confirm,
        )
        if (!rate.allowed) {
          throw new Error('Rate limit exceeded for booking requests.')
        }

        const expRows = await tx
          .select()
          .from(experiences)
          .where(eq(experiences.id, data.experienceId))
          .limit(1)
        const exp = expRows.at(0)
        if (!exp) {
          throw new Error('Experience not found.')
        }
        if (
          isDestinationBlocked(exp.slug) ||
          exp.titleEn.toLowerCase().includes('marapi')
        ) {
          throw new Error(
            'Booking rejected by safety rule: destination permanently blocked.',
          )
        }

        const supRows = await tx
          .select()
          .from(suppliers)
          .where(eq(suppliers.id, exp.supplierId))
          .limit(1)
        const sup = supRows.at(0)
        if (!sup) {
          throw new Error('Supplier not found.')
        }

        const startMs = new Date(
          `${data.serviceStartDate}T08:00:00+07:00`,
        ).getTime()
        const hoursUntilStart = (startMs - Date.now()) / (1000 * 60 * 60)

        const sla = evaluateSupplierReviewSla({
          supplierIsUrgentApproved: sup.isUrgentApproved,
          supplierIsActive: sup.isActive,
          supplierKybStatus: sup.kybStatus,
          experienceSupportsUrgentSla: exp.supportsUrgentSla,
          minimumAdvanceHours: exp.minimumAdvanceHours,
          urgentBookingWindowHours: exp.urgentBookingWindowHours,
          isFrozenSafety: exp.isFrozenSafety,
          timeToActivityStartHours: hoursUntilStart,
        })

        if (!sla.allowed) {
          throw new Error(
            `Booking rejected by safety/advance rule: ${sla.reason}`,
          )
        }

        const startD = new Date(data.serviceStartDate)
        const endD = new Date(data.serviceEndDate)
        const durationDays = Math.max(
          1,
          Math.round(
            (endD.getTime() - startD.getTime()) / (1000 * 60 * 60 * 24),
          ) + 1,
        )

        const snapshot = computeBookingFinancialSnapshot({
          operatorTier: exp.operatorTier,
          inventoryMode: exp.inventoryMode,
          unitPriceIdr: exp.basePriceIdr,
          paxCount: data.paxCount,
          unitCount: data.unitCount,
          durationDays,
          communitySharePct: exp.communitySharePct
            ? Number(exp.communitySharePct)
            : null,
        })

        const insertedBookings = await tx
          .insert(bookings)
          .values({
            bookingCode: generateBookingCode(),
            userId: actor.userId,
            experienceId: exp.id,
            supplierId: exp.supplierId,
            serviceStartDate: data.serviceStartDate,
            serviceEndDate: data.serviceEndDate,
            scheduledEndAt: new Date(`${data.serviceEndDate}T17:00:00+07:00`),
            operatorTier: exp.operatorTier,
            bookedPaxCount: data.paxCount,
            bookedUnitCount: data.unitCount,
            unitPriceIdr: exp.basePriceIdr,
            grossTotalIdr: snapshot.grossTotalIdr,
            pdfCreditAppliedIdr: snapshot.pdfCreditAppliedIdr,
            netPayableIdr: snapshot.netPayableIdr,
            commissionRateBps: snapshot.commissionRateBps,
            platformCommissionIdr: snapshot.platformCommissionIdr,
            supplierNetIdr: snapshot.supplierNetIdr,
            communitySharePct: exp.communitySharePct,
            communityShareIdr: snapshot.communityShareIdr,
            cancelPolicySnapshotJson: exp.customCancelPolicyJson ?? {},
            productPolicyVersion: exp.policyVersion,
            bookingStatus: 'SUPPLIER_REVIEW',
          })
          .returning()
        const booking = insertedBookings.at(0)

        if (!booking) {
          throw new Error('Failed to create booking.')
        }

        await tx.insert(bookingStatusAuditLogs).values({
          bookingId: booking.id,
          actorUserId: actor.userId,
          actorRole: 'traveler',
          fromState: 'BOOKING_REQUESTED',
          toState: 'SUPPLIER_REVIEW',
          notes: `SLA tier ${sla.tier} (${sla.timeoutMinutes}m).`,
        })

        await tx.insert(notificationsOutbox).values({
          bookingId: booking.id,
          recipientUserId: actor.userId,
          channel: 'email',
          templateCode: 'BOOKING_REQUEST_SUBMITTED',
          payloadJson: { bookingCode: booking.bookingCode, slaTier: sla.tier },
        })

        await enqueueJobInTx(
          tx,
          'booking.review-timeout',
          { bookingId: booking.id },
          {
            singletonKey: `review-timeout:${booking.id}`,
            startAfter: new Date(Date.now() + sla.timeoutMinutes * 60 * 1000),
          },
        )

        return { bookingId: booking.id, bookingCode: booking.bookingCode, sla }
      },
    )
  })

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
