import { payments, withTenantContext } from '@encounter/db'
import type { DbClient } from '@encounter/db'
import {
  finalizeBookingPaymentTx,
  finalizeItineraryOrderPaymentTx,
  type EnqueueJobInTxFn,
} from '@encounter/domain/payments'
import { queryDokuTransactionStatus } from '@encounter/integrations/doku'
import type { TransactionStatusResult } from '@encounter/integrations/doku'
import { and, eq } from 'drizzle-orm'

import { enqueueJobInTx } from '../boss'

export const DOKU_CREATING_SESSION_GRACE_MS = 2 * 60 * 1000

type PaymentAssociation =
  | { kind: 'booking'; bookingId: string }
  | { kind: 'itinerary_order'; itineraryOrderId: string }
  | { kind: 'unsupported' }
  | { kind: 'invalid_both' }

function classifyPaymentAssociation(payment: {
  bookingId: string | null
  itineraryOrderId: string | null
}): PaymentAssociation {
  const hasBooking = payment.bookingId !== null
  const hasItinerary = payment.itineraryOrderId !== null

  if (hasBooking && hasItinerary) {
    return { kind: 'invalid_both' }
  }
  if (hasBooking && payment.bookingId !== null) {
    return { kind: 'booking', bookingId: payment.bookingId }
  }
  if (hasItinerary && payment.itineraryOrderId !== null) {
    return {
      kind: 'itinerary_order',
      itineraryOrderId: payment.itineraryOrderId,
    }
  }
  return { kind: 'unsupported' }
}

export interface DokuReconcileDeps {
  queryTransactionStatus?: (
    gatewayReference: string,
  ) => Promise<TransactionStatusResult>
  enqueueJob?: EnqueueJobInTxFn
  now?: Date
}

export async function handleDokuReconcileJob(
  db: DbClient,
  deps?: DokuReconcileDeps,
): Promise<void> {
  const queryStatus =
    deps?.queryTransactionStatus ?? queryDokuTransactionStatus
  const enqueueJob = deps?.enqueueJob ?? enqueueJobInTx

  const pendingDokuPayments = await withTenantContext(
    db,
    { actorRole: 'worker' },
    async (tx) => {
      return tx
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.provider, 'doku'),
            eq(payments.paymentReconciliationStatus, 'PENDING'),
          ),
        )
        .limit(50)
    },
  )

  const now = deps?.now ?? new Date()

  for (const payment of pendingDokuPayments) {
    if (!payment.gatewayReference) continue

    const association = classifyPaymentAssociation(payment)
    if (association.kind === 'unsupported') continue
    if (association.kind === 'invalid_both') {
      console.warn(
        `[worker/doku-reconcile] Skipping payment ${payment.id} with invalid dual association (bookingId and itineraryOrderId both populated).`,
      )
      continue
    }

    // Grace period for in-flight CREATING_SESSION rows so checkout HTTP calls
    // are not prematurely polled before DOKU receives/creates the session.
    if (
      payment.paymentStatus === 'CREATING_SESSION' &&
      payment.createdAt instanceof Date &&
      now.getTime() - payment.createdAt.getTime() <
        DOKU_CREATING_SESSION_GRACE_MS
    ) {
      continue
    }

    let statusResult: TransactionStatusResult
    try {
      statusResult = await queryStatus(payment.gatewayReference)
    } catch (error) {
      console.warn(
        `[worker/doku-reconcile] Status query failed for payment ${payment.id} (${payment.gatewayReference}); will retry:`,
        error,
      )
      continue
    }

    if (statusResult.paymentStatus === 'PENDING') continue

    await withTenantContext(db, { actorRole: 'worker' }, async (tx) => {
      const lockedRows = await tx
        .select()
        .from(payments)
        .where(eq(payments.id, payment.id))
        .for('update')
        .limit(1)
      const lockedPayment = lockedRows.at(0)

      if (
        !lockedPayment ||
        lockedPayment.paymentReconciliationStatus !== 'PENDING'
      ) {
        return
      }

      if (
        lockedPayment.provider !== 'doku' ||
        !lockedPayment.gatewayReference ||
        lockedPayment.gatewayReference !== payment.gatewayReference ||
        statusResult.gatewayReference !== lockedPayment.gatewayReference
      ) {
        return
      }

      const lockedAssociation = classifyPaymentAssociation(lockedPayment)
      if (
        lockedAssociation.kind === 'unsupported' ||
        lockedAssociation.kind === 'invalid_both' ||
        lockedAssociation.kind !== association.kind
      ) {
        return
      }

      if (
        lockedAssociation.kind === 'booking' &&
        association.kind === 'booking' &&
        lockedAssociation.bookingId !== association.bookingId
      ) {
        return
      }

      if (
        lockedAssociation.kind === 'itinerary_order' &&
        association.kind === 'itinerary_order' &&
        lockedAssociation.itineraryOrderId !== association.itineraryOrderId
      ) {
        return
      }

      const nextSplitStatus =
        statusResult.splitSettlementStatus ?? lockedPayment.splitSettlementStatus

      if (
        statusResult.paymentStatus === 'FAILED' ||
        statusResult.paymentStatus === 'EXPIRED'
      ) {
        await tx
          .update(payments)
          .set({
            paymentReconciliationStatus: 'REJECTED',
            paymentStatus: statusResult.paymentStatus,
            splitSettlementStatus: nextSplitStatus,
          })
          .where(eq(payments.id, lockedPayment.id))
        return
      }

      if (statusResult.paymentStatus !== 'SUCCESS') {
        return
      }

      // Outcome B: DOKU /orders/v1/status does not contractually guarantee IDR when
      // order.currency is omitted. Leave the payment PENDING for retry instead of
      // fabricating verified IDR or classifying an incomplete response as a failure.
      const normalizedCurrency =
        typeof statusResult.currency === 'string' && statusResult.currency.trim()
          ? statusResult.currency.trim().toUpperCase()
          : undefined

      if (normalizedCurrency === undefined) {
        console.warn(
          `[worker/doku-reconcile] Status response for payment ${lockedPayment.id} (${lockedPayment.gatewayReference}) omitted currency; keeping PENDING for retry.`,
        )
        return
      }

      const hasValidAmount =
        typeof statusResult.amountIdr === 'bigint' &&
        statusResult.amountIdr > 0n &&
        statusResult.amountIdr <= BigInt(Number.MAX_SAFE_INTEGER)
      const isExactAmount =
        hasValidAmount &&
        statusResult.amountIdr === BigInt(lockedPayment.expectedIdr)

      if (normalizedCurrency !== 'IDR' || !isExactAmount) {
        const receivedIdr =
          normalizedCurrency === 'IDR' && hasValidAmount
            ? Number(statusResult.amountIdr)
            : null

        await tx
          .update(payments)
          .set({
            paymentReconciliationStatus: 'MANUAL_REVIEW',
            actualReceivedIdr: receivedIdr,
            paymentStatus:
              normalizedCurrency !== 'IDR'
                ? 'MANUAL_REVIEW_CURRENCY_MISMATCH'
                : !hasValidAmount
                  ? 'MANUAL_REVIEW_INVALID_AMOUNT'
                  : 'MANUAL_REVIEW_AMOUNT_MISMATCH',
            splitSettlementStatus: nextSplitStatus,
          })
          .where(eq(payments.id, lockedPayment.id))
        return
      }

      if (lockedAssociation.kind === 'booking') {
        await finalizeBookingPaymentTx(
          tx,
          {
            paymentId: lockedPayment.id,
            expectedBookingId: lockedAssociation.bookingId,
            expectedProvider: 'doku',
            verifiedAmountIdr: Number(statusResult.amountIdr),
            currency: 'IDR',
            providerReference: lockedPayment.gatewayReference,
            actorUserId: null,
            actorRole: 'worker',
            paymentChannel:
              statusResult.paymentChannel ?? lockedPayment.paymentChannel,
            splitSettlementStatus: nextSplitStatus,
            now: deps?.now,
            auditNote: `DOKU worker reconciliation confirmed (${lockedPayment.gatewayReference}).`,
          },
          { enqueueJob },
        )
        return
      }

      const finalization = await finalizeItineraryOrderPaymentTx(
        tx,
        {
          paymentId: lockedPayment.id,
          expectedItineraryOrderId: lockedAssociation.itineraryOrderId,
          expectedProvider: 'doku',
          verifiedAmountIdr: Number(statusResult.amountIdr),
          currency: 'IDR',
          providerReference: lockedPayment.gatewayReference,
          paymentChannel:
            statusResult.paymentChannel ?? lockedPayment.paymentChannel,
          splitSettlementStatus: nextSplitStatus,
          now: deps?.now,
        },
        { enqueueJob },
      )

      switch (finalization.outcome) {
        case 'PAID':
          return
        case 'MANUAL_REVIEW':
          console.warn(
            `[worker/doku-reconcile] Itinerary-order payment ${finalization.paymentId} routed to MANUAL_REVIEW (${finalization.reason}, orderStatus=${finalization.orderStatus}).`,
          )
          return
        case 'ALREADY_FINALIZED':
        case 'INCOMPATIBLE_PAYMENT_STATE':
          return
        case 'NOT_FOUND':
        case 'REJECTED':
          console.warn(
            `[worker/doku-reconcile] Itinerary-order payment ${finalization.paymentId} not settled (${finalization.outcome}: ${finalization.reason}).`,
          )
          return
        default: {
          const _exhaustive: never = finalization
          return _exhaustive
        }
      }
    })
  }
}
