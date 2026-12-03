import { describe, expect, it } from 'vitest'

import { resolveMatchedLocale } from '#/routes/__root'
import {
  buildClientLocaleCookieString,
  buildPublicSeoHeadLinks,
  getPublicAppOriginFromMatches,
} from '#/routes/$locale._public'
import { Route as DestinationsSlugRoute } from '#/routes/$locale._public.destinations.$slug'
import { Route as ExperiencesSlugRoute } from '#/routes/$locale._public.experiences.$slug'
import { Route as ExperiencesIndexRoute } from '#/routes/$locale._public.experiences.index'
import { Route as PublicIndexRoute } from '#/routes/$locale._public.index'
import { Route as ItinerariesSlugRoute } from '#/routes/$locale._public.itineraries.$slug'
import { buildAlternateUrls } from '#/lib/routing-i18n'

const TEST_ORIGIN = 'https://encountersumatra.com'

describe('Phase 5: __root.tsx resolveMatchedLocale', () => {
  it('derives active locale strictly from matched route params', () => {
    expect(
      resolveMatchedLocale([
        { params: {} },
        { params: { locale: 'en' } },
        { params: { locale: 'en', slug: 'mentawai' } },
      ]),
    ).toBe('en')

    expect(
      resolveMatchedLocale([
        { params: {} },
        { params: { locale: 'id' } },
        { params: { locale: 'id', slug: 'mentawai' } },
      ]),
    ).toBe('id')
  })

  it('defaults to en for non-locale routes and invalid/inactive locales', () => {
    expect(resolveMatchedLocale([{ params: {} }])).toBe('en')
    expect(resolveMatchedLocale([{ params: { locale: 'fr' } }])).toBe('en')
    expect(resolveMatchedLocale([{ params: { locale: 'es' } }])).toBe('en')
    expect(resolveMatchedLocale([{ params: { locale: 'de' } }])).toBe('en')
    expect(resolveMatchedLocale([{ params: { locale: undefined } }])).toBe('en')
  })
})

describe('Phase 5: $locale._public.tsx switcher cookie & alternate URLs', () => {
  it('builds synchronous ensu_locale cookie string with Secure only on https', () => {
    expect(buildClientLocaleCookieString('id', false)).toBe(
      'ensu_locale=id; Path=/; SameSite=Lax; Max-Age=31536000',
    )
    expect(buildClientLocaleCookieString('en', true)).toBe(
      'ensu_locale=en; Path=/; SameSite=Lax; Max-Age=31536000; Secure',
    )
  })

  it('preserves path, slug, duplicate query keys, and hash via buildAlternateUrls', () => {
    const enToId = buildAlternateUrls({
      pathname: '/en/experiences/mentawai-surf',
      locale: 'en',
      search: '?tag=surf&tag=culture&adults=2',
      hash: '#map',
    })
    expect(enToId.switchPathByLocale.id).toBe(
      '/id/pengalaman/mentawai-surf?tag=surf&tag=culture&adults=2#map',
    )
    expect(enToId.canonicalPathByLocale.id).toBe('/id/pengalaman/mentawai-surf')

    const idToEn = buildAlternateUrls({
      pathname: '/id/experiences/mentawai-surf',
      locale: 'id',
      search: '?tag=surf&tag=culture&adults=2',
      hash: '#map',
    })
    expect(idToEn.switchPathByLocale.en).toBe(
      '/experiences/mentawai-surf?tag=surf&tag=culture&adults=2#map',
    )
    expect(idToEn.canonicalPathByLocale.en).toBe('/experiences/mentawai-surf')
  })
})

describe('Phase 5: canonical & reciprocal hreflang across all 5 public routes', () => {
  it('extracts validated appOrigin from /$locale/_public match loaderData', () => {
    expect(
      getPublicAppOriginFromMatches([
        { routeId: '__root__', loaderData: undefined },
        { routeId: '/$locale/_public', loaderData: { appOrigin: TEST_ORIGIN } },
      ]),
    ).toBe(TEST_ORIGIN)

    expect(
      getPublicAppOriginFromMatches([{ routeId: '__root__' }]),
    ).toBeUndefined()
  })

  it('omits canonical and hreflang links when appOrigin is unavailable', () => {
    expect(
      buildPublicSeoHeadLinks({
        appOrigin: undefined,
        pathname: '/en/experiences',
        locale: 'en',
      }),
    ).toEqual([])
  })

  it.each([
    {
      name: 'homepage',
      route: PublicIndexRoute,
      enInternal: '/en',
      idInternal: '/id',
      enPublic: `${TEST_ORIGIN}/`,
      idPublic: `${TEST_ORIGIN}/id`,
    },
    {
      name: 'experiences index',
      route: ExperiencesIndexRoute,
      enInternal: '/en/experiences',
      idInternal: '/id/experiences',
      enPublic: `${TEST_ORIGIN}/experiences`,
      idPublic: `${TEST_ORIGIN}/id/pengalaman`,
    },
    {
      name: 'experience detail',
      route: ExperiencesSlugRoute,
      enInternal: '/en/experiences/mentawai-surf',
      idInternal: '/id/experiences/mentawai-surf',
      enPublic: `${TEST_ORIGIN}/experiences/mentawai-surf`,
      idPublic: `${TEST_ORIGIN}/id/pengalaman/mentawai-surf`,
    },
    {
      name: 'destination detail',
      route: DestinationsSlugRoute,
      enInternal: '/en/destinations/west-sumatra',
      idInternal: '/id/destinations/west-sumatra',
      enPublic: `${TEST_ORIGIN}/destinations/west-sumatra`,
      idPublic: `${TEST_ORIGIN}/id/destinasi/west-sumatra`,
    },
    {
      name: 'itinerary detail',
      route: ItinerariesSlugRoute,
      enInternal: '/en/itineraries/west-sumatra-7d',
      idInternal: '/id/itineraries/west-sumatra-7d',
      enPublic: `${TEST_ORIGIN}/itineraries/west-sumatra-7d`,
      idPublic: `${TEST_ORIGIN}/id/itinerari/west-sumatra-7d`,
    },
  ])(
    'emits canonical and reciprocal hreflang links for $name in both en and id',
    async ({ route, enInternal, idInternal, enPublic, idPublic }) => {
      const headFn = route.options.head as (ctx: {
        matches: Array<{ routeId: string; loaderData?: unknown }>
        match: { pathname: string }
        params: { locale: string }
      }) => Promise<{ links?: unknown[] }> | { links?: unknown[] }

      const matches = [
        { routeId: '/$locale/_public', loaderData: { appOrigin: TEST_ORIGIN } },
      ]

      const enHead = await headFn({
        matches,
        match: { pathname: enInternal },
        params: { locale: 'en' },
      })
      expect(enHead.links).toEqual([
        { rel: 'canonical', href: enPublic },
        { rel: 'alternate', hrefLang: 'en', href: enPublic },
        { rel: 'alternate', hrefLang: 'id', href: idPublic },
        { rel: 'alternate', hrefLang: 'x-default', href: enPublic },
      ])

      const idHead = await headFn({
        matches,
        match: { pathname: idInternal },
        params: { locale: 'id' },
      })
      expect(idHead.links).toEqual([
        { rel: 'canonical', href: idPublic },
        { rel: 'alternate', hrefLang: 'en', href: enPublic },
        { rel: 'alternate', hrefLang: 'id', href: idPublic },
        { rel: 'alternate', hrefLang: 'x-default', href: enPublic },
      ])
    },
  )
})
