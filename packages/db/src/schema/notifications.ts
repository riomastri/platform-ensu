import { sql } from 'drizzle-orm'
import {
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { user } from './auth'
import { bookings } from './bookings'
import { notificationChannelEnum, notificationStatusEnum } from './enums'

export const notificationsOutbox = pgTable('notifications_outbox', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  bookingId: uuid('booking_id').references(() => bookings.id, {
    onDelete: 'set null',
  }),
  recipientUserId: text('recipient_user_id').references(() => user.id, {
    onDelete: 'set null',
  }),
  channel: notificationChannelEnum('channel').notNull(),
  templateCode: text('template_code').notNull(),
  payloadJson: jsonb('payload_json')
    .$type<Record<string, string | number | boolean | null>>()
    .notNull(),
  status: notificationStatusEnum('status').default('PENDING').notNull(),
  attempts: integer('attempts').default(0).notNull(),
  lastError: text('last_error'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
  sentAt: timestamp('sent_at', { withTimezone: true }),
})
