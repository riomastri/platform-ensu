import {
  availabilitySchedules,
  db,
  experiences,
  itineraryProducts,
  provinces,
  regions,
  suppliers,
  transitHubs,
  withTenantContext,
} from '@encounter/db'
import { sanitizeExperienceForPublic } from '@encounter/domain/catalog'
import { maskContactDetailsBeforeConfirmed } from '@encounter/domain/supplier'
import { createServerFn } from '@tanstack/react-start'
import { and, asc, desc, eq, gte, ilike, or } from 'drizzle-orm'
import { z } from 'zod'

import { resolveAnonymousVisitorHash } from './visitor-session.server'

export const getHomepageCatalogFn = createServerFn({ method: 'GET' })
  .validator(z.object({ locale: z.enum(['id', 'en']) }))
  .handler(async ({ data }) => {
    return withTenantContext(
      db,
      { actorRole: 'anonymous', visitorSessionHash: resolveAnonymousVisitorHash() },
      async (tx) => {
      const [featuredExperiences, featuredRegions, featuredItineraries] =
        await Promise.all([
          tx
            .select()
            .from(experiences)
            .where(eq(experiences.status, 'active'))
            .orderBy(desc(experiences.operatorTier))
            .limit(6),
          tx
            .select()
            .from(regions)
            .where(eq(regions.expansionWave, 1))
            .limit(6),
          tx
            .select()
            .from(itineraryProducts)
            .where(eq(itineraryProducts.isActive, true))
            .limit(3),
        ])

      return {
        locale: data.locale,
        experiences: featuredExperiences.map(sanitizeExperienceForPublic),
        regions: featuredRegions,
        itineraries: featuredItineraries,
      }
    })
  })

export const searchExperiencesFn = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      q: z.string().optional(),
      category: z.string().optional(),
      regionSlug: z.string().optional(),
      locale: z.enum(['id', 'en']).default('en'),
    }),
  )
  .handler(async ({ data }) => {
    return withTenantContext(
      db,
      { actorRole: 'anonymous', visitorSessionHash: resolveAnonymousVisitorHash() },
      async (tx) => {
      const rows = await tx
        .select()
        .from(experiences)
        .where(
          and(
            eq(experiences.status, 'active'),
            data.category
              ? eq(
                  experiences.category,
                  data.category as typeof experiences.$inferSelect.category,
                )
              : undefined,
            data.q
              ? or(
                  ilike(experiences.titleId, `%${data.q}%`),
                  ilike(experiences.titleEn, `%${data.q}%`),
                  ilike(experiences.slug, `%${data.q}%`),
                )
              : undefined,
          ),
        )
        .limit(24)

      return rows.map(sanitizeExperienceForPublic)
    })
  })

export const getDestinationDetailFn = createServerFn({ method: 'GET' })
  .validator(z.object({ slug: z.string().min(1) }))
  .handler(async ({ data }) => {
    return withTenantContext(
      db,
      { actorRole: 'anonymous', visitorSessionHash: resolveAnonymousVisitorHash() },
      async (tx) => {
      const regionRows = await tx
        .select()
        .from(regions)
        .where(eq(regions.slug, data.slug))
        .limit(1)
      const region = regionRows.at(0)

      const provinceRows = region
        ? await tx
            .select()
            .from(provinces)
            .where(eq(provinces.id, region.provinceId))
            .limit(1)
        : await tx
            .select()
            .from(provinces)
            .where(eq(provinces.slug, data.slug))
            .limit(1)
      const province = provinceRows.at(0)

      const hubs = province
        ? await tx
            .select()
            .from(transitHubs)
            .where(eq(transitHubs.provinceId, province.id))
        : []

      const relatedExperiences = region
        ? await tx
            .select()
            .from(experiences)
            .where(
              and(
                eq(experiences.regionId, region.id),
                eq(experiences.status, 'active'),
              ),
            )
            .limit(12)
        : []

      return {
        region: region ?? null,
        province: province ?? null,
        transitHubs: hubs,
        experiences: relatedExperiences.map(sanitizeExperienceForPublic),
      }
    })
  })

export const getExperienceDetailFn = createServerFn({ method: 'GET' })
  .validator(z.object({ slug: z.string().min(1) }))
  .handler(async ({ data }) => {
    return withTenantContext(
      db,
      { actorRole: 'anonymous', visitorSessionHash: resolveAnonymousVisitorHash() },
      async (tx) => {
      const expRows = await tx
        .select()
        .from(experiences)
        .where(eq(experiences.slug, data.slug))
        .limit(1)
      const exp = expRows.at(0)

      if (!exp) return null

      const supplierRows = await tx
        .select({
          id: suppliers.id,
          displayName: suppliers.displayName,
          kybStatus: suppliers.kybStatus,
          isActive: suppliers.isActive,
        })
        .from(suppliers)
        .where(eq(suppliers.id, exp.supplierId))
        .limit(1)
      const supplier = supplierRows.at(0)

      const today = new Date().toISOString().slice(0, 10)
      const schedules = await tx
        .select()
        .from(availabilitySchedules)
        .where(
          and(
            eq(availabilitySchedules.experienceId, exp.id),
            gte(availabilitySchedules.serviceDate, today),
          ),
        )
        .orderBy(asc(availabilitySchedules.serviceDate))
        .limit(30)

      return {
        experience: sanitizeExperienceForPublic(exp),
        supplier: {
          ...supplier,
          contact: maskContactDetailsBeforeConfirmed('BOOKING_REQUESTED', {
            email: 'hidden@supplier.local',
            phone: '+62800000000',
            whatsapp: '+62800000000',
          }),
        },
        schedules,
      }
    })
  })

export const getItineraryProductDetailFn = createServerFn({ method: 'GET' })
  .validator(z.object({ slug: z.string().min(1) }))
  .handler(async ({ data }) => {
    return withTenantContext(
      db,
      { actorRole: 'anonymous', visitorSessionHash: resolveAnonymousVisitorHash() },
      async (tx) => {
      const productRows = await tx
        .select()
        .from(itineraryProducts)
        .where(eq(itineraryProducts.slug, data.slug))
        .limit(1)
      return productRows.at(0) ?? null
    })
  })
