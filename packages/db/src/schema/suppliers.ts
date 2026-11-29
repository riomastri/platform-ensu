import { sql } from 'drizzle-orm'
import { boolean, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { organization, user } from './auth'
import { kybStatusEnum } from './enums'

export const suppliers = pgTable('suppliers', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  organizationId: text('organization_id')
    .notNull()
    .unique()
    .references(() => organization.id, { onDelete: 'restrict' }),
  displayName: text('display_name').notNull(),
  kybStatus: kybStatusEnum('kyb_status').default('PENDING').notNull(),
  isActive: boolean('is_active').default(false).notNull(),
  isUrgentApproved: boolean('is_urgent_approved').default(false).notNull(),
  bankAccountSettlementId: text('bank_account_settlement_id').notNull(),
  dokuSubAccountProfileId: text('doku_sub_account_profile_id'),
  pksSignedAt: timestamp('pks_signed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
})

export const supplierKybDocs = pgTable('supplier_kyb_docs', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  supplierId: uuid('supplier_id')
    .notNull()
    .references(() => suppliers.id, { onDelete: 'cascade' }),
  docType: text('doc_type').notNull(),
  r2PrivateKey: text('r2_private_key').notNull(),
  insurancePolicyRef: text('insurance_policy_ref'),
  insurerWrittenConfirmedAt: timestamp('insurer_written_confirmed_at', {
    withTimezone: true,
  }),
  verifiedByAdminId: text('verified_by_admin_id').references(() => user.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
})
