import { sql } from 'drizzle-orm'
import {
  
  bigint,
  check,
  pgTable,
  text,
  timestamp,
  uuid
} from 'drizzle-orm/pg-core'
import type {AnyPgColumn} from 'drizzle-orm/pg-core';
import { bookings } from './bookings'
import {
  ledgerAccountCodeEnum,
  ledgerDirectionEnum,
  taxWithholdingTypeEnum,
} from './enums'
import { itineraryOrders } from './itineraries'
import { suppliers } from './suppliers'

export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    journalId: uuid('journal_id').notNull(),
    bookingId: uuid('booking_id').references(() => bookings.id, {
      onDelete: 'restrict',
    }),
    itineraryOrderId: uuid('itinerary_order_id').references(
      () => itineraryOrders.id,
      { onDelete: 'restrict' },
    ),
    supplierId: uuid('supplier_id').references(() => suppliers.id, {
      onDelete: 'restrict',
    }),
    accountCode: ledgerAccountCodeEnum('account_code').notNull(),
    direction: ledgerDirectionEnum('direction').notNull(),
    amountIdr: bigint('amount_idr', { mode: 'number' }).notNull(),
    reversalOfEntryId: uuid('reversal_of_entry_id').references(
      (): AnyPgColumn => ledgerEntries.id,
      { onDelete: 'restrict' },
    ),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    taxWithholdingType: taxWithholdingTypeEnum('tax_withholding_type')
      .default('EXEMPT')
      .notNull(),
    taxWithholdingIdr: bigint('tax_withholding_idr', { mode: 'number' })
      .default(0)
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check('ledger_entries_amount_pos', sql`${table.amountIdr} > 0`),
  ],
)
