import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  char,
  check,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  time,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import {
  capacityBasisEnum,
  experienceCategoryEnum,
  experienceStatusEnum,
  inventoryModeEnum,
  operatorTierEnum,
} from './enums'
import { regions, transitHubs } from './geo'
import { suppliers } from './suppliers'

export const experiences = pgTable(
  'experiences',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    regionId: uuid('region_id')
      .notNull()
      .references(() => regions.id, { onDelete: 'restrict' }),
    transitHubId: uuid('transit_hub_id')
      .notNull()
      .references(() => transitHubs.id, { onDelete: 'restrict' }),
    slug: text('slug').notNull().unique(),
    category: experienceCategoryEnum('category').notNull(),
    titleId: text('title_id').notNull(),
    titleEn: text('title_en').notNull(),
    summaryId: text('summary_id').notNull(),
    summaryEn: text('summary_en').notNull(),
    operatorTier: operatorTierEnum('operator_tier').notNull(),
    baseCurrency: char('base_currency', { length: 3 })
      .default('IDR')
      .notNull(),
    basePriceIdr: bigint('base_price_idr', { mode: 'number' }).notNull(),
    inventoryMode: inventoryModeEnum('inventory_mode').notNull(),
    capacityBasis: capacityBasisEnum('capacity_basis').notNull(),
    maxPaxPerUnit: integer('max_pax_per_unit'),
    minimumAdvanceHours: integer('minimum_advance_hours').notNull(),
    supportsUrgentSla: boolean('supports_urgent_sla').default(false).notNull(),
    urgentBookingWindowHours: integer('urgent_booking_window_hours'),
    isHighRisk: boolean('is_high_risk').default(false).notNull(),
    isFrozenSafety: boolean('is_frozen_safety').default(false).notNull(),
    defaultActivityEndTimeWib: time('default_activity_end_time_wib').notNull(),
    communitySharePct: numeric('community_share_pct', {
      precision: 5,
      scale: 2,
    }),
    customCancelPolicyJson: jsonb('custom_cancel_policy_json').$type<
      Record<string, string | number | boolean | null>
    >(),
    policyVersion: integer('policy_version').default(1).notNull(),
    status: experienceStatusEnum('status').default('pending_review').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      'experiences_capacity_basis_check',
      sql`((${table.inventoryMode} = 'PER_PAX' AND ${table.capacityBasis} = 'PAX') OR (${table.inventoryMode} = 'PER_UNIT' AND ${table.capacityBasis} = 'UNIT') OR (${table.inventoryMode} = 'PER_SLOT' AND ${table.capacityBasis} IN ('PAX', 'SESSION')))`,
    ),
    check(
      'experiences_urgent_sla_check',
      sql`((${table.supportsUrgentSla} = false AND ${table.urgentBookingWindowHours} IS NULL) OR (${table.supportsUrgentSla} = true AND ${table.urgentBookingWindowHours} IS NOT NULL AND ${table.urgentBookingWindowHours} > ${table.minimumAdvanceHours}))`,
    ),
  ],
)
