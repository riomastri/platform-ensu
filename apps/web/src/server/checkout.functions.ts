import {
  bookings,
  db,
  itineraryOrders,
  paymentFeeConfigs,
  payments,
  suppliers,
  withTenantContext,
} from '@encounter/db'
import { reserveItineraryCreditTx } from '@encounter/domain/itineraries'
import {
  computeCreditCap3p,
  getAllowedDokuChannels,
} from '@encounter/domain/payments'
import {
  RATE_LIMIT_POLICIES,
  consumePgRateLimitTx,
} from '@encounter/domain/rate-limit'
import { dokuPaymentGateway } from '@encounter/integrations/doku'
import {
  generateWiseReferenceCode,
  isEligibleForWise1P,
} from '@encounter/integrations/wise'
import { MIN_ITINERARY_CREDIT_THRESHOLD_IDR } from '@encounter/shared'
import type { DokuSettlementMode } from '@encounter/shared'
import { createServerFn } from '@tanstack/react-start'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'

import { requireAuthenticatedUser } from './session.server'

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
    const settlementMode = getDokuSettlementMode()

    const prep = await withTenantContext(
      db,
      { actorRole: 'traveler', userId: actor.userId },
      async (tx) => {
        const rate = await consumePgRateLimitTx(
          tx,
          `checkout_initiation:${actor.userId}:${data.bookingId}`,
          RATE_LIMIT_POLICIES.checkout_initiation,
        )
        if (!rate.allowed) {
          throw new Error('Too many checkout attempts. Please wait a moment.')
        }

        const bookingRows = await tx
          .select()
          .from(bookings)
          .where(
            and(
              eq(bookings.id, data.bookingId),
              eq(bookings.userId, actor.userId),
            ),
          )
          .for('update')
          .limit(1)
        const booking = bookingRows.at(0)

        if (!booking || booking.bookingStatus !== 'AWAITING_PAYMENT') {
          throw new Error('Booking is not awaiting payment.')
        }

        let pdfCreditAppliedIdr = booking.pdfCreditAppliedIdr
        if (
          data.applyItineraryOrderId &&
          booking.grossTotalIdr >= MIN_ITINERARY_CREDIT_THRESHOLD_IDR
        ) {
          const feeConfigs = await tx
            .select()
            .from(paymentFeeConfigs)
            .where(eq(paymentFeeConfigs.isEnabledOnCheckout, true))

          const cap =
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

          if (cap > 0) {
            await reserveItineraryCreditTx(tx, {
              orderId: data.applyItineraryOrderId,
              userId: actor.userId,
              bookingId: booking.id,
              grossTotalIdr: booking.grossTotalIdr,
            })
            pdfCreditAppliedIdr = Math.min(210_000, cap)
            await tx
              .update(bookings)
              .set({
                pdfCreditAppliedIdr,
                netPayableIdr: Math.max(
                  0,
                  booking.grossTotalIdr - pdfCreditAppliedIdr,
                ),
              })
              .where(eq(bookings.id, booking.id))
          }
        }

        const supRows = await tx
          .select()
          .from(suppliers)
          .where(eq(suppliers.id, booking.supplierId))
          .limit(1)
        const sup = supRows.at(0)

        const netPayable = Math.max(
          0,
          booking.grossTotalIdr - pdfCreditAppliedIdr,
        )
        const idempotencyKey = `doku-chk:${booking.id}:${netPayable}`

        return {
          booking,
          supplier: sup ?? null,
          netPayable,
          idempotencyKey,
        }
      },
    )

    const allowedChannels = getAllowedDokuChannels(settlementMode)

    const checkout = await dokuPaymentGateway.createHostedCheckout({
      orderId: prep.booking.bookingCode,
      kind: 'booking',
      amountIdr: BigInt(prep.netPayable),
      allowedChannels,
      holdSettlement: settlementMode === 'HOLD_RELEASE',
      subAccountProfileId:
        settlementMode === 'SUB_ACCOUNT_V2'
          ? (prep.supplier?.dokuSubAccountProfileId ?? undefined)
          : undefined,
      splitFixTarget:
        prep.booking.operatorTier === '3P' &&
        prep.supplier?.bankAccountSettlementId
          ? {
              accountId: prep.supplier.bankAccountSettlementId,
              amountIdr: BigInt(prep.booking.supplierNetIdr),
            }
          : undefined,
      idempotencyKey: prep.idempotencyKey,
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
            bookingId: prep.booking.id,
            provider: 'doku',
            paymentChannel: allowedChannels.join(','),
            gatewayReference: checkout.gatewayReference,
            idempotencyKey: prep.idempotencyKey,
            splitSettlementStatus:
              prep.booking.operatorTier === '3P'
                ? 'PENDING_CONFIG'
                : 'NOT_APPLICABLE',
            expectedIdr: prep.netPayable,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'INITIATED',
          })
          .onConflictDoUpdate({
            target: payments.idempotencyKey,
            set: { gatewayReference: checkout.gatewayReference },
          })
          .returning()
      },
    )
    const payment = paymentRows.at(0)

    return {
      paymentId: payment?.id ?? '',
      checkoutUrl: checkout.checkoutUrl,
    }
  })

export const initiateWise1pTransferFn = createServerFn({ method: 'POST' })
  .validator(z.object({ bookingId: z.string().uuid() }))
  .handler(async ({ data }) => {
    const actor = await requireAuthenticatedUser()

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

        if (!booking || booking.bookingStatus !== 'AWAITING_PAYMENT') {
          throw new Error('Booking is not awaiting payment.')
        }

        if (
          !isEligibleForWise1P({
            operatorTier: booking.operatorTier,
            netPayableIdr: booking.netPayableIdr,
          })
        ) {
          throw new Error(
            'Wise transfer is only available for 1P bookings > IDR 15,000,000.',
          )
        }

        const wiseRefCode = generateWiseReferenceCode(booking.bookingCode)
        const idempotencyKey = `wise-init:${booking.id}`

        const paymentRows = await tx
          .insert(payments)
          .values({
            bookingId: booking.id,
            provider: 'wise',
            paymentChannel: 'WISE_IDR_BANK_TRANSFER',
            idempotencyKey,
            wiseRefCode,
            wiseQuoteExpiresAt: new Date(Date.now() + 30 * 60 * 1000),
            expectedIdr: booking.netPayableIdr,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'AWAITING_WISE_TRANSFER',
          })
          .onConflictDoUpdate({
            target: payments.idempotencyKey,
            set: {
              wiseQuoteExpiresAt: new Date(Date.now() + 30 * 60 * 1000),
            },
          })
          .returning()

        return { payment: paymentRows.at(0) }
      },
    )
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
