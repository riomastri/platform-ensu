import { payments, withTenantContext } from '@encounter/db'
import { queryDokuTransactionStatus } from '@encounter/integrations/doku'
import { and, eq } from 'drizzle-orm'
import type { DbClient } from '@encounter/db'

export async function handleDokuReconcileJob(db: DbClient): Promise<void> {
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

  for (const payment of pendingDokuPayments) {
    if (!payment.gatewayReference) continue

    const statusResult = await queryDokuTransactionStatus(
      payment.gatewayReference,
    )
    if (statusResult.paymentStatus === 'PENDING') continue

    await withTenantContext(db, { actorRole: 'worker' }, async (tx) => {
      if (statusResult.splitSettlementStatus === 'FALLBACK_DEFAULT_ACCOUNT') {
        await tx
          .update(payments)
          .set({
            splitSettlementStatus: 'FALLBACK_DEFAULT_ACCOUNT',
            paymentStatus: statusResult.paymentStatus,
          })
          .where(eq(payments.id, payment.id))
        return
      }

      if (statusResult.paymentStatus === 'SUCCESS') {
        await tx
          .update(payments)
          .set({
            paymentReconciliationStatus: 'MATCHED',
            paymentStatus: 'SUCCESS',
            splitSettlementStatus: statusResult.splitSettlementStatus,
            actualReceivedIdr:
              Number(statusResult.amountIdr) || payment.expectedIdr,
            paidAt: new Date(),
          })
          .where(eq(payments.id, payment.id))
      } else if (statusResult.paymentStatus === 'FAILED') {
        await tx
          .update(payments)
          .set({
            paymentReconciliationStatus: 'REJECTED',
            paymentStatus: statusResult.paymentStatus,
          })
          .where(eq(payments.id, payment.id))
      }
    })
  }
}
