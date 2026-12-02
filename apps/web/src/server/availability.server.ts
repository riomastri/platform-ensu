import {
  availabilitySchedules,
  db,
  experiences,
  suppliers,
  withTenantContext,
} from '@encounter/db'
import {
  evaluateSupplierReviewSla,
  type SlaEvaluationResult,
} from '@encounter/domain/booking'
import {
  type DrizzleTx,
  InventoryConflictError,
  resolveRequestedQuantity,
} from '@encounter/domain/inventory'
import {
  evaluateEmergencyFreeze,
  isDestinationBlocked,
} from '@encounter/domain/safety'
import { isSupplierEligibleForListing } from '@encounter/domain/supplier'
import type { CapacityBasis, InventoryMode, OperatorTier } from '@encounter/shared'
import { and, asc, eq, gte, lte, sql } from 'drizzle-orm'

export type CheckProductAvailabilityInput = {
  experienceId: string
  startDate?: string
  endDate?: string
  paxCount?: number
  unitCount?: number
  slotLabel?: string
}

export type CheckProductAvailabilityResult = {
  status: 'AVAILABLE' | 'UNAVAILABLE' | 'REQUIRES_INFO' | 'INELIGIBLE'
  available: boolean
  remainingCapacity: number | null
  capacityBasis?: CapacityBasis
  reason?: string
  missingFields?: string[]
}

export type EvaluatedExperienceCatalogRecord = {
  experienceId: string
  slug: string
  titleEn: string
  status: 'pending_review' | 'active' | 'paused'
  isFrozenSafety: boolean
  isHighRisk: boolean
  operatorTier: OperatorTier
  basePriceIdr: number
  inventoryMode: InventoryMode
  capacityBasis: CapacityBasis
  maxPaxPerUnit: number | null
  minimumAdvanceHours: number
  supportsUrgentSla: boolean
  urgentBookingWindowHours: number | null
  defaultActivityEndTimeWib: string
  communitySharePct: string | null
  customCancelPolicyJson: Record<string, string | number | boolean | null> | null
  policyVersion: number
  supplierId: string
  supplierKybStatus: 'PENDING' | 'APPROVED' | 'SUSPENDED'
  supplierIsActive: boolean
  supplierIsUrgentApproved: boolean
}

export type EvaluateProductAvailabilityDetailedResult = {
  result: CheckProductAvailabilityResult
  record?: EvaluatedExperienceCatalogRecord
  durationDays?: number
  requestedQty?: number
  firstScheduledStartAt?: Date
  lastScheduledEndAt?: Date
  sla?: Extract<SlaEvaluationResult, { allowed: true }>
  resolvedStartDate?: string
  resolvedEndDate?: string
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/

function enumerateIsoDates(startDate: string, endDate: string): string[] | null {
  if (!ISO_DATE_REGEX.test(startDate) || !ISO_DATE_REGEX.test(endDate)) {
    return null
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
    return null
  }
  const dates: string[] = []
  const cursor = new Date(start)
  while (cursor <= end) {
    dates.push(cursor.toISOString().slice(0, 10))
    cursor.setUTCDate(cursor.getUTCDate() + 1)
    if (dates.length > 90) {
      return null
    }
  }
  return dates
}

export async function hasExperienceInsurerConfirmationTx(
  tx: DrizzleTx,
  experienceId: string,
): Promise<boolean> {
  const res = await tx.execute<{ has_confirmation: boolean }>(
    sql`SELECT public.check_experience_insurer_confirmation(${experienceId}::uuid) AS has_confirmation`,
  )
  return Boolean(res.rows.at(0)?.has_confirmation)
}

export async function getActiveHoldsByScheduleTx(
  tx: DrizzleTx,
  experienceId: string,
  scheduleIds: string[],
  now: Date,
): Promise<Map<string, number>> {
  const activeBySchedule = new Map<string, number>()
  if (scheduleIds.length === 0) {
    return activeBySchedule
  }

  const res = await tx.execute<{
    schedule_id: string
    active_qty: number
  }>(
    sql`SELECT schedule_id, active_qty FROM public.get_active_inventory_holds_by_schedule(${experienceId}::uuid, ARRAY[${sql.join(
      scheduleIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )}]::uuid[], ${now.toISOString()}::timestamptz)`,
  )

  for (const row of res.rows) {
    activeBySchedule.set(row.schedule_id, Number(row.active_qty) || 0)
  }
  return activeBySchedule
}

export async function evaluateProductAvailabilityTx(
  tx: DrizzleTx,
  input: CheckProductAvailabilityInput,
  now: Date = new Date(),
): Promise<EvaluateProductAvailabilityDetailedResult> {
  const missingFields: string[] = []
  const trimmedExpId = input.experienceId.trim()
  if (!trimmedExpId) {
    missingFields.push('experienceId')
  }
  const startDate = input.startDate?.trim()
  if (!startDate) {
    missingFields.push('startDate')
  }
  if (
    input.paxCount === undefined ||
    !Number.isInteger(input.paxCount) ||
    input.paxCount < 1
  ) {
    missingFields.push('paxCount')
  }

  if (missingFields.length > 0) {
    return {
      result: {
        status: 'REQUIRES_INFO',
        available: false,
        remainingCapacity: null,
        reason: `MISSING_REQUIRED_FIELDS: ${missingFields.join(', ')}`,
        missingFields,
      },
    }
  }

  const resolvedStartDate = startDate!
  const resolvedEndDate = input.endDate?.trim() || resolvedStartDate
  const paxCount = input.paxCount!
  const slotLabel = input.slotLabel?.trim() || 'default'

  const expectedDates = enumerateIsoDates(resolvedStartDate, resolvedEndDate)
  if (!expectedDates) {
    return {
      result: {
        status: 'REQUIRES_INFO',
        available: false,
        remainingCapacity: null,
        reason: 'INVALID_SERVICE_DATE_RANGE',
        missingFields: ['startDate', 'endDate'],
      },
    }
  }

  if (!UUID_REGEX.test(trimmedExpId)) {
    return {
      result: {
        status: 'UNAVAILABLE',
        available: false,
        remainingCapacity: null,
        reason: 'EXPERIENCE_NOT_FOUND',
      },
    }
  }

  const catalogRows = await tx
    .select({
      experienceId: experiences.id,
      slug: experiences.slug,
      titleEn: experiences.titleEn,
      status: experiences.status,
      isFrozenSafety: experiences.isFrozenSafety,
      isHighRisk: experiences.isHighRisk,
      operatorTier: experiences.operatorTier,
      basePriceIdr: experiences.basePriceIdr,
      inventoryMode: experiences.inventoryMode,
      capacityBasis: experiences.capacityBasis,
      maxPaxPerUnit: experiences.maxPaxPerUnit,
      minimumAdvanceHours: experiences.minimumAdvanceHours,
      supportsUrgentSla: experiences.supportsUrgentSla,
      urgentBookingWindowHours: experiences.urgentBookingWindowHours,
      defaultActivityEndTimeWib: experiences.defaultActivityEndTimeWib,
      communitySharePct: experiences.communitySharePct,
      customCancelPolicyJson: experiences.customCancelPolicyJson,
      policyVersion: experiences.policyVersion,
      supplierId: suppliers.id,
      supplierKybStatus: suppliers.kybStatus,
      supplierIsActive: suppliers.isActive,
      supplierIsUrgentApproved: suppliers.isUrgentApproved,
    })
    .from(experiences)
    .innerJoin(suppliers, eq(experiences.supplierId, suppliers.id))
    .where(eq(experiences.id, trimmedExpId))
    .limit(1)

  const record = catalogRows.at(0)
  if (!record) {
    return {
      result: {
        status: 'UNAVAILABLE',
        available: false,
        remainingCapacity: null,
        reason: 'EXPERIENCE_NOT_FOUND',
      },
    }
  }

  if (isDestinationBlocked(record.slug)) {
    return {
      result: {
        status: 'INELIGIBLE',
        available: false,
        remainingCapacity: null,
        reason: 'DESTINATION_BLOCKED_SAFETY',
      },
      record,
    }
  }

  const freezeCheck = evaluateEmergencyFreeze(record.isFrozenSafety)
  if (!freezeCheck.allowed) {
    return {
      result: {
        status: 'INELIGIBLE',
        available: false,
        remainingCapacity: null,
        reason: 'EMERGENCY_FREEZE_ACTIVE',
      },
      record,
    }
  }

  if (record.status !== 'active') {
    return {
      result: {
        status: 'INELIGIBLE',
        available: false,
        remainingCapacity: null,
        reason: 'EXPERIENCE_NOT_ACTIVE',
      },
      record,
    }
  }

  const hasInsurerWrittenConfirmation = record.isHighRisk
    ? await hasExperienceInsurerConfirmationTx(tx, record.experienceId)
    : true

  const supplierCheck = isSupplierEligibleForListing({
    kybStatus: record.supplierKybStatus,
    isActive: record.supplierIsActive,
    isHighRisk: record.isHighRisk,
    hasInsurerWrittenConfirmation,
  })

  if (!supplierCheck.eligible) {
    return {
      result: {
        status: 'INELIGIBLE',
        available: false,
        remainingCapacity: null,
        reason:
          record.isHighRisk && !hasInsurerWrittenConfirmation
            ? 'HIGH_RISK_INSURER_CONFIRMATION_REQUIRED'
            : 'SUPPLIER_NOT_ELIGIBLE',
      },
      record,
    }
  }

  let requestedQty: number
  try {
    requestedQty = resolveRequestedQuantity({
      inventoryMode: record.inventoryMode,
      capacityBasis: record.capacityBasis,
      paxCount,
      unitCount: input.unitCount,
      maxPaxPerUnit: record.maxPaxPerUnit,
    })
  } catch (error) {
    if (error instanceof InventoryConflictError) {
      return {
        result: {
          status: 'UNAVAILABLE',
          available: false,
          remainingCapacity: null,
          capacityBasis: record.capacityBasis,
          reason: error.message,
        },
        record,
      }
    }
    throw error
  }

  const schedules = await tx
    .select({
      id: availabilitySchedules.id,
      serviceDate: availabilitySchedules.serviceDate,
      totalCapacity: availabilitySchedules.totalCapacity,
      committedCapacity: availabilitySchedules.committedCapacity,
      isBlackout: availabilitySchedules.isBlackout,
      scheduledStartAt: availabilitySchedules.scheduledStartAt,
      scheduledEndAt: availabilitySchedules.scheduledEndAt,
    })
    .from(availabilitySchedules)
    .where(
      and(
        eq(availabilitySchedules.experienceId, record.experienceId),
        eq(availabilitySchedules.slotLabel, slotLabel),
        gte(availabilitySchedules.serviceDate, resolvedStartDate),
        lte(availabilitySchedules.serviceDate, resolvedEndDate),
      ),
    )
    .orderBy(asc(availabilitySchedules.serviceDate))

  if (schedules.length !== expectedDates.length) {
    return {
      result: {
        status: 'UNAVAILABLE',
        available: false,
        remainingCapacity: null,
        capacityBasis: record.capacityBasis,
        reason: 'SCHEDULE_NOT_AVAILABLE',
      },
      record,
      durationDays: expectedDates.length,
      requestedQty,
      resolvedStartDate,
      resolvedEndDate,
    }
  }

  const firstSchedule = schedules.at(0)
  const lastSchedule = schedules.at(-1)
  if (
    !firstSchedule?.scheduledStartAt ||
    Number.isNaN(firstSchedule.scheduledStartAt.getTime())
  ) {
    return {
      result: {
        status: 'UNAVAILABLE',
        available: false,
        remainingCapacity: null,
        capacityBasis: record.capacityBasis,
        reason: 'SCHEDULE_START_TIME_MISSING',
      },
      record,
      durationDays: expectedDates.length,
      requestedQty,
      resolvedStartDate,
      resolvedEndDate,
    }
  }

  // Minimum advance-window validation against actual scheduled start time (separate from SLA tiering)
  const timeToActivityStartHours =
    (firstSchedule.scheduledStartAt.getTime() - now.getTime()) /
    (1000 * 60 * 60)

  if (timeToActivityStartHours < record.minimumAdvanceHours) {
    return {
      result: {
        status: 'UNAVAILABLE',
        available: false,
        remainingCapacity: null,
        capacityBasis: record.capacityBasis,
        reason: 'BELOW_MINIMUM_ADVANCE_NOTICE',
      },
      record,
      durationDays: expectedDates.length,
      requestedQty,
      firstScheduledStartAt: firstSchedule.scheduledStartAt,
      lastScheduledEndAt: lastSchedule?.scheduledEndAt,
      resolvedStartDate,
      resolvedEndDate,
    }
  }

  const sla = evaluateSupplierReviewSla({
    supplierIsUrgentApproved: record.supplierIsUrgentApproved,
    supplierIsActive: record.supplierIsActive,
    supplierKybStatus: record.supplierKybStatus,
    experienceSupportsUrgentSla: record.supportsUrgentSla,
    minimumAdvanceHours: record.minimumAdvanceHours,
    urgentBookingWindowHours: record.urgentBookingWindowHours,
    isFrozenSafety: record.isFrozenSafety,
    timeToActivityStartHours,
  })

  if (!sla.allowed) {
    return {
      result: {
        status: 'UNAVAILABLE',
        available: false,
        remainingCapacity: null,
        capacityBasis: record.capacityBasis,
        reason:
          sla.reason === 'BELOW_MIN_ADVANCE'
            ? 'BELOW_MINIMUM_ADVANCE_NOTICE'
            : 'EMERGENCY_FREEZE_ACTIVE',
      },
      record,
      durationDays: expectedDates.length,
      requestedQty,
      firstScheduledStartAt: firstSchedule.scheduledStartAt,
      lastScheduledEndAt: lastSchedule?.scheduledEndAt,
      resolvedStartDate,
      resolvedEndDate,
    }
  }

  const blackoutSchedule = schedules.find((s) => s.isBlackout)
  if (blackoutSchedule) {
    return {
      result: {
        status: 'UNAVAILABLE',
        available: false,
        remainingCapacity: 0,
        capacityBasis: record.capacityBasis,
        reason: `BLACKOUT_DATE:${blackoutSchedule.serviceDate}`,
      },
      record,
      durationDays: expectedDates.length,
      requestedQty,
      firstScheduledStartAt: firstSchedule.scheduledStartAt,
      lastScheduledEndAt: lastSchedule?.scheduledEndAt,
      sla,
      resolvedStartDate,
      resolvedEndDate,
    }
  }

  const scheduleIds = schedules.map((s) => s.id)
  const activeBySchedule = await getActiveHoldsByScheduleTx(
    tx,
    record.experienceId,
    scheduleIds,
    now,
  )

  let minRemaining = Number.POSITIVE_INFINITY
  for (const schedule of schedules) {
    const activeQty = activeBySchedule.get(schedule.id) ?? 0
    const remaining = Math.max(
      0,
      schedule.totalCapacity - schedule.committedCapacity - activeQty,
    )
    if (remaining < minRemaining) {
      minRemaining = remaining
    }
  }

  if (minRemaining < requestedQty) {
    return {
      result: {
        status: 'UNAVAILABLE',
        available: false,
        remainingCapacity: minRemaining,
        capacityBasis: record.capacityBasis,
        reason: 'INSUFFICIENT_CAPACITY',
      },
      record,
      durationDays: expectedDates.length,
      requestedQty,
      firstScheduledStartAt: firstSchedule.scheduledStartAt,
      lastScheduledEndAt: lastSchedule?.scheduledEndAt,
      sla,
      resolvedStartDate,
      resolvedEndDate,
    }
  }

  return {
    result: {
      status: 'AVAILABLE',
      available: true,
      remainingCapacity: minRemaining,
      capacityBasis: record.capacityBasis,
    },
    record,
    durationDays: expectedDates.length,
    requestedQty,
    firstScheduledStartAt: firstSchedule.scheduledStartAt,
    lastScheduledEndAt: lastSchedule?.scheduledEndAt,
    sla,
    resolvedStartDate,
    resolvedEndDate,
  }
}

export async function checkProductAvailability(
  input: CheckProductAvailabilityInput,
  deps: {
    dbClient?: typeof db
    runWithTenantContext?: typeof withTenantContext
    now?: () => Date
  } = {},
): Promise<CheckProductAvailabilityResult> {
  const dbClient = deps.dbClient ?? db
  const runWithTenantContext = deps.runWithTenantContext ?? withTenantContext
  const now = (deps.now ?? (() => new Date()))()

  const detailed = await runWithTenantContext(
    dbClient,
    { actorRole: 'worker' },
    async (tx) => evaluateProductAvailabilityTx(tx, input, now),
  )

  return detailed.result
}
