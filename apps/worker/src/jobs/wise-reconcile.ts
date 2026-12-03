import { payments, withTenantContext } from '@encounter/db'
import type { DbClient } from '@encounter/db'
import {
  finalizeBookingPaymentTx,
  type EnqueueJobInTxFn,
} from '@encounter/domain/payments'
import {
  evaluateWiseMatch,
  wiseAnchorIngestor,
} from '@encounter/integrations/wise'
import type { MutationIngestor, WiseBankMutation } from '@encounter/integrations/wise'
import { and, eq } from 'drizzle-orm'

import { enqueueJobInTx } from '../boss'

export interface WiseReconcileDeps {
  ingestor?: Pick<MutationIngestor, 'pollIncomingIdrMutations'>
  enqueueJob?: EnqueueJobInTxFn
  now?: Date
}

function deduplicateMutationsById(
  mutations: readonly WiseBankMutation[],
): WiseBankMutation[] {
  const byId = new Map<string, WiseBankMutation>()
  for (const mutation of mutations) {
    if (!byId.has(mutation.mutationId)) {
      byId.set(mutation.mutationId, mutation)
    }
  }
  return Array.from(byId.values())
}

export async function handleWisePollMutationsJob(
  db: DbClient,
  deps?: WiseReconcileDeps,
): Promise<void> {
  // No-op aman bila feed VQ-01b (API/webhook mutasi bank IDR) belum diaktifkan.
  const referenceNow = deps?.now ?? new Date()
  const since = new Date(referenceNow.getTime() - 15 * 60 * 1000)
  const ingestor = deps?.ingestor ?? wiseAnchorIngestor
  const enqueueJob = deps?.enqueueJob ?? enqueueJobInTx

  const mutations = await ingestor.pollIncomingIdrMutations(since)
  if (mutations.length === 0) {
    return
  }

  const pendingWisePayments = await withTenantContext(
    db,
    { actorRole: 'worker' },
    async (tx) => {
      return tx
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.provider, 'wise'),
            eq(payments.paymentReconciliationStatus, 'PENDING'),
          ),
        )
        .limit(50)
    },
  )

  for (const payment of pendingWisePayments) {
    if (!payment.wiseRefCode || !payment.bookingId) continue

    const normalizedRef = payment.wiseRefCode.trim().toUpperCase()
    const matchedMutations = deduplicateMutationsById(
      mutations.filter(
        (m) => m.referenceCode.trim().toUpperCase() === normalizedRef,
      ),
    )
    if (matchedMutations.length === 0) continue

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
        lockedPayment.provider !== 'wise' ||
        !lockedPayment.wiseRefCode ||
        lockedPayment.wiseRefCode.trim().toUpperCase() !== normalizedRef ||
        !lockedPayment.bookingId
      ) {
        return
      }

      if (matchedMutations.length > 1) {
        await tx
          .update(payments)
          .set({
            paymentReconciliationStatus: 'MANUAL_REVIEW',
            paymentStatus: 'MANUAL_REVIEW_AMBIGUOUS_MUTATION',
          })
          .where(eq(payments.id, lockedPayment.id))
        return
      }

      const matchedMutation = matchedMutations[0]!
      const isValidCurrency =
        matchedMutation.currency.trim().toUpperCase() === 'IDR'
      const isValidAmount =
        Number.isInteger(matchedMutation.amountIdr) &&
        matchedMutation.amountIdr > 0

      if (!isValidCurrency || !isValidAmount) {
        await tx
          .update(payments)
          .set({
            paymentReconciliationStatus: 'MANUAL_REVIEW',
            actualReceivedIdr:
              isValidCurrency && isValidAmount
                ? matchedMutation.amountIdr
                : null,
            paymentStatus: !isValidCurrency
              ? 'MANUAL_REVIEW_CURRENCY_MISMATCH'
              : 'MANUAL_REVIEW_INVALID_AMOUNT',
          })
          .where(eq(payments.id, lockedPayment.id))
        return
      }

      const evaluation = evaluateWiseMatch({
        expectedRefCode: lockedPayment.wiseRefCode,
        receivedRefCode: matchedMutation.referenceCode,
        expectedIdr: lockedPayment.expectedIdr,
        actualReceivedIdr: matchedMutation.amountIdr,
      })

      if (evaluation !== 'MATCHED') {
        await tx
          .update(payments)
          .set({
            paymentReconciliationStatus: 'MANUAL_REVIEW',
            actualReceivedIdr: matchedMutation.amountIdr,
            paymentStatus:
              matchedMutation.amountIdr !== lockedPayment.expectedIdr
                ? 'AMOUNT_MISMATCH'
                : 'REF_CODE_MISMATCH',
          })
          .where(eq(payments.id, lockedPayment.id))
        return
      }

      await finalizeBookingPaymentTx(
        tx,
        {
          paymentId: lockedPayment.id,
          expectedBookingId: lockedPayment.bookingId,
          expectedProvider: 'wise',
          verifiedAmountIdr: matchedMutation.amountIdr,
          currency: 'IDR',
          providerReference: matchedMutation.referenceCode,
          actorUserId: null,
          actorRole: 'worker',
          paidAt: matchedMutation.receivedAt,
          now: deps?.now,
          auditNote: `Wise worker reconciliation confirmed (${matchedMutation.referenceCode}, mutation ${matchedMutation.mutationId}).`,
        },
        { enqueueJob },
      )
    })
  }
}
