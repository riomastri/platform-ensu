import {
  bookingStatusAuditLogs,
  bookings,
  disputes,
  payments,
  withTenantContext,
  type DbClient,
} from '@encounter/db'
import { releaseDokuHoldOrSettlement } from '@encounter/integrations/doku'
import { and, eq, inArray } from 'drizzle-orm'

export interface ComplaintWindowElapsedPayload {
  bookingId: string
}

export async function handleComplaintWindowElapsedJob(
  db: DbClient,
  payload: ComplaintWindowElapsedPayload,
): Promise<void> {
  const releaseTarget = await withTenantContext(
    db,
    { actorRole: 'worker' },
    async (tx) => {
      const [booking] = await tx
        .select()
        .from(bookings)
        .where(eq(bookings.id, payload.bookingId))
        .for('update')
        .limit(1)

      if (
        !booking ||
        booking.bookingStatus !== 'EXPERIENCE_COMPLETED' ||
        booking.settlementStatus !== 'HELD'
      ) {
        return null
      }

      if (
        booking.complaintWindowEndsAt &&
        booking.complaintWindowEndsAt.getTime() > Date.now()
      ) {
        return null
      }

      const [openDispute] = await tx
        .select({ id: disputes.id })
        .from(disputes)
        .where(
          and(
            eq(disputes.bookingId, booking.id),
            inArray(disputes.status, ['OPEN', 'INVESTIGATING']),
          ),
        )
        .limit(1)

      if (openDispute) {
        await tx
          .update(bookings)
          .set({ settlementStatus: 'DISPUTE_HOLD' })
          .where(eq(bookings.id, booking.id))
        return null
      }

      const [payment] = await tx
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.bookingId, booking.id),
            eq(payments.paymentReconciliationStatus, 'MATCHED'),
          ),
        )
        .limit(1)

      return { booking, payment: payment ?? null }
    },
  )

  if (!releaseTarget) return

  if (releaseTarget.payment?.provider === 'doku' && releaseTarget.payment.gatewayReference) {
    await releaseDokuHoldOrSettlement({
      gatewayReference: releaseTarget.payment.gatewayReference,
      orderId: releaseTarget.booking.id,
      amountIdr: BigInt(releaseTarget.booking.supplierNetIdr),
      idempotencyKey: `release:${releaseTarget.booking.id}`,
    })
  }

  await withTenantContext(db, { actorRole: 'worker' }, async (tx) => {
    await tx
      .update(bookings)
      .set({
        settlementStatus: 'SETTLEMENT_RELEASED',
        bookingStatus: 'CLOSED',
      })
      .where(eq(bookings.id, releaseTarget.booking.id))

    await tx.insert(bookingStatusAuditLogs).values({
      bookingId: releaseTarget.booking.id,
      actorUserId: null,
      actorRole: 'worker',
      fromState: 'EXPERIENCE_COMPLETED',
      toState: 'CLOSED',
      notes: '24-hour complaint window elapsed cleanly; settlement released.',
    })
  })
}
