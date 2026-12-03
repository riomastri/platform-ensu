import { db, payments, withTenantContext } from '@encounter/db'
import type { DbClient } from '@encounter/db'
import { evaluateWiseMatch } from '@encounter/integrations/wise'
import { eq } from 'drizzle-orm'

import type { enqueueJobInTx } from '#/lib/boss.server'
import { finalizeBookingPaymentTx } from './booking-payment-finalizer.server'

export interface ReconcileWiseManualInput {
  paymentId: string
  receivedRefCode: string
  actualReceivedIdr: number
}

export interface ReconcileWiseManualActor {
  userId: string
  role: string
}

export interface ReconcileWiseManualDeps {
  dbClient?: DbClient
  enqueueJob?: typeof enqueueJobInTx
  now?: Date
}

export type ReconcileWiseManualResult =
  | {
      status: 'MATCHED'
      paymentId: string
      bookingId: string | null
      bookingConfirmed?: boolean
      idempotent?: boolean
      voucherCode?: string
    }
  | {
      status: 'MANUAL_REVIEW'
      paymentId: string
      bookingId: string | null
      reason?: string
      bookingStatus?: string
      idempotent?: boolean
    }
  | {
      status: 'REJECTED'
      paymentId: string
      bookingId: string | null
      idempotent: true
    }

export async function reconcileWiseManualCore(
  input: ReconcileWiseManualInput,
  actor: ReconcileWiseManualActor | null | undefined,
  deps?: ReconcileWiseManualDeps,
): Promise<ReconcileWiseManualResult> {
  if (!actor || actor.role !== 'admin') {
    throw new Error('FORBIDDEN: Insufficient staff role.')
  }

  const dbClient = deps?.dbClient ?? db

  return withTenantContext(
    dbClient,
    { actorRole: 'admin', userId: actor.userId },
    async (tx) => {
      const paymentRows = await tx
        .select()
        .from(payments)
        .where(eq(payments.id, input.paymentId))
        .for('update')
        .limit(1)
      const payment = paymentRows.at(0)

      if (!payment || payment.provider !== 'wise' || !payment.wiseRefCode) {
        throw new Error('Wise payment record not found.')
      }

      if (payment.paymentReconciliationStatus === 'MATCHED') {
        return {
          status: 'MATCHED',
          paymentId: payment.id,
          bookingId: payment.bookingId,
          idempotent: true,
        }
      }

      if (
        payment.paymentReconciliationStatus === 'MANUAL_REVIEW' ||
        payment.paymentReconciliationStatus === 'REJECTED'
      ) {
        return {
          status: payment.paymentReconciliationStatus,
          paymentId: payment.id,
          bookingId: payment.bookingId,
          idempotent: true,
        }
      }

      const evaluation = evaluateWiseMatch({
        expectedRefCode: payment.wiseRefCode,
        receivedRefCode: input.receivedRefCode,
        expectedIdr: payment.expectedIdr,
        actualReceivedIdr: input.actualReceivedIdr,
      })

      if (evaluation === 'MANUAL_REVIEW') {
        const reason =
          input.actualReceivedIdr !== payment.expectedIdr
            ? 'AMOUNT_MISMATCH'
            : 'REF_CODE_MISMATCH'

        await tx
          .update(payments)
          .set({
            paymentReconciliationStatus: 'MANUAL_REVIEW',
            actualReceivedIdr: input.actualReceivedIdr,
            paymentStatus: `MANUAL_REVIEW_${reason}`,
          })
          .where(eq(payments.id, payment.id))

        return {
          status: 'MANUAL_REVIEW',
          paymentId: payment.id,
          bookingId: payment.bookingId,
          reason,
        }
      }

      if (!payment.bookingId) {
        throw new Error('Wise payment is not associated with a booking.')
      }

      const finalization = await finalizeBookingPaymentTx(
        tx,
        {
          paymentId: payment.id,
          expectedBookingId: payment.bookingId,
          expectedProvider: 'wise',
          verifiedAmountIdr: input.actualReceivedIdr,
          currency: 'IDR',
          providerReference: input.receivedRefCode,
          actorUserId: actor.userId,
          actorRole: 'admin',
          paidAt: deps?.now,
          now: deps?.now,
        },
        { enqueueJob: deps?.enqueueJob },
      )

      if (finalization.outcome === 'CONFIRMED') {
        return {
          status: 'MATCHED',
          paymentId: payment.id,
          bookingId: finalization.bookingId,
          bookingConfirmed: true,
          voucherCode: finalization.voucherCode,
        }
      }

      if (finalization.outcome === 'ALREADY_FINALIZED') {
        return {
          status: 'MATCHED',
          paymentId: payment.id,
          bookingId: finalization.bookingId,
          idempotent: true,
        }
      }

      if (finalization.outcome === 'INCOMPATIBLE_PAYMENT_STATE') {
        return {
          status: finalization.reconciliationStatus,
          paymentId: payment.id,
          bookingId: finalization.bookingId,
          idempotent: true,
        }
      }

      if (finalization.outcome === 'MANUAL_REVIEW') {
        return {
          status: 'MANUAL_REVIEW',
          paymentId: payment.id,
          bookingId: finalization.bookingId,
          reason: finalization.reason,
          bookingStatus: finalization.bookingStatus,
        }
      }

      throw new Error(`Wise reconciliation failed: ${finalization.reason}`)
    },
  )
}
