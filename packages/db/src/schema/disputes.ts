import { sql } from 'drizzle-orm'
import {
  bigint,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { user } from './auth'
import { bookings } from './bookings'
import {
  creditRestorationActionEnum,
  disputeStatusEnum,
  disputeTypeEnum,
  refundReasonTypeEnum,
  refundStatusEnum,
} from './enums'
import { itineraryOrders } from './itineraries'
import { payments } from './payments'

export const refunds = pgTable('refunds', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  bookingId: uuid('booking_id').references(() => bookings.id, {
    onDelete: 'restrict',
  }),
  itineraryOrderId: uuid('itinerary_order_id').references(
    () => itineraryOrders.id,
    { onDelete: 'restrict' },
  ),
  paymentId: uuid('payment_id')
    .notNull()
    .references(() => payments.id, { onDelete: 'restrict' }),
  reasonType: refundReasonTypeEnum('reason_type').notNull(),
  refundBasisIdr: bigint('refund_basis_idr', { mode: 'number' }).notNull(),
  refundAmountIdr: bigint('refund_amount_idr', { mode: 'number' }).notNull(),
  creditRestorationAction: creditRestorationActionEnum(
    'credit_restoration_action',
  )
    .default('NONE')
    .notNull(),
  mdrAbsorbedByPlatformIdr: bigint('mdr_absorbed_by_platform_idr', {
    mode: 'number',
  })
    .default(0)
    .notNull(),
  wiseReturnFeeIdr: bigint('wise_return_fee_idr', { mode: 'number' })
    .default(0)
    .notNull(),
  status: refundStatusEnum('status').default('PENDING').notNull(),
  verifiedByCsId: text('verified_by_cs_id').references(() => user.id, {
    onDelete: 'set null',
  }),
  approvedByAdminId: text('approved_by_admin_id').references(() => user.id, {
    onDelete: 'set null',
  }),
  executedAt: timestamp('executed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
})

export const disputes = pgTable('disputes', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  bookingId: uuid('booking_id')
    .notNull()
    .references(() => bookings.id, { onDelete: 'cascade' }),
  disputeType: disputeTypeEnum('dispute_type').notNull(),
  openedByUserId: text('opened_by_user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'restrict' }),
  status: disputeStatusEnum('status').default('OPEN').notNull(),
  evidenceJson: jsonb('evidence_json')
    .$type<Record<string, string | number | boolean | null>>()
    .notNull(),
  resolutionNotes: text('resolution_notes'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
})
