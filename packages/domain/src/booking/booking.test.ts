import { describe, expect, it } from 'vitest'
import {
  canSubmitReview,
  computeBookingFinancialSnapshot,
  evaluateSupplierReviewSla,
  generateOpaqueVoucherToken,
  validateCompletionGuard,
} from './index'

describe('booking domain (T1, opaque token, completion guard)', () => {
  it('activates T1 urgent 30m SLA only when all dual conditions are met', () => {
    const urgent = evaluateSupplierReviewSla({
      supplierIsUrgentApproved: true,
      supplierIsActive: true,
      supplierKybStatus: 'APPROVED',
      experienceSupportsUrgentSla: true,
      minimumAdvanceHours: 6,
      urgentBookingWindowHours: 24,
      isFrozenSafety: false,
      timeToActivityStartHours: 12,
    })
    expect(urgent).toEqual({
      allowed: true,
      tier: 'URGENT_30M',
      timeoutMinutes: 30,
    })

    // Outside urgent window -> 4h regular
    const regular = evaluateSupplierReviewSla({
      supplierIsUrgentApproved: true,
      supplierIsActive: true,
      supplierKybStatus: 'APPROVED',
      experienceSupportsUrgentSla: true,
      minimumAdvanceHours: 6,
      urgentBookingWindowHours: 24,
      isFrozenSafety: false,
      timeToActivityStartHours: 48,
    })
    expect(regular).toEqual({
      allowed: true,
      tier: 'REGULAR_4H',
      timeoutMinutes: 240,
    })

    // Below minimum_advance_hours -> closed
    const closed = evaluateSupplierReviewSla({
      supplierIsUrgentApproved: true,
      supplierIsActive: true,
      supplierKybStatus: 'APPROVED',
      experienceSupportsUrgentSla: true,
      minimumAdvanceHours: 6,
      urgentBookingWindowHours: 24,
      isFrozenSafety: false,
      timeToActivityStartHours: 4,
    })
    expect(closed).toEqual({ allowed: false, reason: 'BELOW_MIN_ADVANCE' })
  })

  it('computes 3P daily (15%) vs multi-day (12%) financial snapshot in BIGINT IDR', () => {
    const daily = computeBookingFinancialSnapshot({
      operatorTier: '3P',
      inventoryMode: 'PER_PAX',
      unitPriceIdr: 1_000_000,
      paxCount: 3,
      unitCount: 1,
      durationDays: 1,
      pdfCreditAppliedIdr: 200_000,
    })
    expect(daily.grossTotalIdr).toBe(3_000_000)
    expect(daily.netPayableIdr).toBe(2_800_000)
    expect(daily.commissionRateBps).toBe(1500)
    expect(daily.platformCommissionIdr).toBe(450_000)
    expect(daily.supplierNetIdr).toBe(2_550_000)

    const multiDay = computeBookingFinancialSnapshot({
      operatorTier: '3P',
      inventoryMode: 'PER_UNIT',
      unitPriceIdr: 5_000_000,
      paxCount: 4,
      unitCount: 1,
      durationDays: 3,
    })
    expect(multiDay.commissionRateBps).toBe(1200)
    expect(multiDay.platformCommissionIdr).toBe(600_000)
    expect(multiDay.supplierNetIdr).toBe(4_400_000)
  })

  it('generates opaque CSPRNG voucher tokens (>= 128-bit)', () => {
    const t1 = generateOpaqueVoucherToken()
    const t2 = generateOpaqueVoucherToken()
    expect(t1.length).toBeGreaterThanOrEqual(24)
    expect(t1).not.toBe(t2)
  })

  it('enforces temporal guard and CS/Admin early override on EXPERIENCE_COMPLETED', () => {
    const scheduledEndAt = new Date('2026-12-10T10:00:00Z')
    const beforeEnd = new Date('2026-12-10T08:00:00Z')
    const afterEnd = new Date('2026-12-10T11:00:00Z')

    // Supplier blocked before scheduledEndAt
    expect(
      validateCompletionGuard({
        bookingStatus: 'BOOKING_CONFIRMED',
        settlementStatus: 'HELD',
        experienceCompletedAt: null,
        scheduledEndAt,
        now: beforeEnd,
        actorRole: 'supplier',
        evidenceReference: 'voucher-verified-001',
      }).allowed,
    ).toBe(false)

    // CS allowed with early override + evidence + written reason
    expect(
      validateCompletionGuard({
        bookingStatus: 'BOOKING_CONFIRMED',
        settlementStatus: 'HELD',
        experienceCompletedAt: null,
        scheduledEndAt,
        now: beforeEnd,
        actorRole: 'cs',
        isEarlyEmergencyOverride: true,
        evidenceReference: 'cs-ticket-991',
        overrideReason:
          'Traveler requested early disembarkation at Padang harbor.',
      }).allowed,
    ).toBe(true)

    // Supplier allowed after scheduledEndAt with evidence
    expect(
      validateCompletionGuard({
        bookingStatus: 'BOOKING_CONFIRMED',
        settlementStatus: 'HELD',
        experienceCompletedAt: null,
        scheduledEndAt,
        now: afterEnd,
        actorRole: 'supplier',
        evidenceReference: 'voucher-verified-001',
      }).allowed,
    ).toBe(true)

    // Blocked when DISPUTE_HOLD
    expect(
      validateCompletionGuard({
        bookingStatus: 'BOOKING_CONFIRMED',
        settlementStatus: 'DISPUTE_HOLD',
        experienceCompletedAt: null,
        scheduledEndAt,
        now: afterEnd,
        actorRole: 'admin',
        evidenceReference: 'admin-ev-1',
      }).allowed,
    ).toBe(false)
  })

  it('allows review submission only for EXPERIENCE_COMPLETED/CLOSED and REVIEW_ELIGIBLE', () => {
    expect(canSubmitReview('EXPERIENCE_COMPLETED', 'REVIEW_ELIGIBLE')).toBe(
      true,
    )
    expect(canSubmitReview('CLOSED', 'REVIEW_ELIGIBLE')).toBe(true)
    expect(canSubmitReview('CLOSED', 'REVIEW_SUBMITTED')).toBe(false)
    expect(canSubmitReview('BOOKING_CONFIRMED', 'REVIEW_ELIGIBLE')).toBe(false)
  })
})
