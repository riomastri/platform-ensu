import {
  bookings,
  db,
  itineraryOrders,
  paymentFeeConfigs,
  payments,
  withTenantContext,
} from '@encounter/db'
import {
  computeCreditCap3p,
  getAllowedDokuChannels,
} from '@encounter/domain/payments'
import { isEligibleForWise1P } from '@encounter/integrations/wise'
import { MIN_ITINERARY_CREDIT_THRESHOLD_IDR } from '@encounter/shared'
import type { DokuSettlementMode } from '@encounter/shared'
import { createServerFn } from '@tanstack/react-start'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'

import { initiateDokuCheckoutCore } from './doku-checkout.server'
import { requireAuthenticatedUser } from './session.server'
import { initiateWise1pTransferCore } from './wise-checkout.server'

function getDokuSettlementMode(): DokuSettlementMode {
  return process.env.DOKU_SETTLEMENT_MODE === 'SUB_ACCOUNT_V2'
    ? 'SUB_ACCOUNT_V2'
    : 'HOLD_RELEASE'
}

export const getCheckoutSummaryFn = createServerFn({ method: 'GET' })
  .validator(z.object({ bookingId: z.string().uuid() }))
  .handler(async ({ data }) => {
    const actor = await requireAuthenticatedUser()
    const settlementMode = getDokuSettlementMode()

    return withTenantContext(
      db,
      { actorRole: 'traveler', userId: actor.userId },
      async (tx) => {
        const bookingRows = await tx
          .select()
          .from(bookings)
          .where(
            and(
              eq(bookings.id, data.bookingId),
              eq(bookings.userId, actor.userId),
            ),
          )
          .limit(1)
        const booking = bookingRows.at(0)
        if (!booking) return null

        const feeConfigs = await tx
          .select()
          .from(paymentFeeConfigs)
          .where(eq(paymentFeeConfigs.isEnabledOnCheckout, true))

        const unredeemedCredits = await tx
          .select()
          .from(itineraryOrders)
          .where(
            and(
              eq(itineraryOrders.userId, actor.userId),
              eq(itineraryOrders.creditStatus, 'UNREDEEMED'),
              eq(itineraryOrders.orderStatus, 'PDF_READY'),
            ),
          )

        const creditCapIdr =
          booking.operatorTier === '1P'
            ? booking.grossTotalIdr
            : computeCreditCap3p({
                platformGrossCommissionIdr: booking.platformCommissionIdr,
                grossTotalIdr: booking.grossTotalIdr,
                feeConfigs: feeConfigs.map((c) => ({
                  methodCode: c.methodCode,
                  isEnabledOnCheckout: c.isEnabledOnCheckout,
                  isRateConfirmed: c.isRateConfirmed,
                  mdrPctBps: c.mdrPctBps,
                  fixedFeeIdr: c.fixedFeeIdr,
                  vatOnFeeBps: c.vatOnFeeBps,
                })),
              })

        const allowedChannels = getAllowedDokuChannels(settlementMode)

        const wiseEligible = isEligibleForWise1P({
          operatorTier: booking.operatorTier,
          netPayableIdr: booking.netPayableIdr,
        })

        return {
          booking,
          settlementMode,
          allowedChannels,
          wiseEligible,
          creditEligible:
            booking.grossTotalIdr >= MIN_ITINERARY_CREDIT_THRESHOLD_IDR,
          creditCapIdr,
          unredeemedCredits,
        }
      },
    )
  })

export const initiateDokuCheckoutFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      bookingId: z.string().uuid(),
      applyItineraryOrderId: z.string().uuid().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const actor = await requireAuthenticatedUser()
    return initiateDokuCheckoutCore(
      {
        bookingId: data.bookingId,
        applyItineraryOrderId: data.applyItineraryOrderId,
      },
      actor,
    )
  })

export const initiateWise1pTransferFn = createServerFn({ method: 'POST' })
  .validator(z.object({ bookingId: z.string().uuid() }))
  .handler(async ({ data }) => {
    const actor = await requireAuthenticatedUser()
    return initiateWise1pTransferCore({ bookingId: data.bookingId }, actor)
  })

export const getPaymentStatusFn = createServerFn({ method: 'GET' })
  .validator(z.object({ paymentId: z.string().uuid() }))
  .handler(async ({ data }) => {
    const actor = await requireAuthenticatedUser()
    return withTenantContext(
      db,
      { actorRole: 'traveler', userId: actor.userId },
      async (tx) => {
        const paymentRows = await tx
          .select()
          .from(payments)
          .where(eq(payments.id, data.paymentId))
          .limit(1)
        const payment = paymentRows.at(0)
        if (!payment) return null

        const booking = payment.bookingId
          ? ((
              await tx
                .select()
                .from(bookings)
                .where(
                  and(
                    eq(bookings.id, payment.bookingId),
                    eq(bookings.userId, actor.userId),
                  ),
                )
                .limit(1)
            )[0] ?? null)
          : null

        return { payment, booking }
      },
    )
  })
