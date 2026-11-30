import { randomUUID } from 'node:crypto'

import {
  aiDailyUsage,
  aiEscalations,
  bookingStatusAuditLogs,
  bookings,
  db,
  disputes,
  ledgerEntries,
  payments,
  refunds,
  withTenantContext,
} from '@encounter/db'
import {
  build3pBookingLedgerPostings,
  postDoubleEntryJournalTx,
} from '@encounter/domain/finance'
import { dokuPaymentGateway } from '@encounter/integrations/doku'
import { evaluateWiseMatch } from '@encounter/integrations/wise'
import { createServerFn } from '@tanstack/react-start'
import { desc, eq } from 'drizzle-orm'
import { z } from 'zod'

import { enqueueJobInTx } from '#/lib/boss.server'
import { requireStaffRole } from './session.server'

export const getAdminOperationsFn = createServerFn({ method: 'GET' }).handler(
  async () => {
    const actor = await requireStaffRole(['admin', 'cs', 'travel_ops'])

    return withTenantContext(
      db,
      { actorRole: actor.role, userId: actor.userId },
      async (tx) => {
        const [
          recentBookings,
          manualReviewPayments,
          splitFallbackPayments,
          openDisputes,
          pendingRefunds,
          openEscalations,
          aiUsage,
          recentLedger,
        ] = await Promise.all([
          tx
            .select()
            .from(bookings)
            .orderBy(desc(bookings.createdAt))
            .limit(40),
          tx
            .select()
            .from(payments)
            .where(eq(payments.paymentReconciliationStatus, 'MANUAL_REVIEW'))
            .limit(30),
          tx
            .select()
            .from(payments)
            .where(
              eq(payments.splitSettlementStatus, 'FALLBACK_DEFAULT_ACCOUNT'),
            )
            .limit(30),
          tx
            .select()
            .from(disputes)
            .orderBy(desc(disputes.createdAt))
            .limit(30),
          tx.select().from(refunds).orderBy(desc(refunds.createdAt)).limit(30),
          tx
            .select()
            .from(aiEscalations)
            .orderBy(desc(aiEscalations.createdAt))
            .limit(30),
          tx
            .select()
            .from(aiDailyUsage)
            .orderBy(desc(aiDailyUsage.usageDate))
            .limit(7),
          tx
            .select()
            .from(ledgerEntries)
            .orderBy(desc(ledgerEntries.createdAt))
            .limit(40),
        ])

        return {
          actorRole: actor.role,
          recentBookings,
          manualReviewPayments,
          splitFallbackPayments,
          openDisputes,
          pendingRefunds,
          openEscalations,
          aiUsage,
          recentLedger,
        }
      },
    )
  },
)

export const reconcileWiseManualFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      paymentId: z.string().uuid(),
      receivedRefCode: z.string().min(4),
      actualReceivedIdr: z.number().int().positive(),
    }),
  )
  .handler(async ({ data }) => {
    const actor = await requireStaffRole(['admin'])

    return withTenantContext(
      db,
      { actorRole: 'admin', userId: actor.userId },
      async (tx) => {
        const paymentRows = await tx
          .select()
          .from(payments)
          .where(eq(payments.id, data.paymentId))
          .for('update')
          .limit(1)
        const payment = paymentRows.at(0)

        if (!payment || !payment.wiseRefCode) {
          throw new Error('Wise payment record not found.')
        }

        const evaluation = evaluateWiseMatch({
          expectedRefCode: payment.wiseRefCode,
          receivedRefCode: data.receivedRefCode,
          expectedIdr: payment.expectedIdr,
          actualReceivedIdr: data.actualReceivedIdr,
        })

        if (evaluation === 'MANUAL_REVIEW') {
          await tx
            .update(payments)
            .set({
              paymentReconciliationStatus: 'MANUAL_REVIEW',
              actualReceivedIdr: data.actualReceivedIdr,
            })
            .where(eq(payments.id, payment.id))
          return { status: 'MANUAL_REVIEW' }
        }

        if (payment.bookingId) {
          const bookingRows = await tx
            .select()
            .from(bookings)
            .where(eq(bookings.id, payment.bookingId))
            .for('update')
            .limit(1)
          const booking = bookingRows.at(0)

          if (booking && booking.bookingStatus === 'EXPIRED') {
            await tx
              .update(payments)
              .set({
                paymentReconciliationStatus: 'MANUAL_REVIEW',
                actualReceivedIdr: data.actualReceivedIdr,
                paymentStatus: 'LATE_TRANSFER_POST_EXPIRED',
              })
              .where(eq(payments.id, payment.id))
            throw new Error(
              'Booking is EXPIRED. Auto-reactivation is prohibited; use manual supplier reconfirmation.',
            )
          }

          if (booking) {
            await tx
              .update(bookings)
              .set({
                bookingStatus: 'BOOKING_CONFIRMED',
                settlementStatus: 'HELD',
              })
              .where(eq(bookings.id, booking.id))
          }
        }

        await tx
          .update(payments)
          .set({
            paymentReconciliationStatus: 'MATCHED',
            actualReceivedIdr: data.actualReceivedIdr,
            paymentStatus: 'PAID',
            paidAt: new Date(),
          })
          .where(eq(payments.id, payment.id))

        return { status: 'MATCHED' }
      },
    )
  })

export const executeLateCancelT4SettlementFn = createServerFn({
  method: 'POST',
})
  .validator(z.object({ bookingId: z.string().uuid() }))
  .handler(async ({ data }) => {
    const actor = await requireStaffRole(['admin'])

    return withTenantContext(
      db,
      { actorRole: 'admin', userId: actor.userId },
      async (tx) => {
        const bookingRows = await tx
          .select()
          .from(bookings)
          .where(eq(bookings.id, data.bookingId))
          .for('update')
          .limit(1)
        const booking = bookingRows.at(0)

        if (!booking) throw new Error('Booking not found.')
        if (booking.settlementStatus !== 'HELD') {
          throw new Error(
            'T4 settlement blocked: settlement_status must be HELD (not DISPUTE_HOLD).',
          )
        }

        await postDoubleEntryJournalTx(
          tx,
          randomUUID(),
          build3pBookingLedgerPostings({
            bookingId: booking.id,
            supplierId: booking.supplierId,
            netPayableIdr: booking.netPayableIdr,
            pdfCreditAppliedIdr: booking.pdfCreditAppliedIdr,
            supplierNetIdr: booking.supplierNetIdr,
            platformCommissionIdr: booking.platformCommissionIdr,
            idempotencyPrefix: `t4-settle:${booking.id}`,
          }),
        )

        await tx
          .update(bookings)
          .set({
            settlementStatus: 'SETTLEMENT_RELEASED',
            bookingStatus: 'CLOSED',
          })
          .where(eq(bookings.id, booking.id))

        await tx.insert(bookingStatusAuditLogs).values({
          bookingId: booking.id,
          actorUserId: actor.userId,
          actorRole: 'admin',
          fromState: booking.bookingStatus,
          toState: 'CLOSED',
          notes: 'T4 late-cancellation 0% refund settlement executed.',
        })

        return {
          settlementStatus: 'SETTLEMENT_RELEASED',
          bookingStatus: 'CLOSED',
        }
      },
    )
  })

export const earlyEmergencyOverrideCompleteFn = createServerFn({
  method: 'POST',
})
  .validator(
    z.object({
      bookingId: z.string().uuid(),
      evidenceReference: z.string().min(5),
      notes: z.string().min(5),
    }),
  )
  .handler(async ({ data }) => {
    const actor = await requireStaffRole(['admin', 'cs'])

    return withTenantContext(
      db,
      { actorRole: actor.role, userId: actor.userId },
      async (tx) => {
        const bookingRows = await tx
          .select()
          .from(bookings)
          .where(eq(bookings.id, data.bookingId))
          .for('update')
          .limit(1)
        const booking = bookingRows.at(0)

        if (!booking || booking.bookingStatus !== 'BOOKING_CONFIRMED') {
          throw new Error('Booking must be BOOKING_CONFIRMED.')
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
          actorRole: actor.role,
          fromState: 'BOOKING_CONFIRMED',
          toState: 'EXPERIENCE_COMPLETED',
          completionSource: 'admin_cs_fallback',
          verificationMethod: 'admin_evidence',
          evidenceReference: data.evidenceReference,
          notes: `Early emergency override: ${data.notes}`,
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

        return { bookingStatus: 'EXPERIENCE_COMPLETED' }
      },
    )
  })

export const approveAndExecuteRefundFn = createServerFn({ method: 'POST' })
  .validator(z.object({ refundId: z.string().uuid() }))
  .handler(async ({ data }) => {
    const actor = await requireStaffRole(['admin'])

    const refundRow = await withTenantContext(
      db,
      { actorRole: 'admin', userId: actor.userId },
      async (tx) => {
        const refRows = await tx
          .select()
          .from(refunds)
          .where(eq(refunds.id, data.refundId))
          .for('update')
          .limit(1)
        const ref = refRows.at(0)
        if (!ref) throw new Error('Refund not found.')

        const payRows = await tx
          .select()
          .from(payments)
          .where(eq(payments.id, ref.paymentId))
          .limit(1)
        const pay = payRows.at(0)

        return { refund: ref, payment: pay ?? null }
      },
    )

    if (
      refundRow.payment?.provider === 'doku' &&
      refundRow.payment.gatewayReference
    ) {
      await dokuPaymentGateway.executeRefund({
        gatewayReference: refundRow.payment.gatewayReference,
        orderId: refundRow.refund.bookingId ?? refundRow.refund.id,
        refundAmountIdr: BigInt(refundRow.refund.refundAmountIdr),
        reason: refundRow.refund.reasonType,
        idempotencyKey: `refund-exec:${refundRow.refund.id}`,
      })
    }

    await withTenantContext(
      db,
      { actorRole: 'admin', userId: actor.userId },
      async (tx) => {
        await tx
          .update(refunds)
          .set({
            status: 'EXECUTED',
            approvedByAdminId: actor.userId,
            executedAt: new Date(),
          })
          .where(eq(refunds.id, refundRow.refund.id))
      },
    )

    return { executed: true }
  })
