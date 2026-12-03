import { notificationsOutbox, user, withTenantContext } from '@encounter/db'
import { dispatchNotificationWithEmailFallback } from '@encounter/integrations/notifications'
import { eq } from 'drizzle-orm'
import type { DbClient } from '@encounter/db'

export interface NotifyDispatchPayload {
  outboxId: string
}

export async function handleNotifyDispatchJob(
  db: DbClient,
  payload: NotifyDispatchPayload,
): Promise<void> {
  const record = await withTenantContext(
    db,
    { actorRole: 'worker' },
    async (tx) => {
      const outboxRows = await tx
        .select()
        .from(notificationsOutbox)
        .where(eq(notificationsOutbox.id, payload.outboxId))
        .limit(1)
      const outbox = outboxRows.at(0)
      if (
        !outbox ||
        outbox.status === 'SENT' ||
        outbox.status === 'FALLBACK_EMAIL'
      ) {
        return null
      }

      let recipientEmail: string | undefined
      if (outbox.recipientUserId) {
        const recipientRows = await tx
          .select({ email: user.email })
          .from(user)
          .where(eq(user.id, outbox.recipientUserId))
          .limit(1)
        recipientEmail = recipientRows.at(0)?.email
      }

      return { outbox, recipientEmail }
    },
  )

  if (!record) return

  const { outbox, recipientEmail } = record
  const payloadJson = outbox.payloadJson as Record<string, unknown>

  const result = await dispatchNotificationWithEmailFallback({
    recipientEmail:
      recipientEmail ??
      (typeof payloadJson.email === 'string' ? payloadJson.email : undefined),
    recipientWhatsapp:
      outbox.channel === 'whatsapp' && typeof payloadJson.phone === 'string'
        ? payloadJson.phone
        : undefined,
    subject: `[Encounter Sumatra] ${outbox.templateCode}`,
    bodyText: `Notification ${outbox.templateCode}: ${JSON.stringify(payloadJson)}`,
    bodyHtml: `<p>Notification ${outbox.templateCode}</p><pre>${JSON.stringify(payloadJson)}</pre>`,
  })

  await withTenantContext(db, { actorRole: 'worker' }, async (tx) => {
    await tx
      .update(notificationsOutbox)
      .set({
        status: result.status,
        attempts: outbox.attempts + 1,
        lastError: result.error ?? null,
        sentAt: result.status === 'FAILED' ? null : new Date(),
      })
      .where(eq(notificationsOutbox.id, outbox.id))
  })

  if (result.status === 'FAILED') {
    throw new Error(result.error ?? 'Notification delivery failed')
  }
}
