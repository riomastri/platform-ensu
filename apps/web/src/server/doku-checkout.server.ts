import {
  db,
  withTenantContext,
} from '@encounter/db'
import type { DbClient } from '@encounter/db'
import { ItineraryCreditError } from '@encounter/domain/itineraries'
import { getAllowedDokuChannels } from '@encounter/domain/payments'
import {
  RATE_LIMIT_POLICIES,
  consumePgRateLimitTx,
} from '@encounter/domain/rate-limit'
import {
  DokuCheckoutApiError,
  DokuConfigurationError,
  dokuPaymentGateway,
} from '@encounter/integrations/doku'
import type { PaymentGatewayPort } from '@encounter/integrations/doku'
import type { DokuSettlementMode } from '@encounter/shared'
import { sql } from 'drizzle-orm'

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

/**
 * Minimal DOKU settlement target resolved through the SECURITY DEFINER function
 * public.get_doku_settlement_for_booking(). app_web/app_staff have no direct
 * SELECT privilege on these columns. NEVER return this from a browser-facing
 * server function.
 */
export interface DokuSettlementTarget {
  bankAccountSettlementId: string | null
  dokuSubAccountProfileId: string | null
}

type DokuCheckoutTx = Parameters<Parameters<DbClient['transaction']>[0]>[0]

async function loadDokuSettlementForBookingTx(
  tx: DokuCheckoutTx,
  bookingId: string,
): Promise<DokuSettlementTarget> {
  const result = await tx.execute<{
    bank_account_settlement_id: string | null
    doku_sub_account_profile_id: string | null
  }>(
    sql`SELECT bank_account_settlement_id, doku_sub_account_profile_id FROM public.get_doku_settlement_for_booking(${bookingId}::uuid)`,
  )
  const row = result.rows.at(0)
  if (!row) {
    throw new CheckoutEligibilityError('DOKU settlement target is unavailable.')
  }
  return {
    bankAccountSettlementId: row.bank_account_settlement_id,
    dokuSubAccountProfileId: row.doku_sub_account_profile_id,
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
void isBlockingPayment

function extractPgErrorMessage(error: unknown): string {
  if (typeof error !== 'object' || error === null) return ''
  const maybe = error as { message?: unknown; cause?: { message?: unknown } }
  const causeMsg = typeof maybe.cause?.message === 'string' ? maybe.cause.message : ''
  const msg = typeof maybe.message === 'string' ? maybe.message : ''
  return causeMsg || msg
}

function mapPrepareCheckoutError(error: unknown): never {
  if (isPgUniqueViolation(error)) {
    throw new CheckoutConflictError(
      'Concurrent checkout attempt already exists for this booking.',
    )
  }
  const msg = extractPgErrorMessage(error)
  if (msg.includes('CHECKOUT_ELIGIBILITY:')) {
    throw new CheckoutEligibilityError(
      msg.split('CHECKOUT_ELIGIBILITY:')[1]?.trim() || 'Booking is not awaiting payment.',
    )
  }
  if (msg.includes('CHECKOUT_CONFLICT:')) {
    throw new CheckoutConflictError(
      msg.split('CHECKOUT_CONFLICT:')[1]?.trim() || 'Checkout conflict.',
    )
  }
  if (msg.includes('ITINERARY_CREDIT_ERROR:')) {
    throw new ItineraryCreditError(
      msg.split('ITINERARY_CREDIT_ERROR:')[1]?.trim() || 'Itinerary credit error.',
    )
  }
  throw error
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
      const result = await tx.execute<{ compensated: boolean }>(
        sql`SELECT public.compensate_definitive_doku_failure(${input.paymentId}::uuid, ${input.bookingId}::uuid) AS compensated`,
      )
      return { compensated: Boolean(result.rows.at(0)?.compensated) }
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
  const expiresAtIso = input.checkoutExpiresAt
    ? input.checkoutExpiresAt.toISOString()
    : null

  await withTenantContext(
    dbClient,
    { actorRole: 'traveler', userId: actor.userId },
    async (tx) => {
      await tx.execute(
        sql`SELECT public.persist_doku_checkout_response(${input.paymentId}::uuid, ${input.checkoutUrl}, ${expiresAtIso}::timestamptz)`,
      )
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
        booking: {
          id: string
          operatorTier: '1P' | '3P'
          supplierNetIdr: number
        }
        settlement: DokuSettlementTarget | null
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

        const prepRes = await tx.execute<{
          mode: 'REUSE_URL' | 'CALL_DOKU'
          payment_id: string
          gateway_reference: string | null
          idempotency_key: string | null
          net_payable_idr: string | number | null
          existing_checkout_url: string | null
          checkout_url: string | null
          operator_tier: '1P' | '3P' | null
          supplier_net_idr: string | number | null
        }>(
          sql`SELECT mode, payment_id, gateway_reference, idempotency_key, net_payable_idr, existing_checkout_url, checkout_url, operator_tier, supplier_net_idr
              FROM public.prepare_doku_booking_checkout(
                ${input.bookingId}::uuid,
                ${input.applyItineraryOrderId ?? null}::uuid,
                ${allowedChannels.join(',')},
                ${now.toISOString()}::timestamptz
              )`,
        )

        const row = prepRes.rows.at(0)
        if (!row) {
          throw new CheckoutEligibilityError('Booking is not awaiting payment.')
        }

        if (row.mode === 'REUSE_URL') {
          return {
            mode: 'REUSE_URL' as const,
            paymentId: row.payment_id,
            checkoutUrl: row.checkout_url!,
          }
        }

        const operatorTier = row.operator_tier ?? '1P'
        const needsSettlement =
          settlementMode === 'SUB_ACCOUNT_V2' || operatorTier === '3P'

        return {
          mode: 'CALL_DOKU' as const,
          paymentId: row.payment_id,
          gatewayReference: row.gateway_reference!,
          idempotencyKey: row.idempotency_key!,
          netPayable: Number(row.net_payable_idr ?? 0),
          existingCheckoutUrl: row.existing_checkout_url,
          booking: {
            id: input.bookingId,
            operatorTier,
            supplierNetIdr: Number(row.supplier_net_idr ?? 0),
          },
          settlement: needsSettlement
            ? await loadDokuSettlementForBookingTx(tx, input.bookingId)
            : null,
        }
      },
    )
  } catch (error) {
    mapPrepareCheckoutError(error)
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
          ? (prep.settlement?.dokuSubAccountProfileId ?? undefined)
          : undefined,
      splitFixTarget:
        prep.booking.operatorTier === '3P' &&
        prep.settlement?.bankAccountSettlementId
          ? {
              accountId: prep.settlement.bankAccountSettlementId,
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
