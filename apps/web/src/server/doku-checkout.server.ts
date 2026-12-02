import { randomUUID } from 'node:crypto'

import {
  bookings,
  db,
  itineraryOrders,
  paymentFeeConfigs,
  payments,
  suppliers,
  withTenantContext,
  type DbClient,
} from '@encounter/db'
import { reserveItineraryCreditTx, releaseItineraryCreditTx } from '@encounter/domain/itineraries'
import {
  computeCreditCap3p,
  getAllowedDokuChannels,
} from '@encounter/domain/payments'
import {
  RATE_LIMIT_POLICIES,
  consumePgRateLimitTx,
} from '@encounter/domain/rate-limit'
import {
  DokuCheckoutApiError,
  DokuConfigurationError,
  dokuPaymentGateway,
  type PaymentGatewayPort,
} from '@encounter/integrations/doku'
import { MIN_ITINERARY_CREDIT_THRESHOLD_IDR } from '@encounter/shared'
import type { DokuSettlementMode } from '@encounter/shared'
import { and, eq } from 'drizzle-orm'

export class CheckoutConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CheckoutConflictError'
  }
}

export class CheckoutEligibilityError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CheckoutEligibilityError'
  }
}

export interface InitiateDokuCheckoutInput {
  bookingId: string
  applyItineraryOrderId?: string
}

export interface DokuCheckoutActor {
  userId: string
  name?: string | null
  email?: string | null
}

export interface DokuCheckoutDeps {
  dbClient?: DbClient
  gateway?: Pick<
    PaymentGatewayPort,
    'createHostedCheckout' | 'queryTransactionStatus'
  >
  now?: () => Date
  settlementMode?: DokuSettlementMode
  skipRateLimit?: boolean
  callbackUrl?: string
}

export type DokuFailureClassification =
  | 'DEFINITIVE'
  | 'DUPLICATE_INVOICE'
  | 'AMBIGUOUS'

export function getDokuSettlementMode(): DokuSettlementMode {
  return process.env.DOKU_SETTLEMENT_MODE === 'SUB_ACCOUNT_V2'
    ? 'SUB_ACCOUNT_V2'
    : 'HOLD_RELEASE'
}

/**
 * Derives a stable, collision-resistant DOKU invoice_number from the pre-generated payment UUID.
 * Format: `DOKU-<uuid>` (41 chars, `[A-Z0-9-]`, well within DOKU's 64-char invoice_number limit).
 */
export function buildDokuAttemptGatewayReference(paymentId: string): string {
  return `DOKU-${paymentId}`
}

export function buildDokuAttemptIdempotencyKey(paymentId: string): string {
  return `doku-chk:${paymentId}`
}

function isBlockingPayment(payment: {
  paymentReconciliationStatus: string
  paymentStatus: string
}): boolean {
  return !(
    payment.paymentReconciliationStatus === 'REJECTED' &&
    payment.paymentStatus === 'FAILED'
  )
}

export function classifyDokuCheckoutFailure(
  error: unknown,
): DokuFailureClassification {
  if (error instanceof DokuConfigurationError) {
    return 'DEFINITIVE'
  }

  if (error instanceof DokuCheckoutApiError) {
    if (error.isDuplicateInvoice) {
      return 'DUPLICATE_INVOICE'
    }
    if ([400, 401, 403, 422].includes(error.status)) {
      return 'DEFINITIVE'
    }
    return 'AMBIGUOUS'
  }

  return 'AMBIGUOUS'
}

function isPgUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const maybe = error as { code?: unknown; cause?: { code?: unknown } }
  return maybe.code === '23505' || maybe.cause?.code === '23505'
}

export async function compensateDefinitiveDokuFailureCore(
  input: {
    paymentId: string
    bookingId: string
  },
  actor: Pick<DokuCheckoutActor, 'userId'>,
  deps?: Pick<DokuCheckoutDeps, 'dbClient'>,
): Promise<{ compensated: boolean }> {
  const dbClient = deps?.dbClient ?? db

  return withTenantContext(
    dbClient,
    { actorRole: 'traveler', userId: actor.userId },
    async (tx) => {
      const paymentRows = await tx
        .select()
        .from(payments)
        .where(eq(payments.id, input.paymentId))
        .for('update')
        .limit(1)
      const payment = paymentRows.at(0)

      if (
        !payment ||
        payment.provider !== 'doku' ||
        payment.bookingId !== input.bookingId ||
        payment.paymentReconciliationStatus !== 'PENDING'
      ) {
        return { compensated: false }
      }

      const bookingRows = await tx
        .select()
        .from(bookings)
        .where(
          and(
            eq(bookings.id, input.bookingId),
            eq(bookings.userId, actor.userId),
          ),
        )
        .for('update')
        .limit(1)
      const booking = bookingRows.at(0)

      if (!booking || booking.bookingStatus !== 'AWAITING_PAYMENT') {
        return { compensated: false }
      }

      await tx
        .update(payments)
        .set({
          paymentReconciliationStatus: 'REJECTED',
          paymentStatus: 'FAILED',
        })
        .where(
          and(
            eq(payments.id, payment.id),
            eq(payments.paymentReconciliationStatus, 'PENDING'),
          ),
        )

      const creditRelease = await releaseItineraryCreditTx(tx, booking.id)
      if (creditRelease.released) {
        await tx
          .update(bookings)
          .set({
            pdfCreditAppliedIdr: 0,
            netPayableIdr: booking.grossTotalIdr,
          })
          .where(eq(bookings.id, booking.id))
      }

      return { compensated: true }
    },
  )
}

export async function persistCheckoutResponseCore(
  input: {
    paymentId: string
    checkoutUrl: string
    checkoutExpiresAt?: Date
  },
  actor: Pick<DokuCheckoutActor, 'userId'>,
  deps?: Pick<DokuCheckoutDeps, 'dbClient'>,
): Promise<void> {
  const dbClient = deps?.dbClient ?? db

  await withTenantContext(
    dbClient,
    { actorRole: 'traveler', userId: actor.userId },
    async (tx) => {
      const lockedRows = await tx
        .select()
        .from(payments)
        .where(eq(payments.id, input.paymentId))
        .for('update')
        .limit(1)
      const locked = lockedRows.at(0)
      if (!locked) return

      if (locked.paymentReconciliationStatus === 'PENDING') {
        await tx
          .update(payments)
          .set({
            paymentStatus:
              locked.paymentStatus === 'CREATING_SESSION'
                ? 'INITIATED'
                : locked.paymentStatus,
            checkoutUrl: input.checkoutUrl,
            ...(input.checkoutExpiresAt !== undefined
              ? { checkoutExpiresAt: input.checkoutExpiresAt }
              : {}),
          })
          .where(eq(payments.id, locked.id))
        return
      }

      // If a concurrent webhook already moved the payment to MATCHED/MANUAL_REVIEW/REJECTED,
      // never regress status or reconciliation state; only fill missing harmless checkout metadata.
      if (!locked.checkoutUrl) {
        await tx
          .update(payments)
          .set({
            checkoutUrl: input.checkoutUrl,
            ...(input.checkoutExpiresAt !== undefined &&
            !locked.checkoutExpiresAt
              ? { checkoutExpiresAt: input.checkoutExpiresAt }
              : {}),
          })
          .where(eq(payments.id, locked.id))
      }
    },
  )
}

export async function initiateDokuCheckoutCore(
  input: InitiateDokuCheckoutInput,
  actor: DokuCheckoutActor,
  deps?: DokuCheckoutDeps,
): Promise<{ paymentId: string; checkoutUrl: string }> {
  const dbClient = deps?.dbClient ?? db
  const gateway = deps?.gateway ?? dokuPaymentGateway
  const now = deps?.now ? deps.now() : new Date()
  const settlementMode = deps?.settlementMode ?? getDokuSettlementMode()
  const allowedChannels = getAllowedDokuChannels(settlementMode)

  // Transaction 1: Atomic Payment Attempt Preparation (before external DOKU call)
  let prep:
    | {
        mode: 'REUSE_URL'
        paymentId: string
        checkoutUrl: string
      }
    | {
        mode: 'CALL_DOKU'
        paymentId: string
        gatewayReference: string
        idempotencyKey: string
        netPayable: number
        existingCheckoutUrl: string | null
        booking: typeof bookings.$inferSelect
        supplier: typeof suppliers.$inferSelect | null
      }

  try {
    prep = await withTenantContext(
      dbClient,
      { actorRole: 'traveler', userId: actor.userId },
      async (tx) => {
        if (!deps?.skipRateLimit) {
          const rate = await consumePgRateLimitTx(
            tx,
            `checkout_initiation:${actor.userId}:${input.bookingId}`,
            RATE_LIMIT_POLICIES.checkout_initiation,
          )
          if (!rate.allowed) {
            throw new Error('Too many checkout attempts. Please wait a moment.')
          }
        }

        // Lock existing payment rows FIRST (before booking row) to match
        // finalizeBookingPaymentTx lock order: payments -> bookings -> itinerary_orders.
        let existingPayments = await tx
          .select()
          .from(payments)
          .where(eq(payments.bookingId, input.bookingId))
          .for('update')

        const bookingRows = await tx
          .select()
          .from(bookings)
          .where(
            and(
              eq(bookings.id, input.bookingId),
              eq(bookings.userId, actor.userId),
            ),
          )
          .for('update')
          .limit(1)
        const booking = bookingRows.at(0)

        if (!booking || booking.bookingStatus !== 'AWAITING_PAYMENT') {
          throw new CheckoutEligibilityError(
            'Booking is not awaiting payment.',
          )
        }

        // Recheck payments after acquiring booking lock if none were visible before.
        if (existingPayments.length === 0) {
          existingPayments = await tx
            .select()
            .from(payments)
            .where(eq(payments.bookingId, booking.id))
            .for('update')
        }

        const blockingPayment = existingPayments.find(isBlockingPayment)

        const supRows = await tx
          .select()
          .from(suppliers)
          .where(eq(suppliers.id, booking.supplierId))
          .limit(1)
        const supplier = supRows.at(0) ?? null

        if (blockingPayment) {
          if (blockingPayment.provider !== 'doku') {
            throw new CheckoutConflictError(
              'An active payment with another provider already exists for this booking.',
            )
          }

          if (blockingPayment.paymentReconciliationStatus === 'MATCHED') {
            throw new CheckoutConflictError(
              'Payment for this booking has already been matched.',
            )
          }

          if (blockingPayment.paymentReconciliationStatus === 'MANUAL_REVIEW') {
            throw new CheckoutConflictError(
              'Payment for this booking is under manual review.',
            )
          }

          if (blockingPayment.paymentReconciliationStatus === 'REJECTED') {
            throw new CheckoutConflictError(
              'A previous payment attempt is expired or closed and blocks new checkout.',
            )
          }

          // Existing PENDING DOKU attempt: verify credit parameters match.
          const reservedOrders = await tx
            .select()
            .from(itineraryOrders)
            .where(
              and(
                eq(itineraryOrders.creditedToBookingId, booking.id),
                eq(itineraryOrders.creditStatus, 'RESERVED'),
              ),
            )
            .limit(1)
          const reservedOrder = reservedOrders.at(0)

          if (reservedOrder || booking.pdfCreditAppliedIdr > 0) {
            if (
              !input.applyItineraryOrderId ||
              (reservedOrder &&
                input.applyItineraryOrderId !== reservedOrder.id)
            ) {
              throw new CheckoutConflictError(
                'Existing checkout attempt already has a different itinerary credit applied.',
              )
            }
          } else if (input.applyItineraryOrderId) {
            throw new CheckoutConflictError(
              'Existing checkout attempt was created without itinerary credit.',
            )
          }

          const isUrlExpired =
            blockingPayment.checkoutExpiresAt !== null &&
            blockingPayment.checkoutExpiresAt.getTime() <= now.getTime()

          if (blockingPayment.checkoutUrl && !isUrlExpired) {
            return {
              mode: 'REUSE_URL' as const,
              paymentId: blockingPayment.id,
              checkoutUrl: blockingPayment.checkoutUrl,
            }
          }

          if (!blockingPayment.gatewayReference) {
            throw new CheckoutConflictError(
              'Existing pending DOKU payment is missing gateway reference.',
            )
          }

          return {
            mode: 'CALL_DOKU' as const,
            paymentId: blockingPayment.id,
            gatewayReference: blockingPayment.gatewayReference,
            idempotencyKey: blockingPayment.idempotencyKey,
            netPayable: blockingPayment.expectedIdr,
            existingCheckoutUrl: blockingPayment.checkoutUrl,
            booking,
            supplier,
          }
        }

        // No blocking payment exists: create a brand-new attempt.
        let pdfCreditAppliedIdr = booking.pdfCreditAppliedIdr
        if (
          input.applyItineraryOrderId &&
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
              orderId: input.applyItineraryOrderId,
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

        const netPayable = Math.max(
          0,
          booking.grossTotalIdr - pdfCreditAppliedIdr,
        )
        const paymentId = randomUUID()
        const gatewayReference = buildDokuAttemptGatewayReference(paymentId)
        const idempotencyKey = buildDokuAttemptIdempotencyKey(paymentId)

        await tx.insert(payments).values({
          id: paymentId,
          bookingId: booking.id,
          provider: 'doku',
          paymentChannel: allowedChannels.join(','),
          gatewayReference,
          idempotencyKey,
          splitSettlementStatus:
            booking.operatorTier === '3P' ? 'PENDING_CONFIG' : 'NOT_APPLICABLE',
          expectedIdr: netPayable,
          paymentReconciliationStatus: 'PENDING',
          paymentStatus: 'CREATING_SESSION',
        })

        return {
          mode: 'CALL_DOKU' as const,
          paymentId,
          gatewayReference,
          idempotencyKey,
          netPayable,
          existingCheckoutUrl: null,
          booking,
          supplier,
        }
      },
    )
  } catch (error) {
    if (isPgUniqueViolation(error)) {
      throw new CheckoutConflictError(
        'Concurrent checkout attempt already exists for this booking.',
      )
    }
    throw error
  }

  if (prep.mode === 'REUSE_URL') {
    return {
      paymentId: prep.paymentId,
      checkoutUrl: prep.checkoutUrl,
    }
  }

  // External DOKU call outside DB transaction
  let checkout: Awaited<ReturnType<PaymentGatewayPort['createHostedCheckout']>>
  try {
    checkout = await gateway.createHostedCheckout({
      orderId: prep.gatewayReference,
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
      customerName: actor.name ?? undefined,
      customerEmail: actor.email ?? undefined,
      callbackUrl: deps?.callbackUrl,
    })
  } catch (error) {
    const classification = classifyDokuCheckoutFailure(error)

    if (classification === 'DEFINITIVE') {
      await compensateDefinitiveDokuFailureCore(
        { paymentId: prep.paymentId, bookingId: prep.booking.id },
        { userId: actor.userId },
        { dbClient },
      )
      throw error
    }

    if (classification === 'DUPLICATE_INVOICE') {
      if (
        error instanceof DokuCheckoutApiError &&
        error.recoveredCheckoutUrl
      ) {
        await persistCheckoutResponseCore(
          {
            paymentId: prep.paymentId,
            checkoutUrl: error.recoveredCheckoutUrl,
          },
          { userId: actor.userId },
          { dbClient },
        )
        return {
          paymentId: prep.paymentId,
          checkoutUrl: error.recoveredCheckoutUrl,
        }
      }

      if (prep.existingCheckoutUrl) {
        return {
          paymentId: prep.paymentId,
          checkoutUrl: prep.existingCheckoutUrl,
        }
      }

      // Verify provider session status via queryTransactionStatus; keep PENDING attempt intact.
      try {
        await gateway.queryTransactionStatus(prep.gatewayReference)
      } catch {
        // Non-fatal: keep PENDING attempt discoverable for webhook/worker.
      }
      throw error
    }

    // AMBIGUOUS: preserve PENDING CREATING_SESSION attempt and credit reservation.
    throw error
  }

  // Transaction 2: Persist Provider Checkout Response
  await persistCheckoutResponseCore(
    {
      paymentId: prep.paymentId,
      checkoutUrl: checkout.checkoutUrl,
      checkoutExpiresAt: checkout.checkoutExpiresAt,
    },
    { userId: actor.userId },
    { dbClient },
  )

  return {
    paymentId: prep.paymentId,
    checkoutUrl: checkout.checkoutUrl,
  }
}
