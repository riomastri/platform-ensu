import { z } from 'zod'

// ==========================================
// Domain Enums & Constants
// ==========================================

export const LOCALES = ['id', 'en'] as const
export type Locale = (typeof LOCALES)[number]

export const i18nConfig = {
  defaultLocale: 'en',
  activeLocales: ['en', 'id'] as const,
  prefixDefaultLocale: false,
  prefixNonDefaultLocales: true,
  cookieName: 'ensu_locale',
} as const

export type ActiveLocale = (typeof i18nConfig.activeLocales)[number]

export function isActiveLocale(value: unknown): value is ActiveLocale {
  return (
    typeof value === 'string' &&
    (i18nConfig.activeLocales as readonly string[]).includes(value)
  )
}

export function normalizeLocale(value: unknown): ActiveLocale {
  if (typeof value !== 'string') {
    return i18nConfig.defaultLocale
  }
  const trimmed = value.trim().toLowerCase()
  if (isActiveLocale(trimmed)) {
    return trimmed
  }
  const base = trimmed.split(/[-_]/)[0]
  return isActiveLocale(base) ? base : i18nConfig.defaultLocale
}

export const USER_ROLES = ['traveler', 'cs', 'travel_ops', 'admin'] as const
export type UserRole = (typeof USER_ROLES)[number]

export const OPERATOR_TIERS = ['1P', '3P'] as const
export type OperatorTier = (typeof OPERATOR_TIERS)[number]

export const EXPERIENCE_CATEGORIES = [
  'guided-experience',
  'signature-package',
  'private-transfer',
  'speedboat-charter',
  'nature-adventure',
] as const
export type ExperienceCategory = (typeof EXPERIENCE_CATEGORIES)[number]

export const INVENTORY_MODES = ['PER_PAX', 'PER_UNIT', 'PER_SLOT'] as const
export type InventoryMode = (typeof INVENTORY_MODES)[number]

export const CAPACITY_BASES = ['PAX', 'UNIT', 'SESSION'] as const
export type CapacityBasis = (typeof CAPACITY_BASES)[number]

export const BOOKING_STATUSES = [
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
] as const
export type BookingStatus = (typeof BOOKING_STATUSES)[number]

export const ACTIVE_CAPACITY_BOOKING_STATUSES: readonly BookingStatus[] = [
  'BOOKING_REQUESTED',
  'SUPPLIER_REVIEW',
  'SUPPLIER_CONFIRMED',
  'AWAITING_PAYMENT',
  'PAYMENT_COMPLETED',
  'BOOKING_CONFIRMED',
  'EXPERIENCE_COMPLETED',
]

export const PAYMENT_RECONCILIATION_STATUSES = [
  'PENDING',
  'MATCHED',
  'MANUAL_REVIEW',
  'REJECTED',
] as const
export type PaymentReconciliationStatus =
  (typeof PAYMENT_RECONCILIATION_STATUSES)[number]

export const SETTLEMENT_STATUSES = [
  'UNPAID',
  'HELD',
  'DISPUTE_HOLD',
  'READY_FOR_RELEASE',
  'SETTLEMENT_RELEASED',
  'REFUND_PENDING',
  'REFUNDED',
  'CHARGEBACK_OPEN',
] as const
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number]

export const REVIEW_STATUSES = [
  'NOT_ELIGIBLE',
  'REVIEW_ELIGIBLE',
  'REVIEW_SUBMITTED',
] as const
export type ReviewStatus = (typeof REVIEW_STATUSES)[number]

export const DOKU_SETTLEMENT_MODES = ['HOLD_RELEASE', 'SUB_ACCOUNT_V2'] as const
export type DokuSettlementMode = (typeof DOKU_SETTLEMENT_MODES)[number]

// ==========================================
// Canonical Business & Safety Constants
// ==========================================

export const MIN_ITINERARY_CREDIT_THRESHOLD_IDR = 2_500_000
export const WISE_1P_THRESHOLD_IDR = 15_000_000

export const COMMISSION_RATE_BPS_DAILY_3P = 1500 // 15%
export const COMMISSION_RATE_BPS_MULTIDAY_3P = 1200 // 12%

export const SUPPLIER_REVIEW_REGULAR_MINUTES = 240 // 4 hours
export const SUPPLIER_REVIEW_URGENT_MINUTES = 30 // 30 minutes (T1)
export const AWAITING_PAYMENT_TIMEOUT_MINUTES = 360 // 6 hours strict
export const COMPLAINT_WINDOW_HOURS = 24

export const GUNUNG_MARAPI_BLOCKED_SLUG = 'gunung-marapi'
export const FAMILY_MAX_DRIVE_HOURS_PER_DAY = 4.5
export const PACU_JAWI_DAY_OF_WEEK_WIB = 6 // Saturday (0=Sun..6=Sat)

export const CF_NEURONS_DAILY_QUOTA = 10_000
export const CF_FAILOVER_THRESHOLD_RATIO = 0.8 // 80% -> 8,000 neurons

// ==========================================
// Shared Zod Schemas
// ==========================================

export const localeSchema = z.enum(LOCALES)
export const experienceCategorySchema = z.enum(EXPERIENCE_CATEGORIES)
export const inventoryModeSchema = z.enum(INVENTORY_MODES)
export const capacityBasisSchema = z.enum(CAPACITY_BASES)
export const bookingStatusSchema = z.enum(BOOKING_STATUSES)

export const positiveIdrSchema = z.number().int().positive()
export const nonNegativeIdrSchema = z.number().int().nonnegative()

// ==========================================
// Canonical IDR & Informative Currency Formatters
// ==========================================

const idrFormatter = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  maximumFractionDigits: 0,
})

/**
 * Memformat nilai nominal kanonis Rupiah Indonesia (`BIGINT IDR`) secara konsisten.
 */
export function formatIdr(amountIdr: number | bigint): string {
  const numeric = typeof amountIdr === 'bigint' ? Number(amountIdr) : amountIdr
  return idrFormatter.format(Math.round(numeric))
}

/**
 * Menampilkan estimasi mata uang asing hanya sebagai referensi informasi non-mengikat (`OP-06`, `OP-14`).
 */
export function formatInformativeEstimate(
  amountIdr: number,
  targetCurrency: 'USD' | 'EUR' | 'SGD' | 'MYR',
  rateIdrPerUnit: number,
): string {
  if (rateIdrPerUnit <= 0) {
    throw new Error('rateIdrPerUnit must be positive')
  }
  const converted = amountIdr / rateIdrPerUnit
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: targetCurrency,
    maximumFractionDigits: 2,
  }).format(converted)
}

export * from './canonical-json'
