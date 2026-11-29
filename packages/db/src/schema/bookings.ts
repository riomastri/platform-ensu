import { sql } from 'drizzle-orm'
import {
  bigint,
  check,
  date,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { user } from './auth'
import { experiences } from './catalog'
import {
  bookingStatusEnum,
  completionSourceEnum,
  operatorTierEnum,
  reviewStatusEnum,
  settlementStatusEnum,
  verificationMethodEnum,
} from './enums'
import { suppliers } from './suppliers'

export const bookings = pgTable('bookings', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  bookingCode: text('booking_code').notNull().unique(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'restrict' }),
  experienceId: uuid('experience_id')
    .notNull()
    .references(() => experiences.id, { onDelete: 'restrict' }),
  supplierId: uuid('supplier_id')
    .notNull()
    .references(() => suppliers.id, { onDelete: 'restrict' }),
  serviceStartDate: date('service_start_date').notNull(),
  serviceEndDate: date('service_end_date').notNull(),
  scheduledEndAt: timestamp('scheduled_end_at', { withTimezone: true }).notNull(),

  // Immutable financial & policy snapshots
  operatorTier: operatorTierEnum('operator_tier').notNull(),
  bookedPaxCount: integer('booked_pax_count').notNull(),
  bookedUnitCount: integer('booked_unit_count').default(1).notNull(),
  unitPriceIdr: bigint('unit_price_idr', { mode: 'number' }).notNull(),
  grossTotalIdr: bigint('gross_total_idr', { mode: 'number' }).notNull(),
  pdfCreditAppliedIdr: bigint('pdf_credit_applied_idr', { mode: 'number' })
    .default(0)
    .notNull(),
  netPayableIdr: bigint('net_payable_idr', { mode: 'number' }).notNull(),
  commissionRateBps: integer('commission_rate_bps').notNull(),
  platformCommissionIdr: bigint('platform_commission_idr', {
    mode: 'number',
  }).notNull(),
  supplierNetIdr: bigint('supplier_net_idr', { mode: 'number' }).notNull(),
  communitySharePct: numeric('community_share_pct', {
    precision: 5,
    scale: 2,
  }),
  communityShareIdr: bigint('community_share_idr', { mode: 'number' })
    .default(0)
    .notNull(),
  assumedMdrCeilingIdr: bigint('assumed_mdr_ceiling_idr', { mode: 'number' })
    .default(0)
    .notNull(),
  affiliateCommissionIdr: bigint('affiliate_commission_idr', { mode: 'number' })
    .default(0)
    .notNull(),
  cancelPolicySnapshotJson: jsonb('cancel_policy_snapshot_json')
    .$type<Record<string, string | number | boolean | null>>()
    .notNull(),
  productPolicyVersion: integer('product_policy_version').notNull(),

  // Operational state & opaque QR verification token
  bookingStatus: bookingStatusEnum('booking_status')
    .default('DRAFT')
    .notNull(),
  settlementStatus: settlementStatusEnum('settlement_status')
    .default('UNPAID')
    .notNull(),
  reviewStatus: reviewStatusEnum('review_status')
    .default('NOT_ELIGIBLE')
    .notNull(),
  webVoucherCode: text('web_voucher_code').unique(),
  webVoucherToken: text('web_voucher_token').unique(),
  experienceCompletedAt: timestamp('experience_completed_at', {
    withTimezone: true,
  }),
  complaintWindowStartsAt: timestamp('complaint_window_starts_at', {
    withTimezone: true,
  }),
  complaintWindowEndsAt: timestamp('complaint_window_ends_at', {
    withTimezone: true,
  }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
})

export const bookingStatusAuditLogs = pgTable(
  'booking_status_audit_logs',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    actorUserId: text('actor_user_id').references(() => user.id, {
      onDelete: 'set null',
    }),
    actorRole: text('actor_role').notNull(),
    fromState: text('from_state').notNull(),
    toState: text('to_state').notNull(),
    completionSource: completionSourceEnum('completion_source'),
    verificationMethod: verificationMethodEnum('verification_method'),
    evidenceReference: text('evidence_reference'),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      'booking_audit_completed_evidence_check',
      sql`(${table.toState} <> 'EXPERIENCE_COMPLETED' OR (${table.completionSource} IS NOT NULL AND ${table.verificationMethod} IS NOT NULL AND ${table.evidenceReference} IS NOT NULL))`,
    ),
  ],
)
