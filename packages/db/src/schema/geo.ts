import { sql } from 'drizzle-orm'
import {
  boolean,
  char,
  check,
  customType,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { adminTypeEnum, hubTypeEnum } from './enums'

const geographyPoint = customType<{ data: string; driverData: string }>({
  dataType() {
    return 'geography(Point, 4326)'
  },
})

export const provinces = pgTable(
  'provinces',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    countryCode: char('country_code', { length: 2 }).default('ID').notNull(),
    slug: text('slug').notNull().unique(),
    nameId: text('name_id').notNull(),
    nameEn: text('name_en').notNull(),
    expansionWave: smallint('expansion_wave').notNull(),
    isBookable: boolean('is_bookable').default(false).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      'provinces_expansion_wave_check',
      sql`${table.expansionWave} BETWEEN 1 AND 4`,
    ),
  ],
)

export const regions = pgTable('regions', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  provinceId: uuid('province_id')
    .notNull()
    .references(() => provinces.id, { onDelete: 'restrict' }),
  slug: text('slug').notNull().unique(),
  nameId: text('name_id').notNull(),
  nameEn: text('name_en').notNull(),
  adminType: adminTypeEnum('admin_type').notNull(),
  expansionWave: smallint('expansion_wave').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
})

export const transitHubs = pgTable('transit_hubs', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  provinceId: uuid('province_id')
    .notNull()
    .references(() => provinces.id, { onDelete: 'restrict' }),
  hubType: hubTypeEnum('hub_type').notNull(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  geom: geographyPoint('geom').notNull(),
  weatherZoneId: text('weather_zone_id').notNull(),
  requiresHMinus1: boolean('requires_h_minus_1').default(false).notNull(),
})
