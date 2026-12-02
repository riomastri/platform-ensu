import {
  bookingStatusAuditLogs,
  bookings,
  notificationsOutbox,
  payments,
  withTenantContext,
} from '@encounter/db'
import { releaseHoldTx } from '@encounter/domain/inventory'
import { releaseItineraryCreditTx } from '@encounter/domain/itineraries'
import { and, asc, eq } from 'drizzle-orm'
import type { DbClient } from '@encounter/db'

export interface PaymentTimeoutPayload {
  bookingId: string
}

export async function handlePaymentTimeoutJob(
  db: DbClient,
  payload: PaymentTimeoutPayload,
): Promise<void> {
  await withTenantContext(db, { actorRole: 'worker' }, async (tx) => {
    // Lock existing payment rows FIRST in deterministic order to match
    // finalizeBookingPaymentTx and checkout lock ordering:
    // payments -> bookings -> inventory_holds -> availability_schedules -> itinerary_orders.
    await tx
      .select()
      .from(payments)
      .where(eq(payments.bookingId, payload.bookingId))
      .orderBy(asc(payments.id))
      .for('update')

    const bookingRows = await tx
      .select()
      .from(bookings)
      .where(eq(bookings.id, payload.bookingId))
      .for('update')
      .limit(1)
    const booking = bookingRows.at(0)

    if (!booking || booking.bookingStatus !== 'AWAITING_PAYMENT') {
      return
    }

    // Non-locking recheck after acquiring booking FOR UPDATE sees any payment
    // committed concurrently while waiting on the booking lock without
    // introducing an inverse bookings -> payments lock dependency.
    const currentPayments = await tx
      .select()
      .from(payments)
      .where(eq(payments.bookingId, booking.id))

    const hasMatchedPayment = currentPayments.some(
      (p) => p.paymentReconciliationStatus === 'MATCHED',
    )
    if (hasMatchedPayment) {
      return
    }

    const hasManualReviewPayment = currentPayments.some(
      (p) => p.paymentReconciliationStatus === 'MANUAL_REVIEW',
    )

    // Timer 6 jam ketat: melepas inventory_holds secara atomik;
    // kredit PDF hanya dilepas bila tidak ada pembayaran MATCHED / MANUAL_REVIEW.
    await releaseHoldTx(tx, booking.id)
    if (!hasManualReviewPayment) {
      await releaseItineraryCreditTx(tx, booking.id)
    }

    await tx
      .update(bookings)
      .set({ bookingStatus: 'EXPIRED' })
      .where(
        and(
          eq(bookings.id, booking.id),
          eq(bookings.bookingStatus, 'AWAITING_PAYMENT'),
        ),
      )

    await tx.insert(bookingStatusAuditLogs).values({
      bookingId: booking.id,
      actorUserId: null,
      actorRole: 'worker',
      fromState: 'AWAITING_PAYMENT',
      toState: 'EXPIRED',
      notes: hasManualReviewPayment
        ? '6-hour AWAITING_PAYMENT window elapsed; hold released, PDF credit retained for MANUAL_REVIEW payment.'
        : '6-hour AWAITING_PAYMENT window elapsed; hold and PDF credit released.',
    })

    await tx.insert(notificationsOutbox).values({
      bookingId: booking.id,
      recipientUserId: booking.userId,
      channel: 'email',
      templateCode: 'BOOKING_PAYMENT_EXPIRED',
      payloadJson: {
        bookingId: booking.id,
        bookingCode: booking.bookingCode,
      },
    })
  })
}
