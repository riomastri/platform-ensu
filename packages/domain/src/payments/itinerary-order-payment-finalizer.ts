import { randomUUID } from 'node:crypto'

import { itineraryOrders, payments } from '@encounter/db'
import { eq } from 'drizzle-orm'

import {
  buildItineraryOrderLedgerPostings,
  postDoubleEntryJournalTx,
} from '../finance/index'
import type { DrizzleTx, EnqueueJobInTxFn } from './booking-payment-finalizer'

export type ItineraryOrderPaymentProvider = 'doku'

export interface FinalizeItineraryOrderPaymentInput {
  paymentId: string
  expectedItineraryOrderId?: string
  expectedProvider: ItineraryOrderPaymentProvider
  verifiedAmountIdr: number
  currency: 'IDR'
  providerReference: string
  dokuRequestId?: string
  paymentChannel?: string
  splitSettlementStatus?: typeof payments.$inferSelect.splitSettlementStatus
  paidAt?: Date
  now?: Date
}

export interface FinalizeItineraryOrderPaymentDeps {
  enqueueJob: EnqueueJobInTxFn
}

export type FinalizeItineraryOrderPaymentResult =
  | {
      outcome: 'PAID'
      paymentId: string
      itineraryOrderId: string
    }
  | {
      outcome: 'ALREADY_FINALIZED'
      paymentId: string
      itineraryOrderId: string
      reconciliationStatus: 'MATCHED'
    }
  | {
      outcome: 'INCOMPATIBLE_PAYMENT_STATE'
      paymentId: string
      itineraryOrderId: string | null
      reconciliationStatus: 'MANUAL_REVIEW' | 'REJECTED'
    }
  | {
      outcome: 'MANUAL_REVIEW'
      paymentId: string
      itineraryOrderId: string
      reason: `MANUAL_REVIEW_ITINERARY_${string}`
      orderStatus: string
    }
  | {
      outcome: 'NOT_FOUND'
      reason: 'PAYMENT_NOT_FOUND' | 'ITINERARY_ORDER_NOT_FOUND'
      paymentId: string
      itineraryOrderId: string | null
    }
  | {
      outcome: 'REJECTED'
      reason:
        | 'PAYMENT_NOT_FOR_ITINERARY_ORDER'
        | 'ITINERARY_ORDER_ASSOCIATION_MISMATCH'
        | 'PROVIDER_MISMATCH'
        | 'AMOUNT_OR_CURRENCY_MISMATCH'
        | 'PROVIDER_REFERENCE_MISMATCH'
      paymentId: string
      itineraryOrderId: string | null
    }

/**
 * Canonical, transaction-scoped itinerary-order payment finalizer shared by
 * the DOKU webhook and future background reconciliation workers.
 *
 * Lock order: payments (FOR UPDATE) -> itinerary_orders (FOR UPDATE).
 */
export async function finalizeItineraryOrderPaymentTx(
  tx: DrizzleTx,
  input: FinalizeItineraryOrderPaymentInput,
  deps: FinalizeItineraryOrderPaymentDeps,
): Promise<FinalizeItineraryOrderPaymentResult> {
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
      itineraryOrderId: null,
    }
  }

  if (!payment.itineraryOrderId || payment.bookingId !== null) {
    return {
      outcome: 'REJECTED',
      reason: 'PAYMENT_NOT_FOR_ITINERARY_ORDER',
      paymentId: payment.id,
      itineraryOrderId: null,
    }
  }

  if (
    input.expectedItineraryOrderId &&
    payment.itineraryOrderId !== input.expectedItineraryOrderId
  ) {
    return {
      outcome: 'REJECTED',
      reason: 'ITINERARY_ORDER_ASSOCIATION_MISMATCH',
      paymentId: payment.id,
      itineraryOrderId: payment.itineraryOrderId,
    }
  }

  if (payment.provider !== input.expectedProvider) {
    return {
      outcome: 'REJECTED',
      reason: 'PROVIDER_MISMATCH',
      paymentId: payment.id,
      itineraryOrderId: payment.itineraryOrderId,
    }
  }

  if (payment.paymentReconciliationStatus === 'MATCHED') {
    return {
      outcome: 'ALREADY_FINALIZED',
      paymentId: payment.id,
      itineraryOrderId: payment.itineraryOrderId,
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
      itineraryOrderId: payment.itineraryOrderId,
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
      itineraryOrderId: payment.itineraryOrderId,
    }
  }

  if (
    !payment.gatewayReference ||
    payment.gatewayReference !== input.providerReference
  ) {
    return {
      outcome: 'REJECTED',
      reason: 'PROVIDER_REFERENCE_MISMATCH',
      paymentId: payment.id,
      itineraryOrderId: payment.itineraryOrderId,
    }
  }

  const orderRows = await tx
    .select()
    .from(itineraryOrders)
    .where(eq(itineraryOrders.id, payment.itineraryOrderId))
    .for('update')
    .limit(1)
  const order = orderRows.at(0)

  if (!order) {
    return {
      outcome: 'NOT_FOUND',
      reason: 'ITINERARY_ORDER_NOT_FOUND',
      paymentId: payment.id,
      itineraryOrderId: payment.itineraryOrderId,
    }
  }

  const verifiedAt = input.paidAt ?? payment.paidAt ?? input.now ?? new Date()

  const evidencePatch = {
    ...(input.dokuRequestId !== undefined
      ? { dokuRequestId: input.dokuRequestId }
      : {}),
    actualReceivedIdr: input.verifiedAmountIdr,
    paidAt: verifiedAt,
    paymentChannel: input.paymentChannel ?? payment.paymentChannel,
    splitSettlementStatus:
      input.splitSettlementStatus ?? payment.splitSettlementStatus,
  }

  if (order.orderStatus !== 'PENDING_PAYMENT') {
    const reviewReason: `MANUAL_REVIEW_ITINERARY_${string}` = `MANUAL_REVIEW_ITINERARY_${order.orderStatus}`
    await tx
      .update(payments)
      .set({
        ...evidencePatch,
        paymentReconciliationStatus: 'MANUAL_REVIEW',
        paymentStatus: reviewReason,
      })
      .where(eq(payments.id, payment.id))

    return {
      outcome: 'MANUAL_REVIEW',
      paymentId: payment.id,
      itineraryOrderId: order.id,
      reason: reviewReason,
      orderStatus: order.orderStatus,
    }
  }

  await tx
    .update(payments)
    .set({
      ...evidencePatch,
      paymentReconciliationStatus: 'MATCHED',
      paymentStatus: 'SUCCESS',
    })
    .where(eq(payments.id, payment.id))

  await tx
    .update(itineraryOrders)
    .set({ orderStatus: 'PAID' })
    .where(eq(itineraryOrders.id, order.id))

  await postDoubleEntryJournalTx(
    tx,
    randomUUID(),
    buildItineraryOrderLedgerPostings({
      itineraryOrderId: order.id,
      priceIdr: input.verifiedAmountIdr,
    }),
  )

  await enqueueJob(
    tx,
    'itinerary.generate-pdf',
    { orderId: order.id },
    {
      singletonKey: `itinerary-pdf:${order.id}`,
      retryLimit: 5,
      retryBackoff: true,
    },
  )

  return {
    outcome: 'PAID',
    paymentId: payment.id,
    itineraryOrderId: order.id,
  }
}
