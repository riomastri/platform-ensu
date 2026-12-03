import { db, payments, withTenantContext } from '@encounter/db'
import type { DbClient } from '@encounter/db'
import { finalizeItineraryOrderPaymentTx } from '@encounter/domain/payments'
import { verifyDokuWebhook } from '@encounter/integrations/doku'
import { eq } from 'drizzle-orm'

import { enqueueJobInTx } from '#/lib/boss.server'
import { finalizeBookingPaymentTx } from './booking-payment-finalizer.server'

export interface DokuWebhookDeps {
  dbClient?: DbClient
  enqueueJob?: typeof enqueueJobInTx
  verifyWebhook?: typeof verifyDokuWebhook
  now?: Date
}

export async function handleDokuWebhookPost(
  request: Request,
  deps?: DokuWebhookDeps,
): Promise<Response> {
  const dbClient = deps?.dbClient ?? db
  const enqueueJob = deps?.enqueueJob ?? enqueueJobInTx
  const verifyWebhook = deps?.verifyWebhook ?? verifyDokuWebhook

  const rawBody = await request.text()
  const headers: Record<string, string | undefined> = {
    'client-id': request.headers.get('client-id') ?? undefined,
    'request-id': request.headers.get('request-id') ?? undefined,
    'request-timestamp': request.headers.get('request-timestamp') ?? undefined,
    signature: request.headers.get('signature') ?? undefined,
  }

  // Kontrol 1, 2, 4, 5, 6: HMAC-SHA256, Request-Timestamp, Request-Id, Client-Id, nominal IDR, status.
  const verified = await verifyWebhook(
    { rawBody, headers },
    deps?.now ? { now: deps.now } : undefined,
  )
  if (!verified.valid || !verified.requestId || !verified.orderId) {
    return Response.json(
      {
        error:
          verified.reason ?? 'Invalid DOKU webhook signature or headers.',
      },
      { status: 401 },
    )
  }

  const expectedClientId = process.env.DOKU_CLIENT_ID?.trim()
  if (
    expectedClientId &&
    verified.clientId &&
    verified.clientId !== expectedClientId
  ) {
    return Response.json({ error: 'Client-Id mismatch.' }, { status: 401 })
  }

  const result = await withTenantContext(
    dbClient,
    { actorRole: 'worker' },
    async (tx) => {
      // Proteksi replay Request-Id
      const existingReplayRows = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(eq(payments.dokuRequestId, verified.requestId!))
        .limit(1)
      const existingReplay = existingReplayRows.at(0)

      if (existingReplay) {
        return {
          status: 200 as const,
          body: { ok: true, idempotent: true },
        }
      }

      const paymentRows = await tx
        .select()
        .from(payments)
        .where(eq(payments.gatewayReference, verified.orderId!))
        .for('update')
        .limit(1)
      const payment = paymentRows.at(0)

      if (!payment) {
        return {
          status: 404 as const,
          body: { error: 'Payment record not found.' },
        }
      }

      if (
        payment.provider !== 'doku' ||
        !payment.gatewayReference ||
        payment.gatewayReference !== verified.orderId!
      ) {
        return {
          status: 409 as const,
          body: { error: 'Provider or gateway reference mismatch.' },
        }
      }

      if (payment.paymentReconciliationStatus === 'MATCHED') {
        return {
          status: 200 as const,
          body: { ok: true, idempotent: true },
        }
      }

      const isLateSuccessAfterExpired =
        payment.paymentReconciliationStatus === 'REJECTED' &&
        payment.paymentStatus === 'EXPIRED' &&
        verified.paymentStatus === 'SUCCESS'

      if (
        payment.paymentReconciliationStatus === 'MANUAL_REVIEW' ||
        (payment.paymentReconciliationStatus === 'REJECTED' &&
          !isLateSuccessAfterExpired)
      ) {
        return {
          status: 200 as const,
          body: {
            ok: true,
            idempotent: true,
            reconciliationStatus: payment.paymentReconciliationStatus,
          },
        }
      }

      const verifiedCurrency = (verified.currency ?? 'IDR').trim().toUpperCase()
      const hasValidAmount =
        verifiedCurrency === 'IDR' &&
        typeof verified.amountIdr === 'bigint' &&
        verified.amountIdr > 0n &&
        verified.amountIdr <= BigInt(Number.MAX_SAFE_INTEGER)

      if (isLateSuccessAfterExpired) {
        if (!payment.bookingId && !payment.itineraryOrderId) {
          return {
            status: 400 as const,
            body: { error: 'Orphan payment record.' },
          }
        }

        const isCurrencyMismatch = verifiedCurrency !== 'IDR'
        if (!isCurrencyMismatch && !hasValidAmount) {
          return {
            status: 409 as const,
            body: { error: 'Currency or IDR amount mismatch.' },
          }
        }

        const isAmountMismatch =
          !isCurrencyMismatch &&
          verified.amountIdr !== BigInt(payment.expectedIdr)
        const reviewReason = isCurrencyMismatch
          ? 'LATE_SUCCESS_AFTER_EXPIRED_CURRENCY_MISMATCH'
          : isAmountMismatch
            ? 'LATE_SUCCESS_AFTER_EXPIRED_AMOUNT_MISMATCH'
            : 'LATE_SUCCESS_AFTER_EXPIRED'

        const verifiedAt = payment.paidAt ?? deps?.now ?? new Date()

        await tx
          .update(payments)
          .set({
            dokuRequestId: verified.requestId!,
            paymentReconciliationStatus: 'MANUAL_REVIEW',
            paymentStatus: reviewReason,
            ...(isCurrencyMismatch
              ? {}
              : { actualReceivedIdr: Number(verified.amountIdr) }),
            paidAt: verifiedAt,
            paymentChannel: verified.paymentChannel ?? payment.paymentChannel,
            splitSettlementStatus:
              verified.splitSettlementStatus ?? payment.splitSettlementStatus,
          })
          .where(eq(payments.id, payment.id))

        return {
          status: 200 as const,
          body: {
            ok: true,
            manualReview: true,
            reason: reviewReason,
          },
        }
      }

      if (
        verifiedCurrency !== 'IDR' ||
        !hasValidAmount ||
        verified.amountIdr !== BigInt(payment.expectedIdr)
      ) {
        return {
          status: 409 as const,
          body: { error: 'Currency or IDR amount mismatch.' },
        }
      }

      if (verified.paymentStatus !== 'SUCCESS') {
        await tx
          .update(payments)
          .set({
            dokuRequestId: verified.requestId!,
            paymentStatus: verified.paymentStatus ?? 'FAILED',
            paymentReconciliationStatus:
              verified.paymentStatus === 'FAILED' ? 'REJECTED' : 'PENDING',
          })
          .where(eq(payments.id, payment.id))
        return {
          status: 200 as const,
          body: { ok: true, paymentStatus: verified.paymentStatus },
        }
      }

      // Booking payment vs Ready-Made Itinerary PDF order
      if (payment.bookingId) {
        const finalization = await finalizeBookingPaymentTx(
          tx,
          {
            paymentId: payment.id,
            expectedBookingId: payment.bookingId,
            expectedProvider: 'doku',
            verifiedAmountIdr: Number(verified.amountIdr),
            currency: 'IDR',
            providerReference: verified.orderId!,
            actorUserId: null,
            actorRole: 'worker',
            dokuRequestId: verified.requestId!,
            paymentChannel: verified.paymentChannel ?? payment.paymentChannel,
            splitSettlementStatus:
              verified.splitSettlementStatus ?? payment.splitSettlementStatus,
            now: deps?.now,
          },
          { enqueueJob },
        )

        if (finalization.outcome === 'CONFIRMED') {
          return {
            status: 200 as const,
            body: { ok: true, bookingConfirmed: true },
          }
        }

        if (finalization.outcome === 'MANUAL_REVIEW') {
          return {
            status: 200 as const,
            body: {
              ok: true,
              manualReview: true,
              reason: finalization.reason,
              bookingStatus: finalization.bookingStatus,
            },
          }
        }

        if (
          finalization.outcome === 'ALREADY_FINALIZED' ||
          finalization.outcome === 'INCOMPATIBLE_PAYMENT_STATE'
        ) {
          return {
            status: 200 as const,
            body: {
              ok: true,
              idempotent: true,
              reconciliationStatus: finalization.reconciliationStatus,
            },
          }
        }

        if (finalization.outcome === 'NOT_FOUND') {
          return {
            status: 404 as const,
            body: {
              error:
                finalization.reason === 'BOOKING_NOT_FOUND'
                  ? 'Booking not found.'
                  : 'Payment record not found.',
            },
          }
        }

        return {
          status: 409 as const,
          body: { error: finalization.reason },
        }
      }

      if (payment.itineraryOrderId) {
        const finalization = await finalizeItineraryOrderPaymentTx(
          tx,
          {
            paymentId: payment.id,
            expectedItineraryOrderId: payment.itineraryOrderId,
            expectedProvider: 'doku',
            verifiedAmountIdr: Number(verified.amountIdr),
            currency: 'IDR',
            providerReference: verified.orderId!,
            dokuRequestId: verified.requestId!,
            paymentChannel: verified.paymentChannel ?? payment.paymentChannel,
            splitSettlementStatus:
              verified.splitSettlementStatus ?? payment.splitSettlementStatus,
            now: deps?.now,
          },
          { enqueueJob },
        )

        if (finalization.outcome === 'PAID') {
          return {
            status: 200 as const,
            body: { ok: true, itineraryPaid: true },
          }
        }

        if (finalization.outcome === 'MANUAL_REVIEW') {
          return {
            status: 200 as const,
            body: {
              ok: true,
              manualReview: true,
              reason: finalization.reason,
              orderStatus: finalization.orderStatus,
            },
          }
        }

        if (
          finalization.outcome === 'ALREADY_FINALIZED' ||
          finalization.outcome === 'INCOMPATIBLE_PAYMENT_STATE'
        ) {
          return {
            status: 200 as const,
            body: {
              ok: true,
              idempotent: true,
              reconciliationStatus: finalization.reconciliationStatus,
            },
          }
        }

        if (finalization.outcome === 'NOT_FOUND') {
          return {
            status: 404 as const,
            body: {
              error:
                finalization.reason === 'ITINERARY_ORDER_NOT_FOUND'
                  ? 'Itinerary order not found.'
                  : 'Payment record not found.',
            },
          }
        }

        return {
          status: 409 as const,
          body: { error: finalization.reason },
        }
      }

      return {
        status: 400 as const,
        body: { error: 'Orphan payment record.' },
      }
    },
  )

  return Response.json(result.body, { status: result.status })
}
