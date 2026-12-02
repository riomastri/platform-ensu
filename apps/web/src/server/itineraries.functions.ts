import { db, itineraryOrders, withTenantContext } from '@encounter/db'
import { createPrivateR2PresignedUrl } from '@encounter/integrations/cloudflare-r2'
import { createServerFn } from '@tanstack/react-start'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'

import { initiateItineraryDokuCheckoutCore } from './itinerary-checkout.server'
import { requireAuthenticatedUser } from './session.server'

export const createItineraryOrderCheckoutFn = createServerFn({ method: 'POST' })
  .validator(z.object({ itineraryProductId: z.string().uuid() }))
  .handler(async ({ data }) => {
    const actor = await requireAuthenticatedUser()
    return initiateItineraryDokuCheckoutCore(
      { itineraryProductId: data.itineraryProductId },
      actor,
    )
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
