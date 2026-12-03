import { randomUUID } from 'node:crypto'

import {
  bookings,
  db,
  payments,
  withTenantContext,
  type DbClient,
} from '@encounter/db'
import {
  RATE_LIMIT_POLICIES,
  consumePgRateLimitTx,
} from '@encounter/domain/rate-limit'
import {
  generateWiseReferenceCode,
  isEligibleForWise1P,
} from '@encounter/integrations/wise'
import { and, asc, eq } from 'drizzle-orm'

import {
  CheckoutConflictError,
  CheckoutEligibilityError,
} from './doku-checkout.server'

export { CheckoutConflictError, CheckoutEligibilityError }

export interface InitiateWise1pTransferInput {
  bookingId: string
}

export interface WiseCheckoutActor {
  userId: string
}

export interface WiseCheckoutDeps {
  dbClient?: DbClient
  now?: () => Date
  skipRateLimit?: boolean
}

export function buildWiseAttemptIdempotencyKey(paymentId: string): string {
  return `wise-init:${paymentId}`
}

/**
 * Only a definitively failed DOKU attempt releases the booking's payment slot
 * for a new Wise transfer. Wise references have no provider-side cancellation,
 * so any prior Wise payment (even locally marked REJECTED + FAILED) continues
 * blocking new attempts to avoid conflicting transfer instructions.
 */
function isBlockingForWiseInitiation(payment: {
  provider: string
  paymentReconciliationStatus: string
  paymentStatus: string
}): boolean {
  if (
    payment.provider === 'doku' &&
    payment.paymentReconciliationStatus === 'REJECTED' &&
    payment.paymentStatus === 'FAILED'
  ) {
    return false
  }
  return true
}

function isPgUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const maybe = error as { code?: unknown; cause?: { code?: unknown } }
  return maybe.code === '23505' || maybe.cause?.code === '23505'
}

export async function initiateWise1pTransferCore(
  input: InitiateWise1pTransferInput,
  actor: WiseCheckoutActor | null | undefined,
  deps?: WiseCheckoutDeps,
): Promise<{ payment: typeof payments.$inferSelect }> {
  if (!actor?.userId) {
    throw new Error('Unauthorized.')
  }

  const dbClient = deps?.dbClient ?? db
  const now = deps?.now ? deps.now() : new Date()

  try {
    return await withTenantContext(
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
            throw new Error(
              'Too many checkout attempts. Please wait a moment.',
            )
          }
        }

        // Lock existing payment rows FIRST in deterministic order to match
        // finalizeBookingPaymentTx and initiateDokuCheckoutCore lock ordering:
        // payments -> bookings.
        await tx
          .select()
          .from(payments)
          .where(eq(payments.bookingId, input.bookingId))
          .orderBy(asc(payments.id))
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

        if (
          !isEligibleForWise1P({
            operatorTier: booking.operatorTier,
            netPayableIdr: booking.netPayableIdr,
          })
        ) {
          throw new CheckoutEligibilityError(
            'Wise transfer is only available for 1P bookings > IDR 15,000,000.',
          )
        }

        // Non-locking recheck after acquiring booking FOR UPDATE sees any payment
        // committed concurrently while waiting on the booking lock without
        // introducing an inverse bookings -> payments lock dependency.
        const currentPayments = await tx
          .select()
          .from(payments)
          .where(eq(payments.bookingId, booking.id))
          .orderBy(asc(payments.id))

        const blockingPayment = currentPayments.find(isBlockingForWiseInitiation)

        if (blockingPayment) {
          if (blockingPayment.paymentReconciliationStatus === 'MATCHED') {
            throw new CheckoutConflictError(
              'Payment for this booking has already been matched.',
            )
          }

          if (
            blockingPayment.paymentReconciliationStatus === 'MANUAL_REVIEW'
          ) {
            throw new CheckoutConflictError(
              'Payment for this booking is under manual review.',
            )
          }

          if (blockingPayment.paymentReconciliationStatus === 'REJECTED') {
            if (blockingPayment.paymentStatus === 'EXPIRED') {
              throw new CheckoutConflictError(
                'A previous payment attempt is expired and blocks new checkout because late payment may still occur.',
              )
            }
            if (
              blockingPayment.provider === 'wise' &&
              blockingPayment.paymentStatus === 'FAILED'
            ) {
              throw new CheckoutConflictError(
                'A previous Wise payment attempt cannot be retried automatically because its bank transfer reference may still receive a late transfer.',
              )
            }
            throw new CheckoutConflictError(
              'A previous payment attempt is closed and blocks new checkout.',
            )
          }

          if (blockingPayment.provider !== 'wise') {
            throw new CheckoutConflictError(
              'An active DOKU payment attempt already exists for this booking.',
            )
          }

          return { payment: blockingPayment }
        }

        const paymentId = randomUUID()
        const idempotencyKey = buildWiseAttemptIdempotencyKey(paymentId)
        const wiseRefCode = generateWiseReferenceCode(
          booking.bookingCode,
          paymentId,
        )
        const wiseQuoteExpiresAt = new Date(now.getTime() + 30 * 60 * 1000)

        const paymentRows = await tx
          .insert(payments)
          .values({
            id: paymentId,
            bookingId: booking.id,
            provider: 'wise',
            paymentChannel: 'WISE_IDR_BANK_TRANSFER',
            idempotencyKey,
            wiseRefCode,
            wiseQuoteExpiresAt,
            expectedIdr: booking.netPayableIdr,
            paymentReconciliationStatus: 'PENDING',
            paymentStatus: 'AWAITING_WISE_TRANSFER',
          })
          .returning()

        const createdPayment = paymentRows.at(0)
        if (!createdPayment) {
          throw new Error('Failed to persist Wise payment attempt.')
        }

        return { payment: createdPayment }
      },
    )
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      throw new CheckoutConflictError(
        'A payment attempt is already in progress for this booking.',
      )
    }
    throw err
  }
}
