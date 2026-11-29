import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { user } from './auth'
import { bookings } from './bookings'
import { itineraryCreditStatusEnum, itineraryOrderStatusEnum } from './enums'

export const itineraryProducts = pgTable('itinerary_products', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  slug: text('slug').notNull().unique(),
  titleId: text('title_id').notNull(),
  titleEn: text('title_en').notNull(),
  summaryId: text('summary_id').notNull(),
  summaryEn: text('summary_en').notNull(),
  priceIdr: bigint('price_idr', { mode: 'number' }).notNull(),
  minBookingThresholdIdr: bigint('min_booking_threshold_idr', {
    mode: 'number',
  })
    .default(2500000)
    .notNull(),
  pdfTemplateVersion: integer('pdf_template_version').default(1).notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
})

export const itineraryOrders = pgTable('itinerary_orders', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'restrict' }),
  itineraryProductId: uuid('itinerary_product_id')
    .notNull()
    .references(() => itineraryProducts.id, { onDelete: 'restrict' }),
  orderStatus: itineraryOrderStatusEnum('order_status')
    .default('PENDING_PAYMENT')
    .notNull(),
  creditStatus: itineraryCreditStatusEnum('credit_status')
    .default('UNREDEEMED')
    .notNull(),
  creditedToBookingId: uuid('credited_to_booking_id')
    .unique()
    .references(() => bookings.id, { onDelete: 'set null' }),
  pdfR2Key: text('pdf_r2_key'),
  pdfVersion: integer('pdf_version').default(1).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
})
