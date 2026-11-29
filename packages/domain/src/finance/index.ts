import { ledgerEntries, type DbClient } from '@encounter/db'
import type { OperatorTier, SettlementStatus } from '@encounter/shared'

export type DrizzleTx = Parameters<Parameters<DbClient['transaction']>[0]>[0]

export type LedgerAccountCode =
  | 'CASH_DOKU_CLEARING'
  | 'CASH_WISE_BANK'
  | 'PLATFORM_COMMISSION_REV'
  | 'PLATFORM_1P_GROSS_REV'
  | 'ITINERARY_DIGITAL_REV'
  | 'SUPPLIER_PAYABLE'
  | 'MENTAWAI_COMMUNITY_PAYABLE'
  | 'TRAVELER_REFUND_PAYABLE'
  | 'MDR_EXPENSE'
  | 'PDF_CREDIT_DISCOUNT_EXPENSE'
  | 'WISE_RETURN_FEE_EXPENSE'
  | 'CHARGEBACK_RECEIVABLE'

export interface LedgerPostingInput {
  bookingId?: string | null
  itineraryOrderId?: string | null
  supplierId?: string | null
  accountCode: LedgerAccountCode
  direction: 'DEBIT' | 'CREDIT'
  amountIdr: number
  idempotencyKey: string
  taxWithholdingType?:
    | 'PPH21_NON_EMP'
    | 'PPH23_CORP'
    | 'PPH26_FOREIGN'
    | 'EXEMPT'
  taxWithholdingIdr?: number
}

export class UnbalancedJournalError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnbalancedJournalError'
  }
}

export function assertBalancedJournal(
  entries: readonly LedgerPostingInput[],
): { totalDebit: number; totalCredit: number } {
  if (entries.length < 2) {
    throw new UnbalancedJournalError(
      'Double-entry journal requires at least 2 entries.',
    )
  }

  let totalDebit = 0
  let totalCredit = 0

  for (const entry of entries) {
    if (!Number.isInteger(entry.amountIdr) || entry.amountIdr <= 0) {
      throw new UnbalancedJournalError(
        `Invalid amountIdr ${entry.amountIdr}: must be a positive integer.`,
      )
    }
    if (entry.direction === 'DEBIT') {
      totalDebit += entry.amountIdr
    } else {
      totalCredit += entry.amountIdr
    }
  }

  if (totalDebit !== totalCredit) {
    throw new UnbalancedJournalError(
      `Journal is unbalanced: DEBIT=${totalDebit} !== CREDIT=${totalCredit}.`,
    )
  }

  return { totalDebit, totalCredit }
}

export async function postDoubleEntryJournalTx(
  tx: DrizzleTx,
  journalId: string,
  entries: readonly LedgerPostingInput[],
): Promise<void> {
  assertBalancedJournal(entries)

  await tx
    .insert(ledgerEntries)
    .values(
      entries.map((entry) => ({
        journalId,
        bookingId: entry.bookingId ?? null,
        itineraryOrderId: entry.itineraryOrderId ?? null,
        supplierId: entry.supplierId ?? null,
        accountCode: entry.accountCode,
        direction: entry.direction,
        amountIdr: entry.amountIdr,
        idempotencyKey: entry.idempotencyKey,
        taxWithholdingType: entry.taxWithholdingType ?? 'EXEMPT',
        taxWithholdingIdr: entry.taxWithholdingIdr ?? 0,
      })),
    )
    .onConflictDoNothing({ target: ledgerEntries.idempotencyKey })
}

export interface TieredRefundInput {
  durationDays: number
  hoursUntilStart: number
  netPayableIdr: number
  hasPdfCreditApplied: boolean
  reasonType:
    | 'TRAVELER_CANCEL'
    | 'PROVIDER_CANCEL'
    | 'PROVIDER_NOSHOW'
    | 'SAFETY_OFFICIAL'
}

export interface TieredRefundResult {
  refundPct: 0 | 50 | 100
  refundAmountIdr: number
  creditRestorationAction: 'NONE' | 'RESTORE_UNREDEEMED' | 'FORFEITED'
}

/**
 * Menghitung tier refund OP-04 selalu terhadap `net_payable_idr`.
 * - Harian (`durationDays === 1`): >=72h (100%), 24-72h (50%), <24h (0%)
 * - Multi-hari (`durationDays > 1`): >=14 hari / 336h (100%), 7-14 hari / 168-336h (50%), <7 hari / <168h (0%)
 */
export function computeTieredRefund(
  input: TieredRefundInput,
): TieredRefundResult {
  if (
    input.reasonType === 'PROVIDER_CANCEL' ||
    input.reasonType === 'PROVIDER_NOSHOW' ||
    input.reasonType === 'SAFETY_OFFICIAL'
  ) {
    return {
      refundPct: 100,
      refundAmountIdr: input.netPayableIdr,
      creditRestorationAction: input.hasPdfCreditApplied
        ? 'RESTORE_UNREDEEMED'
        : 'NONE',
    }
  }

  let refundPct: 0 | 50 | 100
  if (input.durationDays <= 1) {
    if (input.hoursUntilStart >= 72) refundPct = 100
    else if (input.hoursUntilStart >= 24) refundPct = 50
    else refundPct = 0
  } else {
    if (input.hoursUntilStart >= 14 * 24) refundPct = 100
    else if (input.hoursUntilStart >= 7 * 24) refundPct = 50
    else refundPct = 0
  }

  const refundAmountIdr = Math.floor((input.netPayableIdr * refundPct) / 100)
  let creditRestorationAction: 'NONE' | 'RESTORE_UNREDEEMED' | 'FORFEITED' =
    'NONE'
  if (input.hasPdfCreditApplied) {
    creditRestorationAction =
      refundPct === 100 ? 'RESTORE_UNREDEEMED' : 'FORFEITED'
  }

  return {
    refundPct,
    refundAmountIdr,
    creditRestorationAction,
  }
}

export function evaluateT4LateCancelSettlement(input: {
  operatorTier: OperatorTier
  settlementStatus: SettlementStatus
  refundPct: 0 | 50 | 100
  csVerifiedTravelerFault: boolean
  grossTotalIdr: number
  commissionRateBps: number
}): {
  allowed: boolean
  reason?: string
  supplierPayableIdr?: number
  platformCommissionIdr?: number
} {
  if (input.operatorTier !== '3P') {
    return { allowed: false, reason: 'T4 applies only to 3P bookings.' }
  }
  if (input.settlementStatus !== 'HELD') {
    return {
      allowed: false,
      reason: `T4 blocked when settlementStatus is ${input.settlementStatus}.`,
    }
  }
  if (!input.csVerifiedTravelerFault || input.refundPct !== 0) {
    return {
      allowed: false,
      reason:
        'T4 requires CS verification of traveler fault and 0% refund tier.',
    }
  }

  const platformCommissionIdr = Math.floor(
    (input.grossTotalIdr * input.commissionRateBps) / 10_000,
  )
  const supplierPayableIdr = input.grossTotalIdr - platformCommissionIdr

  return {
    allowed: true,
    supplierPayableIdr,
    platformCommissionIdr,
  }
}
