import { randomUUID } from 'node:crypto'

import {
  bookingStatusAuditLogs,
  bookings,
  notificationsOutbox,
  payments,
  type DbClient,
} from '@encounter/db'
import { eq } from 'drizzle-orm'

import { generateOpaqueVoucherToken } from '../booking/index'
import {
  build1pBookingLedgerPostings,
  build3pBookingLedgerPostings,
  postDoubleEntryJournalTx,
} from '../finance/index'
import { commitHoldTx } from '../inventory/index'
import { redeemItineraryCreditTx } from '../itineraries/index'

export type DrizzleTx = Parameters<Parameters<DbClient['transaction']>[0]>[0]

export type BookingPaymentProvider = 'doku' | 'wise'

export type EnqueueJobInTxFn = (
  tx: unknown,
  queueName: string,
  data: object,
  options?: {
    singletonKey?: string
    startAfter?: Date | number | string
    retryLimit?: number
    retryBackoff?: boolean
  },
) => Promise<string | null>

export interface FinalizeBookingPaymentInput {
  paymentId: string
  expectedBookingId?: string
  expectedProvider: BookingPaymentProvider
  verifiedAmountIdr: number
  currency: 'IDR'
  providerReference: string
  actorUserId: string | null
  actorRole: 'worker' | 'admin'
  dokuRequestId?: string
  paymentChannel?: string
  splitSettlementStatus?: typeof payments.$inferSelect.splitSettlementStatus
  paidAt?: Date
  now?: Date
  auditNote?: string
}

export interface FinalizeBookingPaymentDeps {
  enqueueJob: EnqueueJobInTxFn
}

export type FinalizeBookingPaymentResult =
  | {
      outcome: 'CONFIRMED'
      paymentId: string
      bookingId: string
      voucherCode: string
      voucherToken: string
      alreadyCommittedHold: boolean
    }
  | {
      outcome: 'ALREADY_FINALIZED'
      paymentId: string
      bookingId: string
      reconciliationStatus: 'MATCHED'
    }
  | {
      outcome: 'INCOMPATIBLE_PAYMENT_STATE'
      paymentId: string
      bookingId: string | null
      reconciliationStatus: 'MANUAL_REVIEW' | 'REJECTED'
    }
  | {
      outcome: 'MANUAL_REVIEW'
      paymentId: string
      bookingId: string
      reason:
        | 'BOOKING_EXPIRED'
        | 'BOOKING_NOT_AWAITING_PAYMENT'
        | 'HOLD_NOT_FOUND'
        | 'HOLD_NOT_ACTIVE'
        | 'HOLD_SCHEDULES_MISSING'
        | 'SCHEDULE_NOT_FOUND'
        | 'HOLD_EXPIRED'
      bookingStatus: string
    }
  | {
      outcome: 'NOT_FOUND'
      reason: 'PAYMENT_NOT_FOUND' | 'BOOKING_NOT_FOUND'
      paymentId: string
      bookingId: string | null
    }
  | {
      outcome: 'REJECTED'
      reason:
        | 'PAYMENT_NOT_FOR_BOOKING'
        | 'BOOKING_ASSOCIATION_MISMATCH'
        | 'PROVIDER_MISMATCH'
        | 'AMOUNT_OR_CURRENCY_MISMATCH'
        | 'PROVIDER_REFERENCE_MISMATCH'
      paymentId: string
      bookingId: string | null
    }

/**
 * Canonical, transaction-safe booking payment finalizer shared by DOKU webhook,
 * Wise manual reconciliation, and background reconciliation workers.
 *
 * Lock order: payments (FOR UPDATE) -> bookings (FOR UPDATE) ->
 * inventory_holds -> availability_schedules -> itinerary_orders.
 */
export async function finalizeBookingPaymentTx(
  tx: DrizzleTx,
  input: FinalizeBookingPaymentInput,
  deps: FinalizeBookingPaymentDeps,
): Promise<FinalizeBookingPaymentResult> {
  const { enqueueJob } = deps

  const paymentRows = await tx
    .select()
    .from(payments)
    .where(eq(payments.id, input.paymentId))
    .for('update')
    .limit(1)
  const payment = paymentRows.at(0)

  if (!payment) {
    return {
      outcome: 'NOT_FOUND',
      reason: 'PAYMENT_NOT_FOUND',
      paymentId: input.paymentId,
      bookingId: null,
    }
  }

  if (!payment.bookingId) {
    return {
      outcome: 'REJECTED',
      reason: 'PAYMENT_NOT_FOR_BOOKING',
      paymentId: payment.id,
      bookingId: null,
    }
  }

  if (
    input.expectedBookingId &&
    payment.bookingId !== input.expectedBookingId
  ) {
    return {
      outcome: 'REJECTED',
      reason: 'BOOKING_ASSOCIATION_MISMATCH',
      paymentId: payment.id,
      bookingId: payment.bookingId,
    }
  }

  if (payment.provider !== input.expectedProvider) {
    return {
      outcome: 'REJECTED',
      reason: 'PROVIDER_MISMATCH',
      paymentId: payment.id,
      bookingId: payment.bookingId,
    }
  }

  if (payment.paymentReconciliationStatus === 'MATCHED') {
    return {
      outcome: 'ALREADY_FINALIZED',
      paymentId: payment.id,
      bookingId: payment.bookingId,
      reconciliationStatus: 'MATCHED',
    }
  }

  if (
    payment.paymentReconciliationStatus === 'MANUAL_REVIEW' ||
    payment.paymentReconciliationStatus === 'REJECTED'
  ) {
    return {
      outcome: 'INCOMPATIBLE_PAYMENT_STATE',
      paymentId: payment.id,
      bookingId: payment.bookingId,
      reconciliationStatus: payment.paymentReconciliationStatus,
    }
  }

  if (
    input.currency !== 'IDR' ||
    !Number.isInteger(input.verifiedAmountIdr) ||
    input.verifiedAmountIdr <= 0 ||
    input.verifiedAmountIdr !== payment.expectedIdr
  ) {
    return {
      outcome: 'REJECTED',
      reason: 'AMOUNT_OR_CURRENCY_MISMATCH',
      paymentId: payment.id,
      bookingId: payment.bookingId,
    }
  }

  if (input.expectedProvider === 'doku') {
    if (
      !payment.gatewayReference ||
      payment.gatewayReference !== input.providerReference
    ) {
      return {
        outcome: 'REJECTED',
        reason: 'PROVIDER_REFERENCE_MISMATCH',
        paymentId: payment.id,
        bookingId: payment.bookingId,
      }
    }
  } else {
    if (
      !payment.wiseRefCode ||
      payment.wiseRefCode.trim().toUpperCase() !==
        input.providerReference.trim().toUpperCase()
    ) {
      return {
        outcome: 'REJECTED',
        reason: 'PROVIDER_REFERENCE_MISMATCH',
        paymentId: payment.id,
        bookingId: payment.bookingId,
      }
    }
  }

  const bookingRows = await tx
    .select()
    .from(bookings)
    .where(eq(bookings.id, payment.bookingId))
    .for('update')
    .limit(1)
  const booking = bookingRows.at(0)

  if (!booking) {
    return {
      outcome: 'NOT_FOUND',
      reason: 'BOOKING_NOT_FOUND',
      paymentId: payment.id,
      bookingId: payment.bookingId,
    }
  }

  const verifiedAt = input.paidAt ?? payment.paidAt ?? input.now ?? new Date()

  const buildManualReviewPaymentPatch = (paymentStatus: string) => ({
    paymentReconciliationStatus: 'MANUAL_REVIEW' as const,
    actualReceivedIdr: input.verifiedAmountIdr,
    paymentStatus,
    paidAt: verifiedAt,
    ...(input.dokuRequestId !== undefined
      ? { dokuRequestId: input.dokuRequestId }
      : {}),
    paymentChannel: input.paymentChannel ?? payment.paymentChannel,
    splitSettlementStatus:
      input.splitSettlementStatus ?? payment.splitSettlementStatus,
  })

  if (booking.bookingStatus !== 'AWAITING_PAYMENT') {
    const isExpired = booking.bookingStatus === 'EXPIRED'
    const lateStatus =
      input.expectedProvider === 'doku'
        ? 'LATE_WEBHOOK_POST_EXPIRED'
        : 'LATE_TRANSFER_POST_EXPIRED'

    await tx
      .update(payments)
      .set(
        buildManualReviewPaymentPatch(
          isExpired
            ? lateStatus
            : `MANUAL_REVIEW_BOOKING_${booking.bookingStatus}`,
        ),
      )
      .where(eq(payments.id, payment.id))

    return {
      outcome: 'MANUAL_REVIEW',
      paymentId: payment.id,
      bookingId: booking.id,
      reason: isExpired ? 'BOOKING_EXPIRED' : 'BOOKING_NOT_AWAITING_PAYMENT',
      bookingStatus: booking.bookingStatus,
    }
  }

  const commitResult = await commitHoldTx(
    tx,
    booking.id,
    input.now ? { now: input.now } : undefined,
  )

  if (!commitResult.committed) {
    await tx
      .update(payments)
      .set(buildManualReviewPaymentPatch(`MANUAL_REVIEW_${commitResult.reason}`))
      .where(eq(payments.id, payment.id))

    return {
      outcome: 'MANUAL_REVIEW',
      paymentId: payment.id,
      bookingId: booking.id,
      reason: commitResult.reason,
      bookingStatus: booking.bookingStatus,
    }
  }

  await redeemItineraryCreditTx(tx, booking.id)

  const voucherCode =
    booking.webVoucherCode ??
    `ES-VCH-${booking.bookingCode.replace(/^ES-/, '')}`
  const voucherToken = booking.webVoucherToken ?? generateOpaqueVoucherToken()

  await tx
    .update(payments)
    .set({
      paymentReconciliationStatus: 'MATCHED',
      paymentStatus: input.expectedProvider === 'doku' ? 'SUCCESS' : 'PAID',
      actualReceivedIdr: input.verifiedAmountIdr,
      paidAt: verifiedAt,
      ...(input.dokuRequestId !== undefined
        ? { dokuRequestId: input.dokuRequestId }
        : {}),
      paymentChannel: input.paymentChannel ?? payment.paymentChannel,
      splitSettlementStatus:
        input.splitSettlementStatus ?? payment.splitSettlementStatus,
    })
    .where(eq(payments.id, payment.id))

  await tx
    .update(bookings)
    .set({
      bookingStatus: 'BOOKING_CONFIRMED',
      settlementStatus: 'HELD',
      webVoucherCode: voucherCode,
      webVoucherToken: voucherToken,
    })
    .where(eq(bookings.id, booking.id))

  const auditNote =
    input.auditNote ??
    (input.expectedProvider === 'doku'
      ? `DOKU webhook confirmed (${input.dokuRequestId ?? input.providerReference}).`
      : `Wise manual reconciliation confirmed (${input.providerReference}).`)

  await tx.insert(bookingStatusAuditLogs).values({
    bookingId: booking.id,
    actorUserId: input.actorUserId,
    actorRole: input.actorRole,
    fromState: booking.bookingStatus,
    toState: 'BOOKING_CONFIRMED',
    notes: auditNote,
  })

  const cashAccount =
    input.expectedProvider === 'doku' ? 'CASH_DOKU_CLEARING' : 'CASH_WISE_BANK'

  const postings =
    booking.operatorTier === '1P'
      ? build1pBookingLedgerPostings({
          bookingId: booking.id,
          supplierId: booking.supplierId,
          cashAccount,
          netPayableIdr: booking.netPayableIdr,
          pdfCreditAppliedIdr: booking.pdfCreditAppliedIdr,
          grossTotalIdr: booking.grossTotalIdr,
          communityShareIdr: booking.communityShareIdr,
        })
      : build3pBookingLedgerPostings({
          bookingId: booking.id,
          supplierId: booking.supplierId,
          cashAccount,
          netPayableIdr: booking.netPayableIdr,
          pdfCreditAppliedIdr: booking.pdfCreditAppliedIdr,
          supplierNetIdr: booking.supplierNetIdr,
          platformCommissionIdr: booking.platformCommissionIdr,
        })

  await postDoubleEntryJournalTx(tx, randomUUID(), postings)

  const outboxRows = await tx
    .insert(notificationsOutbox)
    .values({
      bookingId: booking.id,
      recipientUserId: booking.userId,
      channel: 'email',
      templateCode: 'BOOKING_CONFIRMED',
      payloadJson: {
        bookingId: booking.id,
        bookingCode: booking.bookingCode,
        voucherCode,
      },
    })
    .returning({ id: notificationsOutbox.id })
  const outbox = outboxRows.at(0)

  await enqueueJob(
    tx,
    'voucher.generate-pdf',
    { bookingId: booking.id },
    {
      singletonKey: `voucher-pdf:${booking.id}`,
      retryLimit: 5,
      retryBackoff: true,
    },
  )

  if (outbox) {
    await enqueueJob(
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

  return {
    outcome: 'CONFIRMED',
    paymentId: payment.id,
    bookingId: booking.id,
    voucherCode,
    voucherToken,
    alreadyCommittedHold: commitResult.alreadyCommitted,
  }
}
