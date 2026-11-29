import { describe, expect, it } from 'vitest'
import {
  computeCreditCap3p,
  evaluateWiseMatch,
  getAllowedDokuChannels,
} from '../payments'
import {
  assertBalancedJournal,
  computeTieredRefund,
  evaluateT4LateCancelSettlement,
  UnbalancedJournalError,
} from './index'

describe('finance & payments domain (T3, T4, Wise, Ledger)', () => {
  it('computes T3 credit_cap_3p using Worst-Case MDR Ceiling and fail-safe 0', () => {
    const confirmedConfigs = [
      {
        methodCode: 'QRIS',
        isEnabledOnCheckout: true,
        isRateConfirmed: true,
        mdrPctBps: 70, // 0.7%
        fixedFeeIdr: 0,
        vatOnFeeBps: 1100,
      },
      {
        methodCode: 'INTL_CARD',
        isEnabledOnCheckout: true,
        isRateConfirmed: true,
        mdrPctBps: 350, // 3.5%
        fixedFeeIdr: 2500,
        vatOnFeeBps: 1100,
      },
    ]

    const cap = computeCreditCap3p({
      platformGrossCommissionIdr: 375_000, // 15% of 2.5M
      grossTotalIdr: 2_500_000,
      feeConfigs: confirmedConfigs,
    })
    // Worst-case cost: ceil((2_500_000 * 0.035 + 2500) * 1.11) = ceil(90000 * 1.11) = 99900
    // Cap = 375000 - 99900 = 275100
    expect(cap).toBe(275_100)

    // Fail-safe 0 when any enabled checkout method has isRateConfirmed = false
    const unconfirmedCap = computeCreditCap3p({
      platformGrossCommissionIdr: 375_000,
      grossTotalIdr: 2_500_000,
      feeConfigs: [
        ...confirmedConfigs,
        {
          methodCode: 'EWALLET',
          isEnabledOnCheckout: true,
          isRateConfirmed: false,
          mdrPctBps: 200,
          fixedFeeIdr: 0,
          vatOnFeeBps: 1100,
        },
      ],
    })
    expect(unconfirmedCap).toBe(0)
  })

  it('restricts DOKU channels to CREDIT_CARD + QRIS in SUB_ACCOUNT_V2 mode', () => {
    expect(getAllowedDokuChannels('SUB_ACCOUNT_V2')).toEqual([
      'CREDIT_CARD',
      'QRIS',
    ])
    expect(getAllowedDokuChannels('HOLD_RELEASE')).toContain('VIRTUAL_ACCOUNT')
  })

  it('evaluates Wise exact match vs MANUAL_REVIEW', () => {
    expect(
      evaluateWiseMatch({
        expectedIdr: 22_500_000,
        actualReceivedIdr: 22_500_000,
        expectedRefCode: 'ES-WISE-1001',
        receivedRefCode: 'es-wise-1001',
      }),
    ).toBe('MATCHED')

    expect(
      evaluateWiseMatch({
        expectedIdr: 22_500_000,
        actualReceivedIdr: 22_499_000,
        expectedRefCode: 'ES-WISE-1001',
        receivedRefCode: 'ES-WISE-1001',
      }),
    ).toBe('MANUAL_REVIEW')
  })

  it('computes OP-04 tiered refund on net_payable_idr and credit restoration', () => {
    const full = computeTieredRefund({
      durationDays: 1,
      hoursUntilStart: 80,
      netPayableIdr: 2_290_000,
      hasPdfCreditApplied: true,
      reasonType: 'TRAVELER_CANCEL',
    })
    expect(full).toEqual({
      refundPct: 100,
      refundAmountIdr: 2_290_000,
      creditRestorationAction: 'RESTORE_UNREDEEMED',
    })

    const half = computeTieredRefund({
      durationDays: 3,
      hoursUntilStart: 8 * 24,
      netPayableIdr: 5_000_000,
      hasPdfCreditApplied: true,
      reasonType: 'TRAVELER_CANCEL',
    })
    expect(half).toEqual({
      refundPct: 50,
      refundAmountIdr: 2_500_000,
      creditRestorationAction: 'FORFEITED',
    })
  })

  it('evaluates T4 late-cancel 0% refund 3P settlement and blocks on DISPUTE_HOLD', () => {
    const allowed = evaluateT4LateCancelSettlement({
      operatorTier: '3P',
      settlementStatus: 'HELD',
      refundPct: 0,
      csVerifiedTravelerFault: true,
      grossTotalIdr: 2_000_000,
      commissionRateBps: 1500,
    })
    expect(allowed).toEqual({
      allowed: true,
      supplierPayableIdr: 1_700_000,
      platformCommissionIdr: 300_000,
    })

    const blocked = evaluateT4LateCancelSettlement({
      operatorTier: '3P',
      settlementStatus: 'DISPUTE_HOLD',
      refundPct: 0,
      csVerifiedTravelerFault: true,
      grossTotalIdr: 2_000_000,
      commissionRateBps: 1500,
    })
    expect(blocked.allowed).toBe(false)
  })

  it('enforces balanced double-entry ledger journals', () => {
    expect(
      assertBalancedJournal([
        {
          accountCode: 'CASH_DOKU_CLEARING',
          direction: 'DEBIT',
          amountIdr: 2_000_000,
          idempotencyKey: 'k1',
        },
        {
          accountCode: 'SUPPLIER_PAYABLE',
          direction: 'CREDIT',
          amountIdr: 1_700_000,
          idempotencyKey: 'k2',
        },
        {
          accountCode: 'PLATFORM_COMMISSION_REV',
          direction: 'CREDIT',
          amountIdr: 300_000,
          idempotencyKey: 'k3',
        },
      ]),
    ).toEqual({ totalDebit: 2_000_000, totalCredit: 2_000_000 })

    expect(() =>
      assertBalancedJournal([
        {
          accountCode: 'CASH_DOKU_CLEARING',
          direction: 'DEBIT',
          amountIdr: 2_000_000,
          idempotencyKey: 'k1',
        },
        {
          accountCode: 'SUPPLIER_PAYABLE',
          direction: 'CREDIT',
          amountIdr: 1_700_000,
          idempotencyKey: 'k2',
        },
      ]),
    ).toThrow(UnbalancedJournalError)
  })
})
