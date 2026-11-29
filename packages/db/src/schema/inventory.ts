import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  date,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { bookings } from './bookings'
import { experiences } from './catalog'
import { capacityBasisEnum, holdStatusEnum } from './enums'

export const availabilitySchedules = pgTable(
  'availability_schedules',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    experienceId: uuid('experience_id')
      .notNull()
      .references(() => experiences.id, { onDelete: 'cascade' }),
    serviceDate: date('service_date').notNull(),
    slotLabel: text('slot_label').default('default').notNull(),
    capacityBasis: capacityBasisEnum('capacity_basis').notNull(),
    totalCapacity: integer('total_capacity').notNull(),
    committedCapacity: integer('committed_capacity').default(0).notNull(),
    isBlackout: boolean('is_blackout').default(false).notNull(),
    scheduledStartAt: timestamp('scheduled_start_at', {
      withTimezone: true,
    }).notNull(),
    scheduledEndAt: timestamp('scheduled_end_at', {
      withTimezone: true,
    }).notNull(),
  },
  (table) => [
    unique('availability_schedules_exp_date_slot_uidx').on(
      table.experienceId,
      table.serviceDate,
      table.slotLabel,
    ),
    check(
      'availability_schedules_committed_non_neg',
      sql`${table.committedCapacity} >= 0`,
    ),
    check(
      'availability_schedules_total_non_neg',
      sql`${table.totalCapacity} >= 0`,
    ),
  ],
)

export const inventoryHolds = pgTable('inventory_holds', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  bookingId: uuid('booking_id')
    .notNull()
    .unique()
    .references(() => bookings.id, { onDelete: 'cascade' }),
  holdStatus: holdStatusEnum('hold_status').default('ACTIVE').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  releasedAt: timestamp('released_at', { withTimezone: true }),
})

export const inventoryHoldSchedules = pgTable(
  'inventory_hold_schedules',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    holdId: uuid('hold_id')
      .notNull()
      .references(() => inventoryHolds.id, { onDelete: 'cascade' }),
    scheduleId: uuid('schedule_id')
      .notNull()
      .references(() => availabilitySchedules.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull(),
  },
  (table) => [
    unique('inventory_hold_schedules_hold_schedule_uidx').on(
      table.holdId,
      table.scheduleId,
    ),
    check('inventory_hold_schedules_qty_pos', sql`${table.quantity} > 0`),
  ],
)
