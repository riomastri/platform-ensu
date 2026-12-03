import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getRouter } from '#/router'
import {
  Route as AuthRoute,
  resolvePostAuthRedirect,
} from '#/routes/$locale._public.auth'
import {
  Route as TravelerRoute,
  buildTravelerAuthReturnLocation,
  buildTravelerCookieString,
  normalizeTravelerHash,
  resolveTravelerLiveSwitcherHref,
} from '#/routes/$locale._traveler'
import { resolveLocalizedBookingExperienceTitle } from '#/routes/$locale._traveler.bookings.$id.status'
import { buildAlternateUrls } from '#/lib/routing-i18n'
import type * as AuthFunctions from '#/server/auth.functions'

const { getCurrentSessionMock } = vi.hoisted(() => ({
  getCurrentSessionMock: vi.fn(),
}))

vi.mock('#/server/auth.functions', async (importOriginal) => {
  const actual = await importOriginal<typeof AuthFunctions>()
  return {
    ...actual,
    getCurrentSessionFn: getCurrentSessionMock,
  }
})

describe('Phase 6 Auth & Traveler Routing', () => {
  beforeEach(() => {
    getCurrentSessionMock.mockReset()
  })

  it('sanitizes post-auth redirects and enforces locale-appropriate fallbacks', () => {
    expect(resolvePostAuthRedirect(undefined, 'en')).toBeNull()
    expect(resolvePostAuthRedirect(undefined, 'id')).toBeNull()

    expect(
      resolvePostAuthRedirect('/bookings/123?tab=status#top', 'en'),
    ).toBe('/bookings/123?tab=status#top')
    expect(
      resolvePostAuthRedirect('/id/bookings/123?tab=status#top', 'id'),
    ).toBe('/id/bookings/123?tab=status#top')

    for (const unsafe of [
      '//evil.com',
      '/\\evil.com',
      'https://evil.com/phish',
      '/%2fevil.com',
      '/%252fevil.com',
      '/bookings\nSet-Cookie:evil=1',
    ]) {
      expect(resolvePostAuthRedirect(unsafe, 'en')).toBe('/')
      expect(resolvePostAuthRedirect(unsafe, 'id')).toBe('/id')
    }
  })

  it('emits noindex, nofollow on auth routes in both locales without canonical/hreflang links', () => {
    const head = AuthRoute.options.head
    expect(head).toBeTypeOf('function')

    expect(
      head?.({
        matches: [{ pathname: '/en/auth' }],
        match: { pathname: '/en/auth' },
      } as never),
    ).toEqual({
      meta: [{ name: 'robots', content: 'noindex, nofollow' }],
    })

    expect(
      head?.({
        matches: [{ pathname: '/id/auth' }],
        match: { pathname: '/id/auth' },
      } as never),
    ).toEqual({
      meta: [{ name: 'robots', content: 'noindex, nofollow' }],
    })
  })

  it('rejects inactive or invalid locales in TravelerRoute beforeLoad', async () => {
    const beforeLoad = TravelerRoute.options.beforeLoad
    expect(beforeLoad).toBeTypeOf('function')

    for (const invalidLocale of ['fr', 'es', 'de', 'jp']) {
      await expect(
        beforeLoad?.({
          params: { locale: invalidLocale },
          location: { pathname: `/${invalidLocale}/bookings`, searchStr: '', hash: '' },
        } as never),
      ).rejects.toMatchObject({ isNotFound: true })
    }
    expect(getCurrentSessionMock).not.toHaveBeenCalled()
  })

  it('redirects unauthenticated traveler requests to locale auth preserving pathname and serialized query', async () => {
    const beforeLoad = TravelerRoute.options.beforeLoad
    getCurrentSessionMock.mockResolvedValueOnce(null)

    await expect(
      beforeLoad?.({
        params: { locale: 'en' },
        location: {
          pathname: '/en/bookings/abc',
          searchStr: '?tag=surf&tag=culture',
          hash: '',
        },
      } as never),
    ).rejects.toMatchObject({
      options: {
        to: '/$locale/auth',
        params: { locale: 'en' },
        search: { redirect: '/bookings/abc?tag=surf&tag=culture' },
      },
    })

    getCurrentSessionMock.mockResolvedValueOnce(null)

    await expect(
      beforeLoad?.({
        params: { locale: 'id' },
        location: {
          pathname: '/id/checkout/abc',
          searchStr: '?step=review',
          hash: 'summary',
        },
      } as never),
    ).rejects.toMatchObject({
      options: {
        to: '/$locale/auth',
        params: { locale: 'id' },
        search: { redirect: '/id/checkout/abc?step=review#summary' },
      },
    })
  })

  it('sanitizes unsafe traveler return locations and prevents stale window.location.hash leakage', () => {
    expect(
      buildTravelerAuthReturnLocation({
        pathname: '//evil.com',
        searchStr: '?x=1',
        fallback: '/id',
      }),
    ).toBe('/id')

    try {
      vi.stubGlobal('window', {
        location: {
          pathname: '/experiences/mentawai',
          hash: '#reviews',
        },
      })

      // Navigating to /en/bookings without hash must NOT leak #reviews from previous page
      expect(
        buildTravelerAuthReturnLocation({
          pathname: '/en/bookings',
          searchStr: '?tab=upcoming',
          hash: '',
          fallback: '/',
        }),
      ).toBe('/bookings?tab=upcoming')

      // Target hash takes priority over stale window.location.hash
      expect(
        buildTravelerAuthReturnLocation({
          pathname: '/en/bookings',
          searchStr: '',
          hash: 'summary',
          fallback: '/',
        }),
      ).toBe('/bookings#summary')

      // Same-pathname direct browser load preserves window.location.hash when target hash is empty
      vi.stubGlobal('window', {
        location: {
          pathname: '/id/bookings/123',
          hash: '#receipt',
        },
      })
      expect(
        buildTravelerAuthReturnLocation({
          pathname: '/id/bookings/123',
          searchStr: '?tab=a&tab=b',
          hash: '',
          fallback: '/id',
        }),
      ).toBe('/id/bookings/123?tab=a&tab=b#receipt')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('emits noindex, nofollow on traveler routes in both locales', () => {
    const head = TravelerRoute.options.head
    expect(head).toBeTypeOf('function')

    for (const pathname of [
      '/en/bookings',
      '/id/bookings',
      '/en/checkout/123',
      '/id/payments/123',
    ]) {
      expect(
        head?.({
          matches: [{ pathname }],
          match: { pathname: '/en' },
        } as never),
      ).toEqual({
        meta: [{ name: 'robots', content: 'noindex, nofollow' }],
      })
    }
  })

  it('preserves transactional paths, duplicate query keys, hash sync, and stale-hash clearing in traveler switcher', () => {
    const router = getRouter()
    const rewriteInput = router.options.rewrite?.input
    expect(rewriteInput).toBeTypeOf('function')

    const enInternal = rewriteInput!({
      url: new URL('https://encountersumatra.com/bookings/123?tag=surf&tag=culture'),
    }) as URL
    expect(enInternal.pathname).toBe('/en/bookings/123')

    const toId = buildAlternateUrls({
      pathname: enInternal.pathname,
      locale: 'en',
      search: enInternal.search,
      hash: normalizeTravelerHash('details'),
    })
    expect(toId.switchPathByLocale.id).toBe(
      '/id/bookings/123?tag=surf&tag=culture#details',
    )

    const idInternal = rewriteInput!({
      url: new URL('https://encountersumatra.com/id/bookings/123?tag=surf&tag=culture'),
    }) as URL
    expect(idInternal.pathname).toBe('/id/bookings/123')

    const toEn = buildAlternateUrls({
      pathname: idInternal.pathname,
      locale: 'id',
      search: idInternal.search,
      hash: normalizeTravelerHash('#details'),
    })
    expect(toEn.switchPathByLocale.en).toBe(
      '/bookings/123?tag=surf&tag=culture#details',
    )

    expect(
      resolveTravelerLiveSwitcherHref({
        pathname: '/en/bookings/123',
        locale: 'en',
        targetLocale: 'id',
        search: '?tag=surf&tag=culture',
        hydratedHash: '#details',
        liveWindowHash: '',
      }),
    ).toBe('/id/bookings/123?tag=surf&tag=culture')

    expect(buildTravelerCookieString('id', false)).toBe(
      'ensu_locale=id; Path=/; SameSite=Lax; Max-Age=31536000',
    )
    expect(buildTravelerCookieString('en', true)).toBe(
      'ensu_locale=en; Path=/; SameSite=Lax; Max-Age=31536000; Secure',
    )
  })

  it('localizes experience titles on booking status and voucher screens with English fallback', () => {
    const exp = {
      titleEn: 'Mentawai Surf Expedition',
      titleId: 'Ekspedisi Selancar Mentawai',
    }
    expect(resolveLocalizedBookingExperienceTitle(exp, 'id', 'Fallback')).toBe(
      'Ekspedisi Selancar Mentawai',
    )
    expect(resolveLocalizedBookingExperienceTitle(exp, 'en', 'Fallback')).toBe(
      'Mentawai Surf Expedition',
    )
    expect(
      resolveLocalizedBookingExperienceTitle(
        { titleEn: 'Mentawai Surf Expedition', titleId: '' },
        'id',
        'Fallback',
      ),
    ).toBe('Mentawai Surf Expedition')
    expect(
      resolveLocalizedBookingExperienceTitle(
        { titleEn: '  Mentawai Surf Expedition  ', titleId: '   ' },
        'id',
        'Fallback',
      ),
    ).toBe('Mentawai Surf Expedition')
    expect(
      resolveLocalizedBookingExperienceTitle(null, 'id', 'Sumatra Experience'),
    ).toBe('Sumatra Experience')
  })
})