import {
  ACTIVE_CAPACITY_BOOKING_STATUSES
  
  
  
  
} from '@encounter/shared'
import type {BookingStatus, CapacityBasis, InventoryMode, OperatorTier} from '@encounter/shared';

export function validateExperienceCapacityBasis(
  inventoryMode: InventoryMode,
  capacityBasis: CapacityBasis,
): boolean {
  if (inventoryMode === 'PER_PAX') return capacityBasis === 'PAX'
  if (inventoryMode === 'PER_UNIT') return capacityBasis === 'UNIT'
  return capacityBasis === 'PAX' || capacityBasis === 'SESSION'
}

export function validateUrgentSlaConfig(
  supportsUrgentSla: boolean,
  minimumAdvanceHours: number,
  urgentBookingWindowHours: number | null,
): boolean {
  if (!supportsUrgentSla) {
    return urgentBookingWindowHours === null
  }
  return (
    urgentBookingWindowHours !== null &&
    urgentBookingWindowHours > minimumAdvanceHours
  )
}

export function canSupplierEditCapacityBasis(
  activeBookingStatuses: readonly BookingStatus[],
): boolean {
  return !activeBookingStatuses.some((status) =>
    ACTIVE_CAPACITY_BOOKING_STATUSES.includes(status),
  )
}

export interface ExperiencePublicInput {
  id: string
  slug: string
  category: string
  operatorTier: OperatorTier
  titleId: string
  titleEn: string
  summaryId: string
  summaryEn: string
  basePriceIdr: number
  inventoryMode: InventoryMode
  capacityBasis: CapacityBasis
  maxPaxPerUnit: number | null
  minimumAdvanceHours: number
  isHighRisk: boolean
  isFrozenSafety: boolean
  internalSupplierNotes?: string | null
  supplierContactPhone?: string | null
  supplierContactEmail?: string | null
}

export function sanitizeExperienceForPublic(exp: ExperiencePublicInput) {
  return {
    id: exp.id,
    slug: exp.slug,
    category: exp.category,
    operatorTier: exp.operatorTier,
    titleId: exp.titleId,
    titleEn: exp.titleEn,
    summaryId: exp.summaryId,
    summaryEn: exp.summaryEn,
    basePriceIdr: exp.basePriceIdr,
    inventoryMode: exp.inventoryMode,
    capacityBasis: exp.capacityBasis,
    maxPaxPerUnit: exp.maxPaxPerUnit,
    minimumAdvanceHours: exp.minimumAdvanceHours,
    isHighRisk: exp.isHighRisk,
    isFrozenSafety: exp.isFrozenSafety,
  }
}
