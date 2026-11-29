import {
  
  bookings,
  payments,
  withTenantContext
} from '@encounter/db'
import { evaluateWiseMatch, wiseAnchorIngestor } from '@encounter/integrations/wise'
import { and, eq } from 'drizzle-orm'
import type {DbClient} from '@encounter/db';

export async function handleWisePollMutationsJob(db: DbClient): Promise<void> {
  // No-op aman bila feed VQ-01b (API/webhook mutasi bank IDR) belum diaktifkan.
  const since = new Date(Date.now() - 15 * 60 * 1000)
  const mutations = await wiseAnchorIngestor.pollIncomingIdrMutations(since)
  if (mutations.length === 0) {
    return
  }

  await withTenantContext(db, { actorRole: 'worker' }, async (tx) => {
    const pendingWisePayments = await tx
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.provider, 'wise'),
          eq(payments.paymentReconciliationStatus, 'PENDING'),
        ),
      )
      .limit(50)

    for (const payment of pendingWisePayments) {
      if (!payment.wiseRefCode || !payment.bookingId) continue
      const matchedMutation = mutations.find(
        (m) =>
          m.referenceCode.trim().toUpperCase() ===
          payment.wiseRefCode?.trim().toUpperCase(),
      )
      if (!matchedMutation) continue

      const bookingRows = await tx
        .select()
        .from(bookings)
        .where(eq(bookings.id, payment.bookingId))
        .for('update')
        .limit(1)
      const booking = bookingRows.at(0)

      if (!booking) continue

      // Dilarang auto-reactivate jika booking sudah EXPIRED -> pindahkan ke MANUAL_REVIEW.
      if (booking.bookingStatus === 'EXPIRED') {
        await tx
          .update(payments)
          .set({
            paymentReconciliationStatus: 'MANUAL_REVIEW',
            actualReceivedIdr: matchedMutation.amountIdr,
            paymentStatus: 'LATE_TRANSFER_POST_EXPIRED',
          })
          .where(eq(payments.id, payment.id))
        continue
      }

      const evaluation = evaluateWiseMatch({
        expectedRefCode: payment.wiseRefCode,
        receivedRefCode: matchedMutation.referenceCode,
        expectedIdr: payment.expectedIdr,
        actualReceivedIdr: matchedMutation.amountIdr,
      })

      if (evaluation === 'MATCHED') {
        await tx
          .update(payments)
          .set({
            paymentReconciliationStatus: 'MATCHED',
            actualReceivedIdr: matchedMutation.amountIdr,
            paymentStatus: 'PAID',
            paidAt: matchedMutation.receivedAt,
          })
          .where(eq(payments.id, payment.id))
      } else {
        // Selisih nominal atau ref tidak persis -> MANUAL_REVIEW, booking_status tetap AWAITING_PAYMENT.
        await tx
          .update(payments)
          .set({
            paymentReconciliationStatus: 'MANUAL_REVIEW',
            actualReceivedIdr: matchedMutation.amountIdr,
            paymentStatus: 'AMOUNT_MISMATCH',
          })
          .where(eq(payments.id, payment.id))
      }
    }
  })
}
