import { randomUUID } from 'node:crypto'

import {
  db,
  itineraryOrders,
  itineraryProducts,
  payments,
  withTenantContext,
  type DbClient,
} from '@encounter/db'
import {
  RATE_LIMIT_POLICIES,
  consumePgRateLimitTx,
} from '@encounter/domain/rate-limit'
import {
  DokuCheckoutApiError,
  dokuPaymentGateway,
  type PaymentGatewayPort,
} from '@encounter/integrations/doku'
import { and, eq } from 'drizzle-orm'

import {
  CheckoutEligibilityError,
  buildDokuAttemptGatewayReference,
  classifyDokuCheckoutFailure,
  persistCheckoutResponseCore,
  type DokuCheckoutActor,
} from './doku-checkout.server'

export interface InitiateItineraryDokuCheckoutInput {
  itineraryProductId: string
}

export interface ItineraryDokuCheckoutDeps {
  dbClient?: DbClient
  gateway?: Pick<
    PaymentGatewayPort,
    'createHostedCheckout' | 'queryTransactionStatus'
  >
  skipRateLimit?: boolean
  callbackUrl?: string
}

export function buildItineraryDokuIdempotencyKey(paymentId: string): string {
  return `doku-itin:${paymentId}`
}

export async function compensateDefinitiveItineraryDokuFailureCore(
  input: {
    paymentId: string
    itineraryOrderId: string
  },
  actor: Pick<DokuCheckoutActor, 'userId'>,
  deps?: Pick<ItineraryDokuCheckoutDeps, 'dbClient'>,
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
        payment.itineraryOrderId !== input.itineraryOrderId ||
        payment.paymentReconciliationStatus !== 'PENDING'
      ) {
        return { compensated: false }
      }

      const orderRows = await tx
        .select()
        .from(itineraryOrders)
        .where(
          and(
            eq(itineraryOrders.id, input.itineraryOrderId),
            eq(itineraryOrders.userId, actor.userId),
          ),
        )
        .for('update')
        .limit(1)
      const order = orderRows.at(0)

      if (!order || order.orderStatus !== 'PENDING_PAYMENT') {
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

      return { compensated: true }
    },
  )
}

export async function initiateItineraryDokuCheckoutCore(
  input: InitiateItineraryDokuCheckoutInput,
  actor: DokuCheckoutActor,
  deps?: ItineraryDokuCheckoutDeps,
): Promise<{ orderId: string; paymentId: string; checkoutUrl: string }> {
  const dbClient = deps?.dbClient ?? db
  const gateway = deps?.gateway ?? dokuPaymentGateway

  // Transaction 1: Atomic itinerary order + DOKU payment attempt creation
  const prep = await withTenantContext(
    dbClient,
    { actorRole: 'traveler', userId: actor.userId },
    async (tx) => {
      if (!deps?.skipRateLimit) {
        const rate = await consumePgRateLimitTx(
          tx,
          `itinerary_checkout:${actor.userId}:${input.itineraryProductId}`,
          RATE_LIMIT_POLICIES.checkout_initiation,
        )
        if (!rate.allowed) {
          throw new Error('Too many checkout attempts. Please wait a moment.')
        }
      }

      const prodRows = await tx
        .select()
        .from(itineraryProducts)
        .where(
          and(
            eq(itineraryProducts.id, input.itineraryProductId),
            eq(itineraryProducts.isActive, true),
          ),
        )
        .limit(1)
      const prod = prodRows.at(0)

      if (!prod) {
        throw new CheckoutEligibilityError('Itinerary product not found.')
      }

      if (!Number.isSafeInteger(prod.priceIdr) || prod.priceIdr <= 0) {
        throw new CheckoutEligibilityError('Invalid itinerary product price.')
      }

      const orderId = randomUUID()
      const paymentId = randomUUID()
      const gatewayReference = buildDokuAttemptGatewayReference(paymentId)
      const idempotencyKey = buildItineraryDokuIdempotencyKey(paymentId)

      await tx.insert(itineraryOrders).values({
        id: orderId,
        userId: actor.userId,
        itineraryProductId: prod.id,
        orderStatus: 'PENDING_PAYMENT',
        creditStatus: 'UNREDEEMED',
        pdfVersion: prod.pdfTemplateVersion,
      })

      await tx.insert(payments).values({
        id: paymentId,
        itineraryOrderId: orderId,
        provider: 'doku',
        paymentChannel: 'CARD,QRIS,VA,EWALLET',
        gatewayReference,
        idempotencyKey,
        splitSettlementStatus: 'NOT_APPLICABLE',
        expectedIdr: prod.priceIdr,
        paymentReconciliationStatus: 'PENDING',
        paymentStatus: 'CREATING_SESSION',
      })

      return {
        orderId,
        paymentId,
        gatewayReference,
        idempotencyKey,
        expectedIdr: prod.priceIdr,
      }
    },
  )

  // External DOKU checkout request outside DB transaction
  let checkout: Awaited<ReturnType<PaymentGatewayPort['createHostedCheckout']>>
  try {
    checkout = await gateway.createHostedCheckout({
      orderId: prep.gatewayReference,
      kind: 'itinerary',
      amountIdr: BigInt(prep.expectedIdr),
      allowedChannels: ['CREDIT_CARD', 'QRIS', 'VIRTUAL_ACCOUNT', 'EWALLET'],
      idempotencyKey: prep.idempotencyKey,
      customerName: actor.name ?? undefined,
      customerEmail: actor.email ?? undefined,
      callbackUrl: deps?.callbackUrl,
    })
  } catch (error) {
    const classification = classifyDokuCheckoutFailure(error)

    if (classification === 'DEFINITIVE') {
      await compensateDefinitiveItineraryDokuFailureCore(
        { paymentId: prep.paymentId, itineraryOrderId: prep.orderId },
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
          orderId: prep.orderId,
          paymentId: prep.paymentId,
          checkoutUrl: error.recoveredCheckoutUrl,
        }
      }

      // Verify provider session status; keep PENDING attempt discoverable for webhook.
      try {
        await gateway.queryTransactionStatus(prep.gatewayReference)
      } catch {
        // Non-fatal: keep PENDING attempt discoverable for webhook.
      }
      throw error
    }

    // AMBIGUOUS: preserve PENDING CREATING_SESSION attempt and itinerary order.
    throw error
  }

  // Transaction 2: Persist DOKU checkout URL & expiry safely without regressing webhook state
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
    orderId: prep.orderId,
    paymentId: prep.paymentId,
    checkoutUrl: checkout.checkoutUrl,
  }
}
