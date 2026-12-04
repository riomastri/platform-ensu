import {
  availabilitySchedules,
  bookings,
  experiences,
  supplierKybDocs,
  suppliers,
} from '@encounter/db'
import type { DbClient } from '@encounter/db'
import { maskContactDetailsBeforeConfirmed } from '@encounter/domain/supplier'
import { asc, desc, eq, inArray } from 'drizzle-orm'

/**
 * Supplier read/write projections that are returned to browsers.
 *
 * SECURITY: `public.suppliers` holds settlement credentials
 * (`bank_account_settlement_id`, `doku_sub_account_profile_id`). app_web/app_staff have
 * no column privilege on them, and none of these projections may ever select or return
 * them. DOKU checkout reads them only through
 * `public.get_doku_settlement_for_booking(uuid)` (see doku-checkout.server.ts).
 */
export type TenantTx = Parameters<Parameters<DbClient['transaction']>[0]>[0]

export async function loadSupplierDashboardTx(
  tx: TenantTx,
  supplierId: string,
) {
  const supplierRows = await tx
    .select({
      id: suppliers.id,
      displayName: suppliers.displayName,
      kybStatus: suppliers.kybStatus,
      isActive: suppliers.isActive,
      isUrgentApproved: suppliers.isUrgentApproved,
    })
    .from(suppliers)
    .where(eq(suppliers.id, supplierId))
    .limit(1)
  const supplier = supplierRows.at(0)

  const supplierExperiences = await tx
    .select()
    .from(experiences)
    .where(eq(experiences.supplierId, supplierId))

  const supplierBookings = await tx
    .select()
    .from(bookings)
    .where(eq(bookings.supplierId, supplierId))
    .orderBy(desc(bookings.createdAt))
    .limit(50)

  const maskedBookings = supplierBookings.map((b) => ({
    ...b,
    travelerContact: maskContactDetailsBeforeConfirmed(b.bookingStatus, {
      email: 'traveler@masked.local',
      phone: '+62811000000',
      whatsapp: '+62811000000',
    }),
  }))

  const expIds = supplierExperiences.map((e) => e.id)
  const schedules =
    expIds.length > 0
      ? await tx
          .select()
          .from(availabilitySchedules)
          .where(inArray(availabilitySchedules.experienceId, expIds))
          .orderBy(asc(availabilitySchedules.serviceDate))
          .limit(60)
      : []

  return {
    supplier: supplier ?? null,
    experiences: supplierExperiences,
    bookings: maskedBookings,
    schedules,
  }
}

export async function loadAdminCatalogTx(tx: TenantTx) {
  const [allExperiences, allSuppliers, kybDocs] = await Promise.all([
    tx
      .select()
      .from(experiences)
      .orderBy(desc(experiences.createdAt))
      .limit(100),
    // createdAt is used for ordering only (app_staff holds SELECT on it); it is not returned.
    tx
      .select({
        id: suppliers.id,
        displayName: suppliers.displayName,
        kybStatus: suppliers.kybStatus,
        isActive: suppliers.isActive,
        isUrgentApproved: suppliers.isUrgentApproved,
      })
      .from(suppliers)
      .orderBy(desc(suppliers.createdAt))
      .limit(100),
    tx
      .select()
      .from(supplierKybDocs)
      .orderBy(desc(supplierKybDocs.createdAt))
      .limit(100),
  ])

  return {
    experiences: allExperiences,
    suppliers: allSuppliers,
    kybDocs,
  }
}

export async function updateSupplierKybTx(
  tx: TenantTx,
  data: {
    supplierId: string
    kybStatus: 'PENDING' | 'APPROVED' | 'SUSPENDED'
    isActive: boolean
    isUrgentApproved: boolean
  },
) {
  const [updated] = await tx
    .update(suppliers)
    .set({
      kybStatus: data.kybStatus,
      isActive: data.isActive,
      isUrgentApproved: data.isUrgentApproved,
    })
    .where(eq(suppliers.id, data.supplierId))
    .returning({ id: suppliers.id })
  return updated
}
