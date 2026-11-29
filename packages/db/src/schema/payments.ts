import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { bookings } from './bookings'
import {
  paymentProviderEnum,
  paymentReconciliationStatusEnum,
  splitSettlementStatusEnum,
} from './enums'
import { itineraryOrders } from './itineraries'

export const paymentFeeConfigs = pgTable('payment_fee_configs', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  methodCode: text('method_code').notNull().unique(),
  displayName: text('display_name').notNull(),
  isEnabledOnCheckout: boolean('is_enabled_on_checkout')
    .default(true)
    .notNull(),
  isRateConfirmed: boolean('is_rate_confirmed').default(false).notNull(),
  mdrPctBps: integer('mdr_pct_bps').notNull(),
  fixedFeeIdr: bigint('fixed_fee_idr', { mode: 'number' }).notNull(),
  vatOnFeeBps: integer('vat_on_fee_bps').default(1100).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
})

export const payments = pgTable(
  'payments',
  {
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
    provider: paymentProviderEnum('provider').notNull(),
    paymentChannel: text('payment_channel').notNull(),
    gatewayReference: text('gateway_reference'),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    dokuRequestId: text('doku_request_id').unique(),
    splitSettlementStatus: splitSettlementStatusEnum('split_settlement_status')
      .default('NOT_APPLICABLE')
      .notNull(),
    wiseRefCode: text('wise_ref_code').unique(),
    wiseQuoteExpiresAt: timestamp('wise_quote_expires_at', {
      withTimezone: true,
    }),
    expectedIdr: bigint('expected_idr', { mode: 'number' }).notNull(),
    actualReceivedIdr: bigint('actual_received_idr', { mode: 'number' }),
    paymentReconciliationStatus: paymentReconciliationStatusEnum(
      'payment_reconciliation_status',
    )
      .default('PENDING')
      .notNull(),
    paymentStatus: text('payment_status').notNull(),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      'payments_target_xor_check',
      sql`((${table.bookingId} IS NOT NULL) <> (${table.itineraryOrderId} IS NOT NULL))`,
    ),
  ],
)
