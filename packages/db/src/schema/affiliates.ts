import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { user } from './auth'
import { bookings } from './bookings'
import {
  affiliateEntityTypeEnum,
  affiliateSegmentEnum,
  affiliateStatusEnum,
  taxWithholdingTypeEnum,
} from './enums'
import { itineraryOrders } from './itineraries'

export const affiliates = pgTable('affiliates', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  userId: text('user_id')
    .notNull()
    .unique()
    .references(() => user.id, { onDelete: 'restrict' }),
  affiliateCode: text('affiliate_code').notNull().unique(),
  segment: affiliateSegmentEnum('segment').notNull(),
  entityType: affiliateEntityTypeEnum('entity_type').notNull(),
  taxIdNumberEnc: text('tax_id_number_enc'),
  hasNpwp: boolean('has_npwp').default(false).notNull(),
  hasTaxTreatyDoc: boolean('has_tax_treaty_doc').default(false).notNull(),
  payoutChannel: text('payout_channel').notNull(),
  payoutAccountEnc: text('payout_account_enc').notNull(),
  status: affiliateStatusEnum('status').default('pending_kyc').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
})

export const affiliateCommissions = pgTable('affiliate_commissions', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  affiliateId: uuid('affiliate_id')
    .notNull()
    .references(() => affiliates.id, { onDelete: 'restrict' }),
  bookingId: uuid('booking_id')
    .unique()
    .references(() => bookings.id, { onDelete: 'restrict' }),
  itineraryOrderId: uuid('itinerary_order_id').references(
    () => itineraryOrders.id,
    { onDelete: 'restrict' },
  ),
  netGbvIdr: bigint('net_gbv_idr', { mode: 'number' }).notNull(),
  commissionRatePct: numeric('commission_rate_pct', {
    precision: 5,
    scale: 2,
  }).notNull(),
  grossCommissionIdr: bigint('gross_commission_idr', {
    mode: 'number',
  }).notNull(),
  withholdingTaxType: taxWithholdingTypeEnum('withholding_tax_type').notNull(),
  withholdingTaxIdr: bigint('withholding_tax_idr', {
    mode: 'number',
  }).notNull(),
  netPayoutIdr: bigint('net_payout_idr', { mode: 'number' }).notNull(),
  status: text('status').default('pending').notNull(),
  eligibleAt: timestamp('eligible_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
})
