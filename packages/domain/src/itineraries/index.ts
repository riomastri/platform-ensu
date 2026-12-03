import { and, eq } from 'drizzle-orm'
import { itineraryOrders } from '@encounter/db'
import type { DbClient } from '@encounter/db'
import { MIN_ITINERARY_CREDIT_THRESHOLD_IDR } from '@encounter/shared'

export type DrizzleTx = Parameters<Parameters<DbClient['transaction']>[0]>[0]

export class ItineraryCreditError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ItineraryCreditError'
  }
}

/**
 * Mengunci kredit Ready-Made Itinerary PDF secara atomik (`SELECT ... FOR UPDATE`),
 * memvalidasi kepemilikan, status `UNREDEEMED`, dan ambang paket `>= Rp2.500.000`.
 */
export async function reserveItineraryCreditTx(
  tx: DrizzleTx,
  input: {
    orderId: string
    userId: string
    bookingId: string
    grossTotalIdr: number
    minThresholdIdr?: number
  },
): Promise<{ reserved: boolean }> {
  const threshold = input.minThresholdIdr ?? MIN_ITINERARY_CREDIT_THRESHOLD_IDR
  if (input.grossTotalIdr < threshold) {
    throw new ItineraryCreditError(
      `Booking gross total (${input.grossTotalIdr}) is below credit threshold (${threshold}).`,
    )
  }

  const orders = await tx
    .select()
    .from(itineraryOrders)
    .where(
      and(
        eq(itineraryOrders.id, input.orderId),
        eq(itineraryOrders.userId, input.userId),
      ),
    )
    .for('update')
  const order = orders.at(0)

  if (!order) {
    throw new ItineraryCreditError('Itinerary order not found for user.')
  }
  if (order.creditStatus !== 'UNREDEEMED') {
    throw new ItineraryCreditError(
      `Itinerary credit is already ${order.creditStatus}.`,
    )
  }
  if (order.orderStatus !== 'PAID' && order.orderStatus !== 'PDF_READY') {
    throw new ItineraryCreditError(
      `Itinerary order status ${order.orderStatus} is not eligible for redemption.`,
    )
  }

  await tx
    .update(itineraryOrders)
    .set({
      creditStatus: 'RESERVED',
      creditedToBookingId: input.bookingId,
    })
    .where(eq(itineraryOrders.id, order.id))

  return { reserved: true }
}

export async function redeemItineraryCreditTx(
  tx: DrizzleTx,
  bookingId: string,
): Promise<{ redeemed: boolean }> {
  const orders = await tx
    .select()
    .from(itineraryOrders)
    .where(eq(itineraryOrders.creditedToBookingId, bookingId))
    .for('update')
  const order = orders.at(0)

  if (!order || order.creditStatus !== 'RESERVED') {
    return { redeemed: false }
  }

  await tx
    .update(itineraryOrders)
    .set({ creditStatus: 'REDEEMED' })
    .where(eq(itineraryOrders.id, order.id))

  return { redeemed: true }
}

export async function releaseItineraryCreditTx(
  tx: DrizzleTx,
  bookingId: string,
): Promise<{ released: boolean }> {
  const orders = await tx
    .select()
    .from(itineraryOrders)
    .where(eq(itineraryOrders.creditedToBookingId, bookingId))
    .for('update')
  const order = orders.at(0)

  if (!order || order.creditStatus !== 'RESERVED') {
    return { released: false }
  }

  await tx
    .update(itineraryOrders)
    .set({
      creditStatus: 'UNREDEEMED',
      creditedToBookingId: null,
    })
    .where(eq(itineraryOrders.id, order.id))

  return { released: true }
}
