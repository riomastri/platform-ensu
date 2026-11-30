import {
  db,
  experiences,
  supplierKybDocs,
  suppliers,
  withTenantContext,
} from '@encounter/db'
import {
  validateExperienceCapacityBasis,
  validateUrgentSlaConfig,
} from '@encounter/domain/catalog'
import { createPrivateR2PresignedUrl } from '@encounter/integrations/cloudflare-r2'
import { createServerFn } from '@tanstack/react-start'
import { desc, eq } from 'drizzle-orm'
import { z } from 'zod'

import { enqueueJobInTx } from '#/lib/boss.server'
import { requireStaffRole } from './session.server'

export const getAdminCatalogFn = createServerFn({ method: 'GET' }).handler(
  async () => {
    const actor = await requireStaffRole(['admin', 'travel_ops'])

    return withTenantContext(
      db,
      { actorRole: actor.role, userId: actor.userId },
      async (tx) => {
        const [allExperiences, allSuppliers, kybDocs] = await Promise.all([
          tx
            .select()
            .from(experiences)
            .orderBy(desc(experiences.createdAt))
            .limit(100),
          tx
            .select()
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
      },
    )
  },
)

export const toggleExperienceSafetyFreezeFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      experienceId: z.string().uuid(),
      isFrozenSafety: z.boolean(),
    }),
  )
  .handler(async ({ data }) => {
    const actor = await requireStaffRole(['admin', 'travel_ops'])

    return withTenantContext(
      db,
      { actorRole: actor.role, userId: actor.userId },
      async (tx) => {
        const [updated] = await tx
          .update(experiences)
          .set({ isFrozenSafety: data.isFrozenSafety })
          .where(eq(experiences.id, data.experienceId))
          .returning()

        await enqueueJobInTx(
          tx,
          'ai.rag-sync',
          { sourceType: 'experience', sourceId: data.experienceId },
          { singletonKey: `rag-sync:experience:${data.experienceId}` },
        )

        return updated
      },
    )
  })

export const approveSupplierKybFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      supplierId: z.string().uuid(),
      kybStatus: z.enum(['PENDING', 'APPROVED', 'SUSPENDED']),
      isActive: z.boolean(),
      isUrgentApproved: z.boolean(),
    }),
  )
  .handler(async ({ data }) => {
    const actor = await requireStaffRole(['admin'])

    return withTenantContext(
      db,
      { actorRole: 'admin', userId: actor.userId },
      async (tx) => {
        const [updated] = await tx
          .update(suppliers)
          .set({
            kybStatus: data.kybStatus,
            isActive: data.isActive,
            isUrgentApproved: data.isUrgentApproved,
          })
          .where(eq(suppliers.id, data.supplierId))
          .returning()
        return updated
      },
    )
  })

export const updateExperiencePolicyFn = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      experienceId: z.string().uuid(),
      inventoryMode: z.enum(['PER_PAX', 'PER_UNIT', 'PER_SLOT']),
      capacityBasis: z.enum(['PAX', 'UNIT', 'SESSION']),
      supportsUrgentSla: z.boolean(),
      minimumAdvanceHours: z.number().int().min(0),
      urgentBookingWindowHours: z.number().int().nullable(),
      status: z.enum(['pending_review', 'active', 'paused']),
    }),
  )
  .handler(async ({ data }) => {
    const actor = await requireStaffRole(['admin'])

    if (
      !validateExperienceCapacityBasis(data.inventoryMode, data.capacityBasis)
    ) {
      throw new Error('Invalid inventory_mode / capacity_basis combination.')
    }

    if (
      !validateUrgentSlaConfig(
        data.supportsUrgentSla,
        data.minimumAdvanceHours,
        data.urgentBookingWindowHours,
      )
    ) {
      throw new Error('Invalid T1 urgent SLA window configuration.')
    }

    return withTenantContext(
      db,
      { actorRole: 'admin', userId: actor.userId },
      async (tx) => {
        const [updated] = await tx
          .update(experiences)
          .set({
            inventoryMode: data.inventoryMode,
            capacityBasis: data.capacityBasis,
            supportsUrgentSla: data.supportsUrgentSla,
            minimumAdvanceHours: data.minimumAdvanceHours,
            urgentBookingWindowHours: data.urgentBookingWindowHours,
            status: data.status,
          })
          .where(eq(experiences.id, data.experienceId))
          .returning()

        await enqueueJobInTx(
          tx,
          'ai.rag-sync',
          { sourceType: 'experience', sourceId: data.experienceId },
          { singletonKey: `rag-sync:experience:${data.experienceId}` },
        )

        return updated
      },
    )
  })

export const getKybDocPresignedUrlFn = createServerFn({ method: 'GET' })
  .validator(z.object({ r2Key: z.string().min(1) }))
  .handler(async ({ data }) => {
    await requireStaffRole(['admin'])
    const url = await createPrivateR2PresignedUrl({
      key: data.r2Key,
      expiresInSeconds: 180,
    })
    return { url }
  })
