import { pgEnum } from 'drizzle-orm/pg-core'

export const bookingStatusEnum = pgEnum('booking_status', [
  'DRAFT',
  'BOOKING_REQUESTED',
  'SUPPLIER_REVIEW',
  'SUPPLIER_CONFIRMED',
  'AWAITING_PAYMENT',
  'PAYMENT_COMPLETED',
  'BOOKING_CONFIRMED',
  'EXPERIENCE_COMPLETED',
  'EXPIRED',
  'REJECTED_BY_SUPPLIER',
  'CANCELLED_BY_TRAVELER',
  'CANCELLED_BY_PROVIDER',
  'CANCELLED_SAFETY_OFFICIAL',
  'CLOSED',
])

export const paymentReconciliationStatusEnum = pgEnum(
  'payment_reconciliation_status',
  ['PENDING', 'MATCHED', 'MANUAL_REVIEW', 'REJECTED'],
)

export const settlementStatusEnum = pgEnum('settlement_status', [
  'UNPAID',
  'HELD',
  'DISPUTE_HOLD',
  'READY_FOR_RELEASE',
  'SETTLEMENT_RELEASED',
  'REFUND_PENDING',
  'REFUNDED',
  'CHARGEBACK_OPEN',
])

export const reviewStatusEnum = pgEnum('review_status', [
  'NOT_ELIGIBLE',
  'REVIEW_ELIGIBLE',
  'REVIEW_SUBMITTED',
])

export const kybStatusEnum = pgEnum('kyb_status', [
  'PENDING',
  'APPROVED',
  'SUSPENDED',
])

export const operatorTierEnum = pgEnum('operator_tier', ['1P', '3P'])

export const experienceCategoryEnum = pgEnum('experience_category', [
  'guided-experience',
  'signature-package',
  'private-transfer',
  'speedboat-charter',
  'nature-adventure',
])

export const inventoryModeEnum = pgEnum('inventory_mode', [
  'PER_PAX',
  'PER_UNIT',
  'PER_SLOT',
])

export const capacityBasisEnum = pgEnum('capacity_basis', [
  'PAX',
  'UNIT',
  'SESSION',
])

export const experienceStatusEnum = pgEnum('experience_status', [
  'pending_review',
  'active',
  'paused',
])

export const holdStatusEnum = pgEnum('hold_status', [
  'ACTIVE',
  'COMMITTED',
  'RELEASED',
])

export const paymentProviderEnum = pgEnum('payment_provider', [
  'doku',
  'wise',
  'midtrans_port',
])

export const splitSettlementStatusEnum = pgEnum('split_settlement_status', [
  'NOT_APPLICABLE',
  'PENDING_CONFIG',
  'APPLIED',
  'FALLBACK_DEFAULT_ACCOUNT',
  'RECONCILED',
])

export const ledgerDirectionEnum = pgEnum('ledger_direction', [
  'DEBIT',
  'CREDIT',
])

export const ledgerAccountCodeEnum = pgEnum('ledger_account_code', [
  'CASH_DOKU_CLEARING',
  'CASH_WISE_BANK',
  'PLATFORM_COMMISSION_REV',
  'PLATFORM_1P_GROSS_REV',
  'ITINERARY_DIGITAL_REV',
  'SUPPLIER_PAYABLE',
  'MENTAWAI_COMMUNITY_PAYABLE',
  'TRAVELER_REFUND_PAYABLE',
  'MDR_EXPENSE',
  'PDF_CREDIT_DISCOUNT_EXPENSE',
  'WISE_RETURN_FEE_EXPENSE',
  'CHARGEBACK_RECEIVABLE',
])

export const taxWithholdingTypeEnum = pgEnum('tax_withholding_type', [
  'PPH21_NON_EMP',
  'PPH23_CORP',
  'PPH26_FOREIGN',
  'EXEMPT',
])

export const refundReasonTypeEnum = pgEnum('refund_reason_type', [
  'TRAVELER_CANCEL',
  'PROVIDER_CANCEL',
  'PROVIDER_NOSHOW',
  'SAFETY_OFFICIAL',
  'EXPIRED_LATE_PAYMENT',
])

export const creditRestorationActionEnum = pgEnum('credit_restoration_action', [
  'NONE',
  'RESTORE_UNREDEEMED',
  'FORFEITED',
])

export const refundStatusEnum = pgEnum('refund_status', [
  'PENDING',
  'APPROVED',
  'EXECUTED',
  'FAILED',
])

export const disputeTypeEnum = pgEnum('dispute_type', [
  '24H_COMPLAINT',
  'SAFETY',
  'FRAUD',
  'CHARGEBACK',
])

export const disputeStatusEnum = pgEnum('dispute_status', [
  'OPEN',
  'INVESTIGATING',
  'RESOLVED_TRAVELER',
  'RESOLVED_SUPPLIER',
  'CLOSED',
])

export const itineraryOrderStatusEnum = pgEnum('itinerary_order_status', [
  'PENDING_PAYMENT',
  'PAID',
  'PDF_READY',
  'PDF_FAILED',
  'REFUNDED',
])

export const itineraryCreditStatusEnum = pgEnum('itinerary_credit_status', [
  'UNREDEEMED',
  'RESERVED',
  'REDEEMED',
])

export const notificationChannelEnum = pgEnum('notification_channel', [
  'email',
  'whatsapp',
])

export const notificationStatusEnum = pgEnum('notification_status', [
  'PENDING',
  'SENT',
  'FALLBACK_EMAIL',
  'FAILED',
])

export const aiLocaleEnum = pgEnum('ai_locale', ['id', 'en'])

export const aiMessageRoleEnum = pgEnum('ai_message_role', [
  'user',
  'assistant',
  'tool',
])

export const aiSourceTypeEnum = pgEnum('ai_source_type', [
  'destination',
  'experience',
  'itinerary_product',
  'safety_policy',
])

export const aiEscalationCategoryEnum = pgEnum('ai_escalation_category', [
  'CUSTOM_COMPLEX',
  'SAFETY',
  'DISPUTE',
  'PAYMENT_HELP',
])

export const aiEscalationStatusEnum = pgEnum('ai_escalation_status', [
  'OPEN',
  'IN_PROGRESS',
  'RESOLVED',
])

export const completionSourceEnum = pgEnum('completion_source', [
  'supplier_portal',
  'admin_cs_fallback',
])

export const verificationMethodEnum = pgEnum('verification_method', [
  'voucher_code',
  'traveler_otp',
  'recorded_acknowledgement',
  'admin_evidence',
])

export const hubTypeEnum = pgEnum('hub_type', [
  'airport',
  'ferry_port',
  'harbor',
  'land_hub',
])

export const adminTypeEnum = pgEnum('admin_type', ['kabupaten', 'kota'])

export const affiliateSegmentEnum = pgEnum('affiliate_segment', [
  'hospitality_qr',
  'creator_blogger',
  'b2b_agent',
  'alumni_referral',
])

export const affiliateEntityTypeEnum = pgEnum('affiliate_entity_type', [
  'individual_id',
  'corporate_id',
  'foreign_partner',
])

export const affiliateStatusEnum = pgEnum('affiliate_status', [
  'pending_kyc',
  'active',
  'suspended',
])
