import type { BookingStatus, DokuSettlementMode } from '@encounter/shared'

export interface PaymentFeeConfigInput {
  methodCode: string
  isEnabledOnCheckout: boolean
  isRateConfirmed: boolean
  mdrPctBps: number
  fixedFeeIdr: number
  vatOnFeeBps: number
}

/**
 * Menghitung biaya gateway terburuk (Worst-Case MDR Ceiling) sesuai aturan T3.
 * Mengembalikan `null` bila ada metode checkout aktif yang tarifnya belum terkonfirmasi (`isRateConfirmed = false`).
 */
export function computeWorstCaseEffectiveGatewayCost(
  configs: readonly PaymentFeeConfigInput[],
  grossTotalIdr: number,
): number | null {
  const enabled = configs.filter((c) => c.isEnabledOnCheckout)
  if (enabled.length === 0) return null

  let worstCost = 0
  for (const cfg of enabled) {
    if (!cfg.isRateConfirmed) {
      return null
    }
    const baseFeeNumer =
      grossTotalIdr * cfg.mdrPctBps + cfg.fixedFeeIdr * 10_000
    const effectiveCost = Math.ceil(
      (baseFeeNumer * (10_000 + cfg.vatOnFeeBps)) / 100_000_000,
    )
    if (effectiveCost > worstCost) {
      worstCost = effectiveCost
    }
  }
  return worstCost
}

/**
 * Menghitung batas kredit Ready-Made Itinerary PDF untuk produk 3P (`credit_cap_3p`, aturan T3).
 * Fail-safe mengembalikan `0` apabila ada metode checkout aktif yang tarifnya belum terkonfirmasi.
 */
export function computeCreditCap3p(input: {
  platformGrossCommissionIdr: number
  grossTotalIdr: number
  feeConfigs: readonly PaymentFeeConfigInput[]
  affiliateCommissionIdr?: number
}): number {
  const worstCaseCost = computeWorstCaseEffectiveGatewayCost(
    input.feeConfigs,
    input.grossTotalIdr,
  )
  if (worstCaseCost === null) {
    return 0
  }
  const affiliateCommission = input.affiliateCommissionIdr ?? 0
  const cap = Math.floor(
    input.platformGrossCommissionIdr - worstCaseCost - affiliateCommission,
  )
  return Math.max(0, cap)
}

export type CheckoutChannel =
  'CREDIT_CARD' | 'QRIS' | 'VIRTUAL_ACCOUNT' | 'EWALLET'

export function getAllowedDokuChannels(
  settlementMode: DokuSettlementMode,
): CheckoutChannel[] {
  if (settlementMode === 'SUB_ACCOUNT_V2') {
    return ['CREDIT_CARD', 'QRIS']
  }
  return ['CREDIT_CARD', 'QRIS', 'VIRTUAL_ACCOUNT', 'EWALLET']
}

export function evaluateWiseMatch(input: {
  expectedIdr: number
  actualReceivedIdr: number
  expectedRefCode: string
  receivedRefCode: string
}): 'MATCHED' | 'MANUAL_REVIEW' {
  const isExactAmount = input.expectedIdr === input.actualReceivedIdr
  const isExactRef =
    input.expectedRefCode.trim().toUpperCase() ===
    input.receivedRefCode.trim().toUpperCase()

  return isExactAmount && isExactRef ? 'MATCHED' : 'MANUAL_REVIEW'
}

export function canAutoReactivateAfterExpired(
  bookingStatus: BookingStatus,
): boolean {
  return bookingStatus !== 'EXPIRED'
}

export * from './booking-payment-finalizer'
export * from './itinerary-order-payment-finalizer'
