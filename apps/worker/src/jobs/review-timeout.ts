import {
  bookingStatusAuditLogs,
  bookings,
  notificationsOutbox,
  withTenantContext,
} from '@encounter/db'
import { and, eq } from 'drizzle-orm'
import type { DbClient } from '@encounter/db'

export interface ReviewTimeoutPayload {
  bookingId: string
}

export async function handleReviewTimeoutJob(
  db: DbClient,
  payload: ReviewTimeoutPayload,
): Promise<void> {
  await withTenantContext(db, { actorRole: 'worker' }, async (tx) => {
    const bookingRows = await tx
      .select()
      .from(bookings)
      .where(eq(bookings.id, payload.bookingId))
      .for('update')
      .limit(1)
    const booking = bookingRows.at(0)

    if (!booking || booking.bookingStatus !== 'SUPPLIER_REVIEW') {
      return
    }

    await tx
      .update(bookings)
      .set({ bookingStatus: 'EXPIRED' })
      .where(
        and(
          eq(bookings.id, booking.id),
          eq(bookings.bookingStatus, 'SUPPLIER_REVIEW'),
        ),
      )

    await tx.insert(bookingStatusAuditLogs).values({
      bookingId: booking.id,
      actorUserId: null,
      actorRole: 'worker',
      fromState: 'SUPPLIER_REVIEW',
      toState: 'EXPIRED',
      notes:
        'SUPPLIER_REVIEW SLA timeout elapsed without supplier confirmation.',
    })

    await tx.insert(notificationsOutbox).values({
      bookingId: booking.id,
      recipientUserId: booking.userId,
      channel: 'email',
      templateCode: 'BOOKING_REVIEW_EXPIRED',
      payloadJson: {
        bookingId: booking.id,
        bookingCode: booking.bookingCode,
      },
    })
  })
}
