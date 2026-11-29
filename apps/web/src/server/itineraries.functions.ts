import {
  db,
  itineraryOrders,
  itineraryProducts,
  payments,
  withTenantContext,
} from '@encounter/db'
import { dokuPaymentGateway } from '@encounter/integrations/doku'
import { createPrivateR2PresignedUrl } from '@encounter/integrations/cloudflare-r2'
import { createServerFn } from '@tanstack/react-start'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'

import { requireAuthenticatedUser } from './session.server'

export const createItineraryOrderCheckoutFn = createServerFn({ method: 'POST' })
  .validator(z.object({ itineraryProductId: z.string().uuid() }))
  .handler(async ({ data }) => {
    const actor = await requireAuthenticatedUser()

    const { order, product } = await withTenantContext(
      db,
      { actorRole: 'traveler', userId: actor.userId },
      async (tx) => {
        const prodRows = await tx
          .select()
          .from(itineraryProducts)
          .where(
            and(
              eq(itineraryProducts.id, data.itineraryProductId),
              eq(itineraryProducts.isActive, true),
            ),
          )
          .limit(1)
        const prod = prodRows.at(0)
        if (!prod) throw new Error('Itinerary product not found.')

        const createdRows = await tx
          .insert(itineraryOrders)
          .values({
            userId: actor.userId,
            itineraryProductId: prod.id,
            orderStatus: 'PENDING_PAYMENT',
            creditStatus: 'UNREDEEMED',
            pdfVersion: prod.pdfTemplateVersion,
          })
          .returning()
        const created = createdRows.at(0)

        if (!created) throw new Error('Failed to create itinerary order.')
        return { order: created, product: prod }
      },
    )

    const idempotencyKey = `doku-itin:${order.id}`
    const checkout = await dokuPaymentGateway.createHostedCheckout({
      orderId: order.id,
      kind: 'itinerary',
      amountIdr: BigInt(product.priceIdr),
      allowedChannels: ['CREDIT_CARD', 'QRIS', 'VIRTUAL_ACCOUNT', 'EWALLET'],
      idempotencyKey,
      customerName: actor.name,
      customerEmail: actor.email,
    })

    const paymentRows = await withTenantContext(
      db,
      { actorRole: 'traveler', userId: actor.userId },
      async (tx) => {
        return tx
          .insert(payments)
          .values({
            itineraryOrderId: order.id,
            provider: 'doku',
            paymentChannel: 'CARD,QRIS,VA,EWALLET',
            gatewayReference: checkout.gatewayReference,
            idempotencyKey,
            splitSettlementStatus: 'NOT_APPLICABLE',
            expectedIdr: product.priceIdr,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'INITIATED',
          })
          .returning()
      },
    )
    const payment = paymentRows.at(0)

    return {
      orderId: order.id,
      paymentId: payment?.id ?? '',
      checkoutUrl: checkout.checkoutUrl,
    }
  })

export const getItineraryDownloadUrlFn = createServerFn({ method: 'GET' })
  .validator(z.object({ orderId: z.string().uuid() }))
  .handler(async ({ data }) => {
    const actor = await requireAuthenticatedUser()
    const order = await withTenantContext(
      db,
      { actorRole: 'traveler', userId: actor.userId },
      async (tx) => {
        const rows = await tx
          .select()
          .from(itineraryOrders)
          .where(
            and(
              eq(itineraryOrders.id, data.orderId),
              eq(itineraryOrders.userId, actor.userId),
            ),
          )
          .limit(1)
        return rows.at(0) ?? null
      },
    )

    if (!order || order.orderStatus !== 'PDF_READY' || !order.pdfR2Key) {
      throw new Error('PDF itinerary is not ready for download.')
    }

    const signedUrl = await createPrivateR2PresignedUrl({
      key: order.pdfR2Key,
      expiresInSeconds: 300,
    })

    return { signedUrl }
  })
