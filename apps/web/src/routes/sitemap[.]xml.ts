import {
  db,
  experiences,
  itineraryProducts,
  provinces,
  regions,
  withTenantContext,
} from '@encounter/db'
import { i18nConfig } from '@encounter/shared'
import { createFileRoute } from '@tanstack/react-router'
import { and, eq } from 'drizzle-orm'

import { getValidatedAppUrl } from '#/lib/app-url.server'
import {
  isExcludedPath,
  isNoIndexPath,
  toPublicPathname,
} from '#/lib/routing-i18n'
import { resolveAnonymousVisitorHash } from '#/server/visitor-session.server'

const SITEMAP_CACHE_CONTROL = 'public, max-age=300, s-maxage=300'

export interface SitemapUrlPair {
  enUrl: string
  idUrl: string
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

function normalizeSlugForSitemap(rawSlug: string): string | null {
  const trimmed = rawSlug.trim()
  if (!trimmed || trimmed.includes('/') || trimmed.includes('?') || trimmed.includes('#')) {
    return null
  }
  return encodeURIComponent(trimmed)
}

export function buildSitemapXml(
  appOrigin: string,
  internalPairs: ReadonlyArray<{ enInternalPath: string; idInternalPath: string }>,
): string {
  const seenLocs = new Set<string>()
  const urlBlocks: string[] = []

  for (const pair of internalPairs) {
    const enPublic = toPublicPathname(pair.enInternalPath)
    const idPublic = toPublicPathname(pair.idInternalPath)

    if (
      isExcludedPath(enPublic) ||
      isNoIndexPath(enPublic) ||
      isExcludedPath(idPublic) ||
      isNoIndexPath(idPublic)
    ) {
      continue
    }

    const enUrl = `${appOrigin}${enPublic}`
    const idUrl = `${appOrigin}${idPublic}`

    for (const loc of [enUrl, idUrl]) {
      if (seenLocs.has(loc)) {
        continue
      }
      seenLocs.add(loc)

      urlBlocks.push(
        [
          '  <url>',
          `    <loc>${escapeXml(loc)}</loc>`,
          `    <xhtml:link rel="alternate" hreflang="en" href="${escapeXml(enUrl)}" />`,
          `    <xhtml:link rel="alternate" hreflang="id" href="${escapeXml(idUrl)}" />`,
          `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(enUrl)}" />`,
          '  </url>',
        ].join('\n'),
      )
    }
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...urlBlocks,
    '</urlset>',
  ].join('\n')
}

export async function generateSitemapXml(): Promise<string> {
  const appOrigin = getValidatedAppUrl()

  const { regionRows, provinceRows, experienceRows, itineraryRows } =
    await withTenantContext(
      db,
      {
        actorRole: 'anonymous',
        visitorSessionHash: resolveAnonymousVisitorHash(),
      },
      async (tx) => {
      const [regRows, provRows, expRows, itinRows] = await Promise.all([
        tx.select({ slug: regions.slug }).from(regions),
        tx.select({ slug: provinces.slug }).from(provinces),
        tx
          .select({ slug: experiences.slug })
          .from(experiences)
          .where(
            and(
              eq(experiences.status, 'active'),
              eq(experiences.isFrozenSafety, false),
            ),
          ),
        tx
          .select({ slug: itineraryProducts.slug })
          .from(itineraryProducts)
          .where(eq(itineraryProducts.isActive, true)),
      ])

      return {
        regionRows: regRows,
        provinceRows: provRows,
        experienceRows: expRows,
        itineraryRows: itinRows,
      }
    })

  // Active locales guard: only 'en' and 'id' are supported.
  const activeLocales = i18nConfig.activeLocales
  const hasEn = activeLocales.includes('en')
  const hasId = activeLocales.includes('id')
  if (!hasEn || !hasId) {
    throw new Error('Active locales en and id must both be configured.')
  }

  const internalPairs: Array<{
    enInternalPath: string
    idInternalPath: string
  }> = [
    { enInternalPath: '/en', idInternalPath: '/id' },
    { enInternalPath: '/en/experiences', idInternalPath: '/id/experiences' },
  ]

  const seenExperienceSlugs = new Set<string>()
  for (const row of experienceRows) {
    const slug = normalizeSlugForSitemap(row.slug)
    if (!slug || seenExperienceSlugs.has(slug)) {
      continue
    }
    seenExperienceSlugs.add(slug)
    internalPairs.push({
      enInternalPath: `/en/experiences/${slug}`,
      idInternalPath: `/id/experiences/${slug}`,
    })
  }

  // Regions take precedence over provinces with colliding slugs (matching getDestinationDetailFn).
  const seenDestinationSlugs = new Set<string>()
  for (const row of [...regionRows, ...provinceRows]) {
    const slug = normalizeSlugForSitemap(row.slug)
    if (!slug || seenDestinationSlugs.has(slug)) {
      continue
    }
    seenDestinationSlugs.add(slug)
    internalPairs.push({
      enInternalPath: `/en/destinations/${slug}`,
      idInternalPath: `/id/destinations/${slug}`,
    })
  }

  const seenItinerarySlugs = new Set<string>()
  for (const row of itineraryRows) {
    const slug = normalizeSlugForSitemap(row.slug)
    if (!slug || seenItinerarySlugs.has(slug)) {
      continue
    }
    seenItinerarySlugs.add(slug)
    internalPairs.push({
      enInternalPath: `/en/itineraries/${slug}`,
      idInternalPath: `/id/itineraries/${slug}`,
    })
  }

  return buildSitemapXml(appOrigin, internalPairs)
}

export async function handleSitemapRequest(method: 'GET' | 'HEAD'): Promise<Response> {
  const xml = await generateSitemapXml()
  return new Response(method === 'HEAD' ? null : xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': SITEMAP_CACHE_CONTROL,
    },
  })
}

export const Route = createFileRoute('/sitemap.xml')({
  server: {
    handlers: {
      GET: async () => handleSitemapRequest('GET'),
      HEAD: async () => handleSitemapRequest('HEAD'),
    },
  },
})
