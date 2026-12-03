import {
  itineraryOrders,
  itineraryProducts,
  withTenantContext,
} from '@encounter/db'
import { renderPdfViaCloudflareBrowserRun } from '@encounter/integrations/cloudflare-pdf'
import { uploadPrivateR2Object } from '@encounter/integrations/cloudflare-r2'
import { eq } from 'drizzle-orm'
import type { DbClient } from '@encounter/db'

export interface ItineraryPdfPayload {
  orderId: string
}

export async function handleItineraryPdfJob(
  db: DbClient,
  payload: ItineraryPdfPayload,
): Promise<void> {
  const record = await withTenantContext(
    db,
    { actorRole: 'worker' },
    async (tx) => {
      const orderRows = await tx
        .select()
        .from(itineraryOrders)
        .where(eq(itineraryOrders.id, payload.orderId))
        .limit(1)
      const order = orderRows.at(0)
      if (!order) return null

      const productRows = await tx
        .select()
        .from(itineraryProducts)
        .where(eq(itineraryProducts.id, order.itineraryProductId))
        .limit(1)
      const product = productRows.at(0)

      return { order, product: product ?? null }
    },
  )

  if (!record || record.order.orderStatus === 'PDF_READY') {
    return
  }

  const title =
    record.product?.titleEn ?? 'Encounter Sumatra Ready-Made Itinerary'
  const summary =
    record.product?.summaryEn ?? 'Curated Sumatra travel blueprint.'
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${title}</title></head>
<body style="font-family:system-ui,sans-serif;padding:32px;color:#111827;">
  <h1>${title}</h1>
  <p>${summary}</p>
  <p style="font-size:12px;color:#6b7280;">Order ID: ${record.order.id} | Version ${record.order.pdfVersion}</p>
</body>
</html>`

  try {
    const pdfBytes = await renderPdfViaCloudflareBrowserRun({ html })
    const r2Key = `itineraries/${record.order.id}-v${record.order.pdfVersion}.pdf`
    await uploadPrivateR2Object({
      key: r2Key,
      body: pdfBytes,
      contentType: 'application/pdf',
    })

    await withTenantContext(db, { actorRole: 'worker' }, async (tx) => {
      await tx
        .update(itineraryOrders)
        .set({
          orderStatus: 'PDF_READY',
          pdfR2Key: r2Key,
        })
        .where(eq(itineraryOrders.id, record.order.id))
    })
  } catch (error) {
    await withTenantContext(db, { actorRole: 'worker' }, async (tx) => {
      await tx
        .update(itineraryOrders)
        .set({ orderStatus: 'PDF_FAILED' })
        .where(eq(itineraryOrders.id, record.order.id))
    })
    throw error
  }
}
