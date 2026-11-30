import {
  aiKnowledgeChunks,
  experiences,
  itineraryProducts,
  regions,
  withTenantContext,
} from '@encounter/db'
import { eq } from 'drizzle-orm'
import type { DbClient } from '@encounter/db'

export interface RagSyncPayload {
  sourceType?:
    'destination' | 'experience' | 'itinerary_product' | 'safety_policy'
  sourceId?: string
}

const ZERO_EMBEDDING_1024 = Array.from({ length: 1024 }, () => 0)

export async function handleRagSyncJob(
  db: DbClient,
  payload: RagSyncPayload = {},
): Promise<void> {
  await withTenantContext(db, { actorRole: 'worker' }, async (tx) => {
    if (!payload.sourceType || payload.sourceType === 'experience') {
      const expRows = payload.sourceId
        ? await tx
            .select()
            .from(experiences)
            .where(eq(experiences.id, payload.sourceId))
        : await tx
            .select()
            .from(experiences)
            .where(eq(experiences.status, 'active'))
            .limit(100)

      for (const exp of expRows) {
        const chunks = [
          {
            locale: 'id' as const,
            title: exp.titleId,
            contentText: `${exp.titleId} — ${exp.summaryId} (Harga dasar: Rp${exp.basePriceIdr}, mode: ${exp.inventoryMode})`,
          },
          {
            locale: 'en' as const,
            title: exp.titleEn,
            contentText: `${exp.titleEn} — ${exp.summaryEn} (Base price: IDR ${exp.basePriceIdr}, mode: ${exp.inventoryMode})`,
          },
        ]

        for (const chunk of chunks) {
          await tx
            .insert(aiKnowledgeChunks)
            .values({
              locale: chunk.locale,
              sourceType: 'experience',
              sourceId: exp.id,
              title: chunk.title,
              contentText: chunk.contentText,
              embedding: ZERO_EMBEDDING_1024,
            })
            .onConflictDoNothing()
        }
      }
    }

    if (!payload.sourceType || payload.sourceType === 'destination') {
      const regRows = payload.sourceId
        ? await tx
            .select()
            .from(regions)
            .where(eq(regions.id, payload.sourceId))
        : await tx.select().from(regions).limit(100)

      for (const reg of regRows) {
        await tx
          .insert(aiKnowledgeChunks)
          .values({
            locale: 'id',
            sourceType: 'destination',
            sourceId: reg.id,
            title: reg.nameId,
            contentText: `Destinasi ${reg.nameId} (${reg.adminType}, Wave ${reg.expansionWave}).`,
            embedding: ZERO_EMBEDDING_1024,
          })
          .onConflictDoNothing()
      }
    }

    if (!payload.sourceType || payload.sourceType === 'itinerary_product') {
      const itinRows = payload.sourceId
        ? await tx
            .select()
            .from(itineraryProducts)
            .where(eq(itineraryProducts.id, payload.sourceId))
        : await tx
            .select()
            .from(itineraryProducts)
            .where(eq(itineraryProducts.isActive, true))
            .limit(100)

      for (const item of itinRows) {
        await tx
          .insert(aiKnowledgeChunks)
          .values({
            locale: 'en',
            sourceType: 'itinerary_product',
            sourceId: item.id,
            title: item.titleEn,
            contentText: `${item.titleEn}: ${item.summaryEn} (IDR ${item.priceIdr}, creditable on packages >= IDR ${item.minBookingThresholdIdr})`,
            embedding: ZERO_EMBEDDING_1024,
          })
          .onConflictDoNothing()
      }
    }
  })
}
