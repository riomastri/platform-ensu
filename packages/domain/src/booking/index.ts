import { randomBytes } from 'node:crypto'
import {
  COMMISSION_RATE_BPS_DAILY_3P,
  COMMISSION_RATE_BPS_MULTIDAY_3P,
  SUPPLIER_REVIEW_REGULAR_MINUTES,
  SUPPLIER_REVIEW_URGENT_MINUTES
  
  
  
  
  
  
} from '@encounter/shared'
import type {BookingStatus, InventoryMode, OperatorTier, ReviewStatus, SettlementStatus, UserRole} from '@encounter/shared';

export interface UrgentSlaInput {
  supplierIsUrgentApproved: boolean
  supplierIsActive: boolean
  supplierKybStatus: 'PENDING' | 'APPROVED' | 'SUSPENDED'
  experienceSupportsUrgentSla: boolean
  minimumAdvanceHours: number
  urgentBookingWindowHours: number | null
  isFrozenSafety: boolean
  timeToActivityStartHours: number
}

export type SlaEvaluationResult =
  | { allowed: false; reason: 'FROZEN_SAFETY' | 'BELOW_MIN_ADVANCE' }
  | { allowed: true; tier: 'URGENT_30M' | 'REGULAR_4H'; timeoutMinutes: number }

/**
 * Evaluasi aturan T1:
 * Timer 30 menit hanya aktif bila seluruh syarat pemasok + produk + jendela waktu terpenuhi.
 */
export function evaluateSupplierReviewSla(
  input: UrgentSlaInput,
): SlaEvaluationResult {
  if (input.isFrozenSafety) {
    return { allowed: false, reason: 'FROZEN_SAFETY' }
  }
  if (input.timeToActivityStartHours < input.minimumAdvanceHours) {
    return { allowed: false, reason: 'BELOW_MIN_ADVANCE' }
  }

  const isUrgent =
    input.supplierIsUrgentApproved &&
    input.supplierIsActive &&
    input.supplierKybStatus === 'APPROVED' &&
    input.experienceSupportsUrgentSla &&
    input.urgentBookingWindowHours !== null &&
    input.urgentBookingWindowHours > input.minimumAdvanceHours &&
    input.timeToActivityStartHours <= input.urgentBookingWindowHours

  if (isUrgent) {
    return {
      allowed: true,
      tier: 'URGENT_30M',
      timeoutMinutes: SUPPLIER_REVIEW_URGENT_MINUTES,
    }
  }

  return {
    allowed: true,
    tier: 'REGULAR_4H',
    timeoutMinutes: SUPPLIER_REVIEW_REGULAR_MINUTES,
  }
}

export interface BookingFinancialInput {
  operatorTier: OperatorTier
  inventoryMode: InventoryMode
  unitPriceIdr: number
  paxCount: number
  unitCount: number
  durationDays: number
  pdfCreditAppliedIdr?: number
  communitySharePct?: number | null
}

export interface BookingFinancialSnapshot {
  grossTotalIdr: number
  pdfCreditAppliedIdr: number
  netPayableIdr: number
  commissionRateBps: number
  platformCommissionIdr: number
  supplierNetIdr: number
  communityShareIdr: number
}

export function computeBookingFinancialSnapshot(
  input: BookingFinancialInput,
): BookingFinancialSnapshot {
  const billableQty =
    input.inventoryMode === 'PER_UNIT' ? input.unitCount : input.paxCount
  const grossTotalIdr = Math.round(input.unitPriceIdr * billableQty)
  const pdfCreditAppliedIdr = Math.min(
    grossTotalIdr,
    Math.max(0, Math.round(input.pdfCreditAppliedIdr ?? 0)),
  )
  const netPayableIdr = grossTotalIdr - pdfCreditAppliedIdr

  if (input.operatorTier === '1P') {
    const communityShareIdr =
      input.communitySharePct && input.communitySharePct > 0
        ? Math.floor((grossTotalIdr * input.communitySharePct) / 100)
        : 0
    return {
      grossTotalIdr,
      pdfCreditAppliedIdr,
      netPayableIdr,
      commissionRateBps: 0,
      platformCommissionIdr: grossTotalIdr,
      supplierNetIdr: 0,
      communityShareIdr,
    }
  }

  const commissionRateBps =
    input.durationDays > 1
      ? COMMISSION_RATE_BPS_MULTIDAY_3P
      : COMMISSION_RATE_BPS_DAILY_3P
  const platformCommissionIdr = Math.floor(
    (grossTotalIdr * commissionRateBps) / 10_000,
  )
  const supplierNetIdr = grossTotalIdr - platformCommissionIdr

  return {
    grossTotalIdr,
    pdfCreditAppliedIdr,
    netPayableIdr,
    commissionRateBps,
    platformCommissionIdr,
    supplierNetIdr,
    communityShareIdr: 0,
  }
}

/**
 * Generates a unique human-readable booking code (`ES-YYYYMMDD-XXXXXX`).
 */
export function generateBookingCode(now: Date = new Date()): string {
  const ymd = now.toISOString().slice(0, 10).replace(/-/g, '')
  const suffix = randomBytes(3).toString('hex').toUpperCase()
  return `ES-${ymd}-${suffix}`
}

/**
 * Token verifikasi opaque >= 128-bit (24 byte = 192-bit) CSPRNG.
 */
export function generateOpaqueVoucherToken(): string {
  return randomBytes(24).toString('base64url')
}

export interface CompletionGuardInput {
  bookingStatus: BookingStatus
  settlementStatus: SettlementStatus
  experienceCompletedAt: Date | null
  scheduledEndAt: Date
  now: Date
  actorRole: UserRole | 'supplier'
  isEarlyEmergencyOverride?: boolean
  evidenceReference?: string | null
  overrideReason?: string | null
}

export function validateCompletionGuard(input: CompletionGuardInput): {
  allowed: boolean
  reason?: string
} {
  if (input.bookingStatus !== 'BOOKING_CONFIRMED') {
    return {
      allowed: false,
      reason: 'Booking must be in BOOKING_CONFIRMED status.',
    }
  }
  if (input.experienceCompletedAt !== null) {
    return {
      allowed: false,
      reason: 'Booking has already been marked as completed.',
    }
  }
  if (
    input.settlementStatus === 'DISPUTE_HOLD' ||
    input.settlementStatus === 'CHARGEBACK_OPEN'
  ) {
    return {
      allowed: false,
      reason: `Cannot complete while settlement is in ${input.settlementStatus}.`,
    }
  }
  if (!input.evidenceReference || input.evidenceReference.trim().length === 0) {
    return {
      allowed: false,
      reason: 'evidence_reference is mandatory for EXPERIENCE_COMPLETED.',
    }
  }

  if (input.now < input.scheduledEndAt) {
    const canOverride =
      input.isEarlyEmergencyOverride === true &&
      (input.actorRole === 'cs' || input.actorRole === 'admin') &&
      Boolean(input.overrideReason?.trim())

    if (!canOverride) {
      return {
        allowed: false,
        reason:
          'Cannot mark completed before scheduled_end_at unless CS/Admin performs an early emergency override with written reason.',
      }
    }
  }

  return { allowed: true }
}

export function canSubmitReview(
  bookingStatus: BookingStatus,
  reviewStatus: ReviewStatus,
): boolean {
  return (
    (bookingStatus === 'EXPERIENCE_COMPLETED' || bookingStatus === 'CLOSED') &&
    reviewStatus === 'REVIEW_ELIGIBLE'
  )
}
