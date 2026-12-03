import { describe, expect, it } from 'vitest'
import { isActiveLocale, normalizeLocale } from '@encounter/shared'

import { LEGACY_301_REDIRECTS, resolveLegacyRedirect } from './legacy-redirects'
import {
  buildAlternateUrls,
  isExcludedPath,
  isNoIndexPath,
  toInternalPathname,
  toPublicPathname,
} from './routing-i18n'

describe('shared locale guards', () => {
  it('accepts only active locales en and id', () => {
    expect(isActiveLocale('en')).toBe(true)
    expect(isActiveLocale('id')).toBe(true)

    expect(isActiveLocale('fr')).toBe(false)
    expect(isActiveLocale('es')).toBe(false)
    expect(isActiveLocale('de')).toBe(false)
    expect(isActiveLocale('')).toBe(false)
    expect(isActiveLocale(null)).toBe(false)
    expect(isActiveLocale(undefined)).toBe(false)
    expect(isActiveLocale(123)).toBe(false)
  })

  it('normalizes valid locales and falls back to en for invalid or inactive values', () => {
    expect(normalizeLocale('en')).toBe('en')
    expect(normalizeLocale('id')).toBe('id')
    expect(normalizeLocale('id-ID')).toBe('id')
    expect(normalizeLocale('en_US')).toBe('en')

    expect(normalizeLocale('fr')).toBe('en')
    expect(normalizeLocale('es')).toBe('en')
    expect(normalizeLocale('de')).toBe('en')
    expect(normalizeLocale(undefined)).toBe('en')
    expect(normalizeLocale(null)).toBe('en')
    expect(normalizeLocale(42)).toBe('en')
  })
})

describe('toInternalPathname & toPublicPathname', () => {
  it('round-trips English public and transactional paths without /en prefix', () => {
    const cases: Array<[string, string]> = [
      ['/', '/en'],
      ['/experiences', '/en/experiences'],
      ['/experiences/mentawai-surf', '/en/experiences/mentawai-surf'],
      ['/destinations/west-sumatra', '/en/destinations/west-sumatra'],
      ['/itineraries/sumatra-loop', '/en/itineraries/sumatra-loop'],
      ['/auth', '/en/auth'],
      ['/bookings', '/en/bookings'],
      ['/bookings/bk-123', '/en/bookings/bk-123'],
      ['/checkout/bk-123', '/en/checkout/bk-123'],
      ['/payments/pay-123', '/en/payments/pay-123'],
    ]

    for (const [publicPath, internalPath] of cases) {
      expect(toInternalPathname(publicPath)).toBe(internalPath)
      expect(toPublicPathname(internalPath)).toBe(publicPath)
    }
  })

  it('round-trips Indonesian public SEO segments and keeps transactional paths unmapped', () => {
    const cases: Array<[string, string]> = [
      ['/id', '/id'],
      ['/id/pengalaman', '/id/experiences'],
      ['/id/pengalaman/mentawai-surf', '/id/experiences/mentawai-surf'],
      ['/id/destinasi/west-sumatra', '/id/destinations/west-sumatra'],
      ['/id/itinerari/sumatra-loop', '/id/itineraries/sumatra-loop'],
      ['/id/auth', '/id/auth'],
      ['/id/bookings', '/id/bookings'],
      ['/id/bookings/bk-123', '/id/bookings/bk-123'],
      ['/id/checkout/bk-123', '/id/checkout/bk-123'],
      ['/id/payments/pay-123', '/id/payments/pay-123'],
    ]

    for (const [publicPath, internalPath] of cases) {
      expect(toInternalPathname(publicPath)).toBe(internalPath)
      expect(toPublicPathname(internalPath)).toBe(publicPath)
    }
  })

  it('never translates entity slugs that match SEO segment words', () => {
    expect(toInternalPathname('/id/pengalaman/experiences')).toBe(
      '/id/experiences/experiences',
    )
    expect(toPublicPathname('/id/experiences/experiences')).toBe(
      '/id/pengalaman/experiences',
    )
    expect(toInternalPathname('/id/destinasi/pengalaman-island')).toBe(
      '/id/destinations/pengalaman-island',
    )
    expect(toPublicPathname('/id/destinations/pengalaman-island')).toBe(
      '/id/destinasi/pengalaman-island',
    )
  })

  it('keeps /en and /en/* unchanged in toInternalPathname to prevent /en/en duplication', () => {
    expect(toInternalPathname('/en')).toBe('/en')
    expect(toInternalPathname('/en/')).toBe('/en')
    expect(toInternalPathname('/en/experiences/example')).toBe(
      '/en/experiences/example',
    )
    expect(toInternalPathname('/en/auth')).toBe('/en/auth')
  })

  it('keeps excluded paths unchanged in both directions', () => {
    const excluded = [
      '/api/auth/callback/google',
      '/api/webhooks/doku',
      '/api/concierge',
      '/webhooks/stripe',
      '/auth/callback',
      '/admin/users',
      '/supplier/bookings',
      '/sitemap.xml',
      '/robots.txt',
      '/_serverFn/abc',
    ]

    for (const path of excluded) {
      expect(toInternalPathname(path)).toBe(path)
      expect(toPublicPathname(path)).toBe(path)
    }
  })
})

describe('isExcludedPath', () => {
  it('matches all machine, portal, system, and concrete callback prefixes at segment boundaries', () => {
    const excluded = [
      '/api',
      '/api/',
      '/api/auth',
      '/api/auth/callback/google',
      '/api/webhooks',
      '/api/webhooks/doku',
      '/api/concierge',
      '/webhooks',
      '/webhooks/midtrans',
      '/auth/callback',
      '/auth/callback/google',
      '/admin',
      '/admin/bookings',
      '/dashboard',
      '/dashboard/overview',
      '/supplier',
      '/supplier/bookings/123',
      '/supplier-portal',
      '/supplier-portal/orders',
      '/operator',
      '/operator/tasks',
      '/staff',
      '/staff/shift',
      '/backoffice',
      '/backoffice/audit',
      '/.well-known',
      '/.well-known/security.txt',
      '/robots.txt',
      '/sitemap.xml',
      '/favicon.ico',
      '/manifest.webmanifest',
      '/assets',
      '/assets/app.js',
      '/_build',
      '/_build/chunk.js',
      '/_serverFn',
      '/_serverFn/fn',
    ]

    for (const path of excluded) {
      expect(isExcludedPath(path)).toBe(true)
    }
  })

  it('does not produce false positives for similar public slugs', () => {
    const allowed = [
      '/',
      '/experiences',
      '/supplier-news',
      '/supplier-news/2026',
      '/bookings-help',
      '/admin-news',
      '/api-guide',
      '/auth',
      '/id/auth',
    ]

    for (const path of allowed) {
      expect(isExcludedPath(path)).toBe(false)
    }
  })
})

describe('isNoIndexPath', () => {
  it('matches exact and nested transactional routes in both active locales', () => {
    const noIndex = [
      '/auth',
      '/auth/login',
      '/id/auth',
      '/id/auth/login',
      '/bookings',
      '/bookings/123',
      '/bookings/123/voucher',
      '/id/bookings',
      '/id/bookings/123',
      '/checkout',
      '/checkout/123',
      '/id/checkout',
      '/id/checkout/123',
      '/payments',
      '/payments/456',
      '/id/payments',
      '/id/payments/456',
    ]

    for (const path of noIndex) {
      expect(isNoIndexPath(path)).toBe(true)
    }
  })

  it('matches exact and nested internal portal routes', () => {
    const portals = [
      '/admin',
      '/admin/users',
      '/dashboard',
      '/dashboard/metrics',
      '/supplier',
      '/supplier/listings',
      '/supplier-portal',
      '/supplier-portal/payouts',
      '/operator',
      '/operator/queues',
      '/staff',
      '/staff/schedule',
      '/backoffice',
      '/backoffice/logs',
    ]

    for (const path of portals) {
      expect(isNoIndexPath(path)).toBe(true)
    }
  })

  it('works with single-conversion toPublicPathname(match.pathname) and avoids false positives', () => {
    expect(isNoIndexPath(toPublicPathname('/en/auth'))).toBe(true)
    expect(isNoIndexPath(toPublicPathname('/en/bookings/123'))).toBe(true)
    expect(isNoIndexPath(toPublicPathname('/id/checkout/123'))).toBe(true)

    expect(isNoIndexPath('/supplier-news')).toBe(false)
    expect(isNoIndexPath('/bookings-help')).toBe(false)
    expect(isNoIndexPath('/admin-news')).toBe(false)
    expect(isNoIndexPath('/experiences')).toBe(false)
    expect(isNoIndexPath('/id/pengalaman')).toBe(false)
  })
})

describe('buildAlternateUrls', () => {
  it('converts internal pathnames once for canonical and switch URLs', () => {
    expect(
      buildAlternateUrls({
        pathname: '/en',
        locale: 'en',
      }),
    ).toEqual({
      canonicalPathByLocale: {
        en: '/',
        id: '/id',
      },
      switchPathByLocale: {
        en: '/',
        id: '/id',
      },
    })

    expect(
      buildAlternateUrls({
        pathname: '/id/experiences/mentawai',
        locale: 'id',
      }),
    ).toEqual({
      canonicalPathByLocale: {
        en: '/experiences/mentawai',
        id: '/id/pengalaman/mentawai',
      },
      switchPathByLocale: {
        en: '/experiences/mentawai',
        id: '/id/pengalaman/mentawai',
      },
    })

    expect(
      buildAlternateUrls({
        pathname: '/en/bookings/bk-1',
        locale: 'en',
      }),
    ).toEqual({
      canonicalPathByLocale: {
        en: '/bookings/bk-1',
        id: '/id/bookings/bk-1',
      },
      switchPathByLocale: {
        en: '/bookings/bk-1',
        id: '/id/bookings/bk-1',
      },
    })
  })

  it('preserves duplicate serialized query parameters and hashes in switchPathByLocale while omitting them from canonicalPathByLocale', () => {
    const result = buildAlternateUrls({
      pathname: '/en/experiences',
      locale: 'en',
      search: '?tag=surf&tag=culture&adults=2',
      hash: '#filters',
    })

    expect(result.canonicalPathByLocale).toEqual({
      en: '/experiences',
      id: '/id/pengalaman',
    })
    expect(result.switchPathByLocale).toEqual({
      en: '/experiences?tag=surf&tag=culture&adults=2#filters',
      id: '/id/pengalaman?tag=surf&tag=culture&adults=2#filters',
    })
  })
})

describe('legacy-redirects', () => {
  it('maps all five legacy routes to unprefixed canonical targets', () => {
    expect(LEGACY_301_REDIRECTS).toEqual({
      '/12days-mentawai-tribe-orangutan-toba-lake':
        '/experiences/12-days-mentawai-orangutan-toba-expedition',
      '/15-days-holiday-mentawai-orangutan-pulauweh':
        '/experiences/15-days-mentawai-orangutan-pulau-weh',
      '/private-driver-sumatra': '/experiences?category=private-transfer',
      '/our-destination': '/destinations/west-sumatra',
      '/about-us': '/',
    })

    expect(resolveLegacyRedirect('/about-us/')).toBe('/')
    expect(resolveLegacyRedirect('/our-destination')).toBe(
      '/destinations/west-sumatra',
    )
    expect(resolveLegacyRedirect('/unknown-legacy-route')).toBeNull()
  })

  it('preserves target query parameters and incoming duplicate query keys', () => {
    expect(
      resolveLegacyRedirect(
        '/private-driver-sumatra',
        '?tag=surf&tag=culture&utm=1',
      ),
    ).toBe(
      '/experiences?category=private-transfer&tag=surf&tag=culture&utm=1',
    )

    expect(resolveLegacyRedirect('/about-us', '?utm=1&tag=a&tag=b')).toBe(
      '/?utm=1&tag=a&tag=b',
    )
  })
})
