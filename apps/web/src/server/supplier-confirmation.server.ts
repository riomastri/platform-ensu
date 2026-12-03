import { randomUUID } from 'node:crypto'
import {
  bookingStatusAuditLogs,
  bookings,
  db,
  experiences,
  notificationsOutbox,
  suppliers,
  withTenantContext,
} from '@encounter/db'
import {
  InventoryConflictError,
  acquireMultiDayHoldTx,
  resolveRequestedQuantity,
} from '@encounter/domain/inventory'
import {
  evaluateEmergencyFreeze,
  isDestinationBlocked,
} from '@encounter/domain/safety'
import { isSupplierEligibleForListing } from '@encounter/domain/supplier'
import { eq, and } from 'drizzle-orm'

import { enqueueJobInTx } from '#/lib/boss.server'
import { hasExperienceInsurerConfirmationTx } from './availability.server'

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type SupplierConfirmationFailureStatus =
  | 'UNAUTHORIZED'
  | 'INVALID_INPUT'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'INVALID_STATE'
  | 'INELIGIBLE'
  | 'UNAVAILABLE'

export type SupplierConfirmationFailureCode =
  | 'AUTHENTICATION_REQUIRED'
  | 'INVALID_BOOKING_ID'
  | 'INVALID_SUPPLIER_ID'
  | 'BOOKING_NOT_FOUND_OR_UNAUTHORIZED'
  | 'SUPPLIER_MISMATCH'
  | 'BOOKING_NOT_IN_SUPPLIER_REVIEW'
  | 'EXPERIENCE_NOT_FOUND'
  | 'EXPERIENCE_SUPPLIER_MISMATCH'
  | 'DESTINATION_BLOCKED_SAFETY'
  | 'EMERGENCY_FREEZE_ACTIVE'
  | 'EXPERIENCE_NOT_ACTIVE'
  | 'SUPPLIER_NOT_ELIGIBLE'
  | 'HIGH_RISK_INSURER_CONFIRMATION_REQUIRED'
  | 'INVENTORY_CONFLICT'

export class SupplierConfirmationError extends Error {
  readonly status: SupplierConfirmationFailureStatus
  readonly code: SupplierConfirmationFailureCode

  constructor(
    status: SupplierConfirmationFailureStatus,
    code: SupplierConfirmationFailureCode,
    message: string,
  ) {
    super(message)
    this.name = 'SupplierConfirmationError'
    this.status = status
    this.code = code
  }
}

export interface ConfirmSupplierBookingInput {
  bookingId: string
}

export interface SupplierConfirmationCaller {
  userId: string | null
  supplierId: string | null
}

export type ConfirmSupplierBookingResult =
  | {
      ok: true
      bookingStatus: 'AWAITING_PAYMENT'
      paymentExpiresAt: Date
    }
  | {
      ok: false
      status: SupplierConfirmationFailureStatus
      code: SupplierConfirmationFailureCode
      message: string
    }

export interface SupplierConfirmationDeps {
  dbClient?: typeof db
  runWithTenantContext?: typeof withTenantContext
  hasInsurerConfirmation?: typeof hasExperienceInsurerConfirmationTx
  acquireHold?: typeof acquireMultiDayHoldTx
  enqueueJob?: typeof enqueueJobInTx
  now?: () => Date
}

/**
 * Canonical server-side supplier booking confirmation core.
 * Revalidates booking state, supplier ownership, experience/catalog status,
 * safety rules, supplier KYB/active status, and high-risk insurer confirmation
 * inside the authenticated supplier tenant context before atomically acquiring
 * the multi-day inventory hold and transitioning to AWAITING_PAYMENT.
 */
export async function confirmSupplierBookingCore(
  input: ConfirmSupplierBookingInput,
  caller: SupplierConfirmationCaller,
  deps: SupplierConfirmationDeps = {},
): Promise<ConfirmSupplierBookingResult> {
  if (!caller.userId || caller.userId.trim().length === 0) {
    return {
      ok: false,
      status: 'UNAUTHORIZED',
      code: 'AUTHENTICATION_REQUIRED',
      message: 'Authentication is required to confirm a booking.',
    }
  }

  const supplierId = caller.supplierId?.trim() ?? ''
  if (!UUID_REGEX.test(supplierId)) {
    return {
      ok: false,
      status: 'INVALID_INPUT',
      code: 'INVALID_SUPPLIER_ID',
      message: 'Invalid supplier identifier.',
    }
  }

  const bookingId = input.bookingId.trim()
  if (!UUID_REGEX.test(bookingId)) {
    return {
      ok: false,
      status: 'INVALID_INPUT',
      code: 'INVALID_BOOKING_ID',
      message: 'Invalid booking identifier.',
    }
  }

  const dbClient = deps.dbClient ?? db
  const runWithTenantContext = deps.runWithTenantContext ?? withTenantContext
  const hasInsurerConfirmation =
    deps.hasInsurerConfirmation ?? hasExperienceInsurerConfirmationTx
  const acquireHold = deps.acquireHold ?? acquireMultiDayHoldTx
  const enqueueJob = deps.enqueueJob ?? enqueueJobInTx
  const now = (deps.now ?? (() => new Date()))()
  const userId = caller.userId

  try {
    return await runWithTenantContext(
      dbClient,
      { actorRole: 'supplier', userId, supplierId },
      async (tx) => {
        const bookingRows = await tx
          .select()
          .from(bookings)
          .where(
            and(
              eq(bookings.id, bookingId),
              eq(bookings.supplierId, supplierId),
            ),
          )
          .for('update')
          .limit(1)
        const booking = bookingRows.at(0)

        if (!booking) {
          throw new SupplierConfirmationError(
            'NOT_FOUND',
            'BOOKING_NOT_FOUND_OR_UNAUTHORIZED',
            'Booking not found or not authorized for this supplier.',
          )
        }

        if (booking.supplierId !== supplierId) {
          throw new SupplierConfirmationError(
            'FORBIDDEN',
            'SUPPLIER_MISMATCH',
            'Supplier is not authorized to confirm this booking.',
          )
        }

        if (booking.bookingStatus !== 'SUPPLIER_REVIEW') {
          throw new SupplierConfirmationError(
            'INVALID_STATE',
            'BOOKING_NOT_IN_SUPPLIER_REVIEW',
            'Booking is not in SUPPLIER_REVIEW state.',
          )
        }

        const expRows = await tx
          .select({
            id: experiences.id,
            supplierId: experiences.supplierId,
            slug: experiences.slug,
            status: experiences.status,
            isFrozenSafety: experiences.isFrozenSafety,
            isHighRisk: experiences.isHighRisk,
            inventoryMode: experiences.inventoryMode,
            capacityBasis: experiences.capacityBasis,
            maxPaxPerUnit: experiences.maxPaxPerUnit,
          })
          .from(experiences)
          .where(eq(experiences.id, booking.experienceId))
          .limit(1)
        const exp = expRows.at(0)

        if (!exp) {
          throw new SupplierConfirmationError(
            'INELIGIBLE',
            'EXPERIENCE_NOT_FOUND',
            'Experience not found.',
          )
        }

        if (
          exp.supplierId !== booking.supplierId ||
          exp.supplierId !== supplierId
        ) {
          throw new SupplierConfirmationError(
            'INELIGIBLE',
            'EXPERIENCE_SUPPLIER_MISMATCH',
            'Experience is no longer assigned to this supplier.',
          )
        }

        if (isDestinationBlocked(exp.slug)) {
          throw new SupplierConfirmationError(
            'INELIGIBLE',
            'DESTINATION_BLOCKED_SAFETY',
            'Destination is currently blocked by safety policy.',
          )
        }

        const freezeCheck = evaluateEmergencyFreeze(exp.isFrozenSafety)
        if (!freezeCheck.allowed) {
          throw new SupplierConfirmationError(
            'INELIGIBLE',
            'EMERGENCY_FREEZE_ACTIVE',
            freezeCheck.reason ?? 'Experience is frozen by safety protocol.',
          )
        }

        if (exp.status !== 'active') {
          throw new SupplierConfirmationError(
            'INELIGIBLE',
            'EXPERIENCE_NOT_ACTIVE',
            'Experience is not currently active for confirmation.',
          )
        }

        const supplierRows = await tx
          .select({
            id: suppliers.id,
            kybStatus: suppliers.kybStatus,
            isActive: suppliers.isActive,
          })
          .from(suppliers)
          .where(eq(suppliers.id, booking.supplierId))
          .limit(1)
        const supplier = supplierRows.at(0)

        if (!supplier) {
          throw new SupplierConfirmationError(
            'INELIGIBLE',
            'SUPPLIER_NOT_ELIGIBLE',
            'Supplier is not currently eligible to confirm bookings.',
          )
        }

        const hasInsurerWrittenConfirmation = exp.isHighRisk
          ? await hasInsurerConfirmation(tx, exp.id)
          : true

        const supplierCheck = isSupplierEligibleForListing({
          kybStatus: supplier.kybStatus,
          isActive: supplier.isActive,
          isHighRisk: exp.isHighRisk,
          hasInsurerWrittenConfirmation,
        })

        if (!supplierCheck.eligible) {
          if (supplier.kybStatus !== 'APPROVED' || !supplier.isActive) {
            throw new SupplierConfirmationError(
              'INELIGIBLE',
              'SUPPLIER_NOT_ELIGIBLE',
              'Supplier KYB must be APPROVED and active.',
            )
          }
          throw new SupplierConfirmationError(
            'INELIGIBLE',
            'HIGH_RISK_INSURER_CONFIRMATION_REQUIRED',
            'High-risk experience requires written insurer confirmation.',
          )
        }

        const requestedQty = resolveRequestedQuantity({
          inventoryMode: exp.inventoryMode,
          capacityBasis: exp.capacityBasis,
          paxCount: booking.bookedPaxCount,
          unitCount: booking.bookedUnitCount,
          maxPaxPerUnit: exp.maxPaxPerUnit,
        })

        const paymentExpiresAt = new Date(now.getTime() + 6 * 60 * 60 * 1000)

        await acquireHold(tx, {
          bookingId: booking.id,
          experienceId: booking.experienceId,
          serviceStartDate: booking.serviceStartDate,
          serviceEndDate: booking.serviceEndDate,
          requestedQty,
          expiresAt: paymentExpiresAt,
        })

        await tx
          .update(bookings)
          .set({ bookingStatus: 'AWAITING_PAYMENT' })
          .where(eq(bookings.id, booking.id))

        await tx.insert(bookingStatusAuditLogs).values({
          bookingId: booking.id,
          actorUserId: userId,
          actorRole: 'supplier',
          fromState: 'SUPPLIER_REVIEW',
          toState: 'AWAITING_PAYMENT',
          notes: 'Supplier confirmed; 6-hour atomic inventory hold created.',
        })

        const outboxId = randomUUID()
        await tx.insert(notificationsOutbox).values({
          id: outboxId,
          bookingId: booking.id,
          recipientUserId: booking.userId,
          channel: 'email',
          templateCode: 'BOOKING_SUPPLIER_CONFIRMED',
          payloadJson: {
            bookingCode: booking.bookingCode,
            expiresAt: paymentExpiresAt.toISOString(),
          },
        })

        await enqueueJob(
          tx,
          'booking.payment-timeout',
          { bookingId: booking.id },
          {
            singletonKey: `payment-timeout:${booking.id}`,
            startAfter: paymentExpiresAt,
          },
        )
        await enqueueJob(
          tx,
          'notify.dispatch',
          { outboxId },
          {
            singletonKey: `notify:${outboxId}`,
            retryLimit: 5,
            retryBackoff: true,
          },
        )

        return {
          ok: true as const,
          bookingStatus: 'AWAITING_PAYMENT' as const,
          paymentExpiresAt,
        }
      },
    )
  } catch (error) {
    if (error instanceof SupplierConfirmationError) {
      return {
        ok: false,
        status: error.status,
        code: error.code,
        message: error.message,
      }
    }
    if (error instanceof InventoryConflictError) {
      return {
        ok: false,
        status: 'UNAVAILABLE',
        code: 'INVENTORY_CONFLICT',
        message: error.message,
      }
    }
    throw error
  }
}
