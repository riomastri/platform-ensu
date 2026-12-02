import {
  bookingStatusAuditLogs,
  bookings,
  db,
  notificationsOutbox,
  withTenantContext,
} from '@encounter/db'
import {
  type BookingFinancialSnapshot,
  computeBookingFinancialSnapshot,
  generateBookingCode,
} from '@encounter/domain/booking'
import {
  RATE_LIMIT_POLICIES,
  consumePgRateLimitTx,
} from '@encounter/domain/rate-limit'
import type { CapacityBasis } from '@encounter/shared'

import { enqueueJobInTx } from '#/lib/boss.server'
import { evaluateProductAvailabilityTx } from './availability.server'

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/

export interface CreateBookingRequestInput {
  experienceId: string
  serviceStartDate: string
  serviceEndDate: string
  paxCount: number
  unitCount?: number
  slotLabel?: string
}

export interface BookingRequestCaller {
  userId: string | null
}

export interface CapacityPreflightSummary {
  available: boolean
  remainingCapacity: number | null
  capacityBasis?: CapacityBasis
  reason?: string
}

export type CreateBookingRequestResult =
  | {
      ok: true
      status: 'BOOKING_CREATED'
      bookingId: string
      bookingCode: string
      bookingStatus: 'SUPPLIER_REVIEW'
      durationDays: number
      sla: { tier: 'URGENT_30M' | 'REGULAR_4H'; timeoutMinutes: number }
      capacityPreflight: CapacityPreflightSummary
      financialSnapshot: BookingFinancialSnapshot
    }
  | {
      ok: false
      status:
        | 'AUTH_REQUIRED'
        | 'INVALID_INPUT'
        | 'INELIGIBLE'
        | 'UNAVAILABLE'
        | 'RATE_LIMITED'
        | 'INTERNAL_ERROR'
      reason: string
      message: string
    }

export interface BookingRequestDeps {
  dbClient?: typeof db
  runWithTenantContext?: typeof withTenantContext
  consumeRateLimit?: typeof consumePgRateLimitTx
  enqueueJob?: typeof enqueueJobInTx
  now?: () => Date
}

function isValidIsoDateRange(startDate: string, endDate: string): boolean {
  if (!ISO_DATE_REGEX.test(startDate) || !ISO_DATE_REGEX.test(endDate)) {
    return false
  }
  const start = new Date(`${startDate}T00:00:00Z`)
  const end = new Date(`${endDate}T00:00:00Z`)
  if (
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime()) ||
    start.toISOString().slice(0, 10) !== startDate ||
    end.toISOString().slice(0, 10) !== endDate ||
    end < start
  ) {
    return false
  }
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1
  return days >= 1 && days <= 90
}

function mapFailureMessage(reason: string): string {
  switch (reason) {
    case 'DESTINATION_BLOCKED_SAFETY':
      return 'Booking rejected by safety rule: destination permanently blocked.'
    case 'EMERGENCY_FREEZE_ACTIVE':
      return 'Booking rejected by safety rule: experience is under emergency availability freeze.'
    case 'EXPERIENCE_NOT_ACTIVE':
      return 'Experience is not currently active for booking.'
    case 'SUPPLIER_NOT_ELIGIBLE':
      return 'Supplier is not currently eligible for bookings.'
    case 'HIGH_RISK_INSURER_CONFIRMATION_REQUIRED':
      return 'High-risk experience requires written insurer confirmation.'
    case 'EXPERIENCE_NOT_FOUND':
      return 'Experience not found.'
    case 'SCHEDULE_NOT_AVAILABLE':
    case 'SCHEDULE_START_TIME_MISSING':
      return 'No bookable schedule is available for the requested dates.'
    case 'BELOW_MINIMUM_ADVANCE_NOTICE':
      return 'Booking rejected: requested start time does not meet the minimum advance notice.'
    default:
      if (reason.startsWith('BLACKOUT_DATE:')) {
        return `Selected date is unavailable (${reason.slice('BLACKOUT_DATE:'.length)} is blacked out).`
      }
      return 'Booking request could not be completed for the selected experience and dates.'
  }
}

/**
 * Canonical server-side booking request core (PRD Option B: creates SUPPLIER_REVIEW
 * request with read-only capacity preflight and no inventory hold).
 */
export async function createBookingRequestCore(
  input: CreateBookingRequestInput,
  caller: BookingRequestCaller,
  deps: BookingRequestDeps = {},
): Promise<CreateBookingRequestResult> {
  if (!caller.userId || caller.userId.trim().length === 0) {
    return {
      ok: false,
      status: 'AUTH_REQUIRED',
      reason: 'AUTHENTICATION_REQUIRED',
      message: 'Authentication is required to create a booking request.',
    }
  }

  const experienceId = input.experienceId.trim()
  if (!UUID_REGEX.test(experienceId)) {
    return {
      ok: false,
      status: 'INVALID_INPUT',
      reason: 'INVALID_EXPERIENCE_ID',
      message: 'Invalid experience identifier.',
    }
  }

  const serviceStartDate = input.serviceStartDate.trim()
  const serviceEndDate = input.serviceEndDate.trim()
  if (!isValidIsoDateRange(serviceStartDate, serviceEndDate)) {
    return {
      ok: false,
      status: 'INVALID_INPUT',
      reason: 'INVALID_SERVICE_DATE_RANGE',
      message: 'Invalid service date range.',
    }
  }

  const paxCount = input.paxCount
  const unitCount = input.unitCount ?? 1
  if (!Number.isInteger(paxCount) || paxCount < 1 || paxCount > 50) {
    return {
      ok: false,
      status: 'INVALID_INPUT',
      reason: 'INVALID_PAX_COUNT',
      message: 'Passenger count must be an integer between 1 and 50.',
    }
  }
  if (!Number.isInteger(unitCount) || unitCount < 1 || unitCount > 20) {
    return {
      ok: false,
      status: 'INVALID_INPUT',
      reason: 'INVALID_UNIT_COUNT',
      message: 'Unit count must be an integer between 1 and 20.',
    }
  }

  const dbClient = deps.dbClient ?? db
  const runWithTenantContext = deps.runWithTenantContext ?? withTenantContext
  const consumeRateLimit = deps.consumeRateLimit ?? consumePgRateLimitTx
  const enqueueJob = deps.enqueueJob ?? enqueueJobInTx
  const now = (deps.now ?? (() => new Date()))()
  const userId = caller.userId

  return runWithTenantContext(
    dbClient,
    { actorRole: 'traveler', userId },
    async (tx) => {
      const rate = await consumeRateLimit(
        tx,
        `booking_request_confirm:${userId}`,
        RATE_LIMIT_POLICIES.booking_request_confirm,
      )
      if (!rate.allowed) {
        return {
          ok: false,
          status: 'RATE_LIMITED',
          reason: 'RATE_LIMIT_EXCEEDED',
          message: 'Rate limit exceeded for booking requests.',
        }
      }

      const evaluated = await evaluateProductAvailabilityTx(
        tx,
        {
          experienceId,
          startDate: serviceStartDate,
          endDate: serviceEndDate,
          paxCount,
          unitCount,
          slotLabel: input.slotLabel,
        },
        now,
      )

      const { result } = evaluated

      if (result.status === 'REQUIRES_INFO') {
        return {
          ok: false,
          status: 'INVALID_INPUT',
          reason: result.reason ?? 'INVALID_INPUT',
          message: 'Invalid booking input.',
        }
      }

      if (result.status === 'INELIGIBLE') {
        const reason = result.reason ?? 'INELIGIBLE'
        return {
          ok: false,
          status: 'INELIGIBLE',
          reason,
          message: mapFailureMessage(reason),
        }
      }

      if (
        result.status === 'UNAVAILABLE' &&
        result.reason !== 'INSUFFICIENT_CAPACITY'
      ) {
        const reason = result.reason ?? 'UNAVAILABLE'
        const isQuantityConflict =
          reason.includes('exceeds unit capacity') ||
          reason.includes('requires capacityBasis') ||
          reason.includes('Invalid capacityBasis') ||
          reason.includes('positive integer')

        return {
          ok: false,
          status: isQuantityConflict ? 'INVALID_INPUT' : 'UNAVAILABLE',
          reason: isQuantityConflict ? 'INVALID_QUANTITY' : reason,
          message: isQuantityConflict ? reason : mapFailureMessage(reason),
        }
      }

      const exp = evaluated.record
      const sla = evaluated.sla
      const durationDays = evaluated.durationDays
      if (!exp || !sla || !durationDays) {
        return {
          ok: false,
          status: 'INTERNAL_ERROR',
          reason: 'BOOKING_EVALUATION_INCOMPLETE',
          message: 'Unable to evaluate booking eligibility.',
        }
      }

      const scheduledEndAt =
        evaluated.lastScheduledEndAt ??
        new Date(`${serviceEndDate}T${exp.defaultActivityEndTimeWib}+07:00`)

      const financialSnapshot = computeBookingFinancialSnapshot({
        operatorTier: exp.operatorTier,
        inventoryMode: exp.inventoryMode,
        unitPriceIdr: exp.basePriceIdr,
        paxCount,
        unitCount,
        durationDays,
        communitySharePct: exp.communitySharePct
          ? Number(exp.communitySharePct)
          : null,
      })

      const insertedBookings = await tx
        .insert(bookings)
        .values({
          bookingCode: generateBookingCode(now),
          userId,
          experienceId: exp.experienceId,
          supplierId: exp.supplierId,
          serviceStartDate,
          serviceEndDate,
          scheduledEndAt,
          operatorTier: exp.operatorTier,
          bookedPaxCount: paxCount,
          bookedUnitCount: unitCount,
          unitPriceIdr: exp.basePriceIdr,
          grossTotalIdr: financialSnapshot.grossTotalIdr,
          pdfCreditAppliedIdr: financialSnapshot.pdfCreditAppliedIdr,
          netPayableIdr: financialSnapshot.netPayableIdr,
          commissionRateBps: financialSnapshot.commissionRateBps,
          platformCommissionIdr: financialSnapshot.platformCommissionIdr,
          supplierNetIdr: financialSnapshot.supplierNetIdr,
          communitySharePct: exp.communitySharePct,
          communityShareIdr: financialSnapshot.communityShareIdr,
          cancelPolicySnapshotJson: exp.customCancelPolicyJson ?? {},
          productPolicyVersion: exp.policyVersion,
          bookingStatus: 'SUPPLIER_REVIEW',
        })
        .returning()

      const booking = insertedBookings.at(0)
      if (!booking) {
        throw new Error('Failed to create booking.')
      }

      await tx.insert(bookingStatusAuditLogs).values({
        bookingId: booking.id,
        actorUserId: userId,
        actorRole: 'traveler',
        fromState: 'BOOKING_REQUESTED',
        toState: 'SUPPLIER_REVIEW',
        notes: `SLA tier ${sla.tier} (${sla.timeoutMinutes}m).`,
      })

      await tx.insert(notificationsOutbox).values({
        bookingId: booking.id,
        recipientUserId: userId,
        channel: 'email',
        templateCode: 'BOOKING_REQUEST_SUBMITTED',
        payloadJson: { bookingCode: booking.bookingCode, slaTier: sla.tier },
      })

      await enqueueJob(
        tx,
        'booking.review-timeout',
        { bookingId: booking.id },
        {
          singletonKey: `review-timeout:${booking.id}`,
          startAfter: new Date(now.getTime() + sla.timeoutMinutes * 60 * 1000),
        },
      )

      return {
        ok: true,
        status: 'BOOKING_CREATED',
        bookingId: booking.id,
        bookingCode: booking.bookingCode,
        bookingStatus: 'SUPPLIER_REVIEW',
        durationDays,
        sla,
        capacityPreflight: {
          available: result.available,
          remainingCapacity: result.remainingCapacity,
          capacityBasis: result.capacityBasis,
          ...(result.reason ? { reason: result.reason } : {}),
        },
        financialSnapshot,
      }
    },
  )
}
