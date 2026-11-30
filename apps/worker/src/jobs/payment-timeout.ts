import {
  bookingStatusAuditLogs,
  bookings,
  notificationsOutbox,
  withTenantContext,
} from '@encounter/db'
import { releaseHoldTx } from '@encounter/domain/inventory'
import { releaseItineraryCreditTx } from '@encounter/domain/itineraries'
import { and, eq } from 'drizzle-orm'
import type { DbClient } from '@encounter/db'

export interface PaymentTimeoutPayload {
  bookingId: string
}

export async function handlePaymentTimeoutJob(
  db: DbClient,
  payload: PaymentTimeoutPayload,
): Promise<void> {
  await withTenantContext(db, { actorRole: 'worker' }, async (tx) => {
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

    // Timer 6 jam ketat: melepas inventory_holds secara atomik dan mengembalikan kredit PDF RESERVED -> UNREDEEMED.
    await releaseHoldTx(tx, booking.id)
    await releaseItineraryCreditTx(tx, booking.id)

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
      notes:
        '6-hour AWAITING_PAYMENT window elapsed; hold and PDF credit released.',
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
