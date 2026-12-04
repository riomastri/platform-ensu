import { afterEach, describe, expect, it, vi } from 'vitest'

import type * as DbModule from '@encounter/db'
import {
  experiences as experiencesTable,
  itineraryProducts as itineraryProductsTable,
  provinces as provincesTable,
  regions as regionsTable,
} from '@encounter/db'

import { getRouter } from './router'
import {
  buildSitemapXml,
  handleSitemapRequest,
} from './routes/sitemap[.]xml'
import {
  canonicalAndLegacyRedirectMiddleware,
  csrfServerFnMiddleware,
  localeHeaderMiddleware,
  rootLocalePreferenceMiddleware,
  startInstance,
} from './start'

type FixtureRow = Record<string, unknown>

const { mockDbFixtures, withTenantContextMock } = vi.hoisted(() => {
  const fixtures = {
    regions: [] as FixtureRow[],
    provinces: [] as FixtureRow[],
    experiences: [] as FixtureRow[],
    itineraryProducts: [] as FixtureRow[],
  }
  const withTenantMock = vi.fn(
    async (
      _db: unknown,
      _ctx: { actorRole: string },
      fn: (tx: unknown) => Promise<unknown>,
    ) => {
      const tx = {
        select: () => ({
          from: (table: unknown) => {
            if (table === regionsTable) {
              return Promise.resolve(
                fixtures.regions.map((r) => ({ slug: r.slug })),
              )
            }
            if (table === provincesTable) {
              return Promise.resolve(
                fixtures.provinces.map((p) => ({ slug: p.slug })),
              )
            }
            if (table === experiencesTable) {
              return {
                where: () =>
                  Promise.resolve(
                    fixtures.experiences
                      .filter(
                        (e) =>
                          e.status === 'active' && e.isFrozenSafety === false,
                      )
                      .map((e) => ({ slug: e.slug })),
                  ),
              }
            }
            if (table === itineraryProductsTable) {
              return {
                where: () =>
                  Promise.resolve(
                    fixtures.itineraryProducts
                      .filter((i) => i.isActive === true)
                      .map((i) => ({ slug: i.slug })),
                  ),
              }
            }
            return Promise.resolve([])
          },
        }),
      }
      return fn(tx)
    },
  )
  return {
    mockDbFixtures: fixtures,
    withTenantContextMock: withTenantMock,
  }
})

vi.mock('@encounter/db', async (importOriginal) => {
  const actual = await importOriginal<typeof DbModule>()
  return {
    ...actual,
    db: {},
    withTenantContext: withTenantContextMock,
  }
})

type MiddlewareResult = {
  request: Request
  pathname: string
  context: Record<string, unknown>
  response: Response
}

type TestMiddleware = {
  options: {
    server: (ctx: {
      request: Request
      pathname: string
      context: Record<string, unknown>
      handlerType: 'router' | 'serverFn' | 'api'
      next: (opts?: {
        context?: Record<string, unknown>
      }) => Promise<MiddlewareResult>
    }) => Promise<MiddlewareResult | Response>
  }
}

async function runStartPipeline(
  request: Request,
  options?: { handlerType?: 'router' | 'serverFn' | 'api' },
) {
  const startOptions = await startInstance.getOptions()
  const middlewares = (startOptions.requestMiddleware ??
    []) as unknown as TestMiddleware[]
  const url = new URL(request.url)
  let capturedBody: string | null = null
  const capturedMethod = request.method
  let reachedTerminal = false
  let currentContext: Record<string, unknown> = {}

  const dispatch = async (
    index: number,
    nextCtx?: { context?: Record<string, unknown> },
  ): Promise<MiddlewareResult> => {
    if (nextCtx?.context) {
      currentContext = { ...currentContext, ...nextCtx.context }
    }

    if (index >= middlewares.length) {
      reachedTerminal = true
      if (
        request.method !== 'GET' &&
        request.method !== 'HEAD' &&
        request.body
      ) {
        capturedBody = await request.clone().text()
      }
      return {
        request,
        pathname: url.pathname,
        context: currentContext,
        response: new Response('ok', { status: 200 }),
      }
    }

    const mw = middlewares[index]
    const result = await mw.options.server({
      request,
      pathname: url.pathname,
      context: currentContext,
      handlerType: options?.handlerType ?? 'router',
      next: (opts) => dispatch(index + 1, opts),
    })

    if (result instanceof Response) {
      return {
        request,
        pathname: url.pathname,
        context: currentContext,
        response: result,
      }
    }

    return result
  }

  const finalResult = await dispatch(0)
  return {
    ...finalResult,
    capturedBody,
    capturedMethod,
    reachedTerminal,
  }
}

describe('startInstance middleware ordering and CSRF', () => {
  it('registers the exact 4 middlewares in order with csrfServerFnMiddleware last', async () => {
    const startOptions = await startInstance.getOptions()
    expect(startOptions.requestMiddleware).toEqual([
      canonicalAndLegacyRedirectMiddleware,
      rootLocalePreferenceMiddleware,
      localeHeaderMiddleware,
      csrfServerFnMiddleware,
    ])
  })

  it('enforces csrfServerFnMiddleware on serverFn requests and allows same-origin', async () => {
    const crossSiteReq = new Request('http://localhost:3000/_serverFn/test', {
      method: 'POST',
      headers: {
        'Sec-Fetch-Site': 'cross-site',
      },
      body: JSON.stringify({ hello: 'world' }),
    })
    const blocked = await runStartPipeline(crossSiteReq, {
      handlerType: 'serverFn',
    })
    expect(blocked.response.status).toBe(403)
    expect(blocked.reachedTerminal).toBe(false)

    const sameOriginReq = new Request('http://localhost:3000/_serverFn/test', {
      method: 'POST',
      headers: {
        'Sec-Fetch-Site': 'same-origin',
      },
      body: JSON.stringify({ hello: 'world' }),
    })
    const allowed = await runStartPipeline(sameOriginReq, {
      handlerType: 'serverFn',
    })
    expect(allowed.response.status).toBe(200)
    expect(allowed.reachedTerminal).toBe(true)
    expect(allowed.capturedBody).toBe('{"hello":"world"}')
  })
})

describe('segment-aware exclusions and false-positive protection', () => {
  it.each([
    '/api',
    '/api/auth/session',
    '/webhooks/midtrans',
    '/auth/callback',
    '/auth/callback/google',
    '/admin',
    '/admin/users/',
    '/dashboard',
    '/supplier',
    '/supplier-portal/orders',
    '/operator/tours',
    '/staff/checkin',
    '/backoffice/reports',
    '/.well-known/security.txt',
    '/robots.txt',
    '/sitemap.xml',
    '/favicon.ico',
    '/manifest.webmanifest',
    '/assets/app.js',
    '/_build/client.js',
    '/_serverFn/fn',
  ])('bypasses redirects for excluded path %s', async (path) => {
    const res = await runStartPipeline(new Request(`http://localhost:3000${path}`))
    expect(res.response.status).toBe(200)
    expect(res.reachedTerminal).toBe(true)
  })

  it.each(['/supplier-news', '/bookings-help', '/admin-news'])(
    'treats %s as public and canonicalizes trailing slashes',
    async (path) => {
      const clean = await runStartPipeline(
        new Request(`http://localhost:3000${path}`),
      )
      expect(clean.response.status).toBe(200)
      expect(clean.context.locale).toBe('en')
      expect(clean.response.headers.get('Cache-Control')).toBeNull()

      const slashed = await runStartPipeline(
        new Request(`http://localhost:3000${path}/`),
      )
      expect(slashed.response.status).toBe(301)
      expect(slashed.response.headers.get('Location')).toBe(path)
    },
  )
})

describe('HTTP method guard', () => {
  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])(
    'passes %s through without redirect and preserves method and body',
    async (method) => {
      const body = method === 'OPTIONS' ? undefined : '{"key":"value"}'
      const req = new Request('http://localhost:3000/en', {
        method,
        body,
      })
      const res = await runStartPipeline(req)
      expect(res.response.status).toBe(200)
      expect(res.reachedTerminal).toBe(true)
      expect(res.capturedMethod).toBe(method)
      if (body) {
        expect(res.capturedBody).toBe(body)
      }
    },
  )

  it('does not redirect POST / with ensu_locale=id', async () => {
    const req = new Request('http://localhost:3000/', {
      method: 'POST',
      headers: { Cookie: 'ensu_locale=id' },
      body: 'payload=1',
    })
    const res = await runStartPipeline(req)
    expect(res.response.status).toBe(200)
    expect(res.reachedTerminal).toBe(true)
    expect(res.capturedBody).toBe('payload=1')
    expect(res.response.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('passes POST /en through without redirect and sets Cache-Control: private, no-store', async () => {
    const req = new Request('http://localhost:3000/en', {
      method: 'POST',
      body: 'payload=en',
    })
    const res = await runStartPipeline(req)
    expect(res.response.status).toBe(200)
    expect(res.reachedTerminal).toBe(true)
    expect(res.capturedMethod).toBe('POST')
    expect(res.capturedBody).toBe('payload=en')
    expect(res.response.headers.get('Cache-Control')).toBe('private, no-store')
  })
})

describe('exact root / cookie preference', () => {
  it('redirects 302 to /id when ensu_locale=id and preserves duplicate query params', async () => {
    const req = new Request(
      'http://localhost:3000/?tag=surf&tag=culture&adults=2',
      {
        headers: { Cookie: 'ensu_locale=id' },
      },
    )
    const res = await runStartPipeline(req)
    expect(res.response.status).toBe(302)
    expect(res.response.headers.get('Location')).toBe(
      '/id?tag=surf&tag=culture&adults=2',
    )
    expect(res.response.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it.each<Array<{ label: string; headers: Record<string, string> }>[number]>([
    { label: 'missing cookie', headers: {} },
    { label: 'ensu_locale=en', headers: { Cookie: 'ensu_locale=en' } },
    { label: 'invalid cookie', headers: { Cookie: 'ensu_locale=fr' } },
    {
      label: 'Accept-Language id without cookie',
      headers: { 'Accept-Language': 'id-ID,id;q=0.9' },
    },
    {
      label: 'legacy locale=id cookie',
      headers: { Cookie: 'locale=id' },
    },
  ])('renders English on / for $label with private, no-store', async ({ headers }) => {
    const req = new Request('http://localhost:3000/', { headers })
    const res = await runStartPipeline(req)
    expect(res.response.status).toBe(200)
    expect(res.context.locale).toBe('en')
    expect(res.response.headers.get('Cache-Control')).toBe('private, no-store')
  })
})

describe('/en canonical redirects', () => {
  it('redirects /en, /en/, and /en// 301 to / with ensu_locale=en cookie and private, no-store', async () => {
    for (const path of ['/en', '/en/', '/en//']) {
      const res = await runStartPipeline(
        new Request(`http://localhost:3000${path}?tag=surf&tag=culture`, {
          headers: { Cookie: 'ensu_locale=id' },
        }),
      )
      expect(res.response.status).toBe(301)
      expect(res.response.headers.get('Location')).toBe(
        '/?tag=surf&tag=culture',
      )
      expect(res.response.headers.get('Cache-Control')).toBe(
        'private, no-store',
      )
      expect(res.response.headers.get('Set-Cookie')).toBe(
        'ensu_locale=en; Path=/; SameSite=Lax; Max-Age=31536000',
      )
    }
  })

  it.each([
    '/en//evil.com',
    '/en///evil.com',
    '/en/\\evil.com',
    '//evil.com/',
  ])(
    'prevents protocol-relative open redirect on %s and redirects same-origin to /evil.com',
    async (maliciousPath) => {
      const res = await runStartPipeline(
        new Request(`http://localhost:3000${maliciousPath}`),
      )
      expect(res.response.status).toBe(301)
      const location = res.response.headers.get('Location')
      expect(location).toBe('/evil.com')
      expect(location?.startsWith('//')).toBe(false)
    },
  )

  it('adds Secure flag on HTTPS /en redirect', async () => {
    const res = await runStartPipeline(new Request('https://ensu.id/en'))
    expect(res.response.status).toBe(301)
    expect(res.response.headers.get('Set-Cookie')).toContain('; Secure')
  })

  it('redirects /en/* in a single 301 hop without setting ensu_locale cookie', async () => {
    const res = await runStartPipeline(
      new Request(
        'http://localhost:3000/en/experiences/mentawai/?tag=surf&tag=culture',
      ),
    )
    expect(res.response.status).toBe(301)
    expect(res.response.headers.get('Location')).toBe(
      '/experiences/mentawai?tag=surf&tag=culture',
    )
    expect(res.response.headers.get('Set-Cookie')).toBeNull()

    const legacyFromEn = await runStartPipeline(
      new Request('http://localhost:3000/en/our-destination/?utm=test'),
    )
    expect(legacyFromEn.response.status).toBe(301)
    expect(legacyFromEn.response.headers.get('Location')).toBe(
      '/destinations/west-sumatra?utm=test',
    )
  })
})

describe('legacy 301 redirects and trailing slashes', () => {
  it.each([
    [
      '/12days-mentawai-tribe-orangutan-toba-lake',
      '/experiences/12-days-mentawai-orangutan-toba-expedition',
    ],
    [
      '/15-days-holiday-mentawai-orangutan-pulauweh',
      '/experiences/15-days-mentawai-orangutan-pulau-weh',
    ],
    [
      '/private-driver-sumatra?tag=surf&tag=culture',
      '/experiences?category=private-transfer&tag=surf&tag=culture',
    ],
    ['/our-destination/', '/destinations/west-sumatra'],
    ['/about-us', '/'],
  ])('redirects legacy %s -> %s in 1 hop', async (from, expected) => {
    const res = await runStartPipeline(
      new Request(`http://localhost:3000${from}`),
    )
    expect(res.response.status).toBe(301)
    expect(res.response.headers.get('Location')).toBe(expected)
  })

  it('strips non-root trailing slashes for GET and HEAD', async () => {
    for (const method of ['GET', 'HEAD']) {
      const res = await runStartPipeline(
        new Request('http://localhost:3000/experiences/mentawai/?adults=2', {
          method,
        }),
      )
      expect(res.response.status).toBe(301)
      expect(res.response.headers.get('Location')).toBe(
        '/experiences/mentawai?adults=2',
      )
    }
  })
  it('strips repeated non-root trailing slashes in a single 301 hop', async () => {
    const res = await runStartPipeline(
      new Request(
        'http://localhost:3000/experiences///?tag=surf&tag=culture',
      ),
    )
    expect(res.response.status).toBe(301)
    expect(res.response.headers.get('Location')).toBe(
      '/experiences?tag=surf&tag=culture',
    )
  })
})

describe('Indonesian segment collision guard', () => {
  it.each([
    ['/id/experiences', '/id/pengalaman'],
    ['/id/experiences/', '/id/pengalaman'],
    ['/id/experiences///', '/id/pengalaman'],
    ['/id/experiences/mentawai/', '/id/pengalaman/mentawai'],
    ['/id/destinations/west-sumatra/', '/id/destinasi/west-sumatra'],
    ['/id/itineraries/sumatra-loop', '/id/itinerari/sumatra-loop'],
  ])('normalizes %s -> %s in a single 301 hop', async (from, expected) => {
    const res = await runStartPipeline(
      new Request(`http://localhost:3000${from}?tag=a&tag=b`),
    )
    expect(res.response.status).toBe(301)
    expect(res.response.headers.get('Location')).toBe(`${expected}?tag=a&tag=b`)
  })

  it.each([
    '/id/auth',
    '/id/bookings',
    '/id/checkout/bk_123',
    '/id/payments/pay_123',
  ])('leaves Indonesian transactional path %s untouched', async (path) => {
    const res = await runStartPipeline(
      new Request(`http://localhost:3000${path}`),
    )
    expect(res.response.status).toBe(200)
    expect(res.context.locale).toBe('id')
  })
})

describe('cache headers and deep-link URL precedence', () => {
  it.each([
    { path: '/experiences/mentawai', locale: 'en', cookie: 'ensu_locale=id' },
    { path: '/id', locale: 'id', cookie: 'ensu_locale=en' },
    { path: '/id/pengalaman/mentawai', locale: 'id', cookie: 'ensu_locale=en' },
    { path: '/id/destinasi/west-sumatra', locale: 'id', cookie: '' },
    { path: '/id/itinerari/sumatra-loop', locale: 'id', cookie: '' },
  ])(
    'keeps public discovery route $path URL-cacheable with locale=$locale',
    async ({ path, locale, cookie }) => {
      const res = await runStartPipeline(
        new Request(`http://localhost:3000${path}`, {
          headers: cookie ? { Cookie: cookie } : {},
        }),
      )
      expect(res.response.status).toBe(200)
      expect(res.context.locale).toBe(locale)
      expect(res.response.headers.get('Cache-Control')).toBeNull()
      expect(res.response.headers.get('Vary')).toBeNull()
    },
  )

  it.each([
    '/auth',
    '/id/auth',
    '/bookings',
    '/id/bookings',
    '/checkout/123',
    '/id/checkout/123',
    '/payments/123',
    '/id/payments/123',
    '/admin',
    '/admin/settings',
    '/dashboard',
    '/supplier',
    '/supplier-portal/orders',
    '/operator',
    '/staff',
    '/backoffice',
  ])('marks transactional/internal path %s private, no-store', async (path) => {
    const res = await runStartPipeline(
      new Request(`http://localhost:3000${path}`),
    )
    expect(res.response.status).toBe(200)
    expect(res.response.headers.get('Cache-Control')).toBe('private, no-store')
  })
})

describe('router.tsx rewrite.input and rewrite.output', () => {
  it('configures trailingSlash: "never" and round-trips public <-> internal URLs', () => {
    const router = getRouter()
    expect(router.options.trailingSlash).toBe('never')
    const rewrite = router.options.rewrite
    expect(rewrite?.input).toBeTypeOf('function')
    expect(rewrite?.output).toBeTypeOf('function')

    const input = rewrite!.input!
    const output = rewrite!.output!

    const cases: Array<[string, string]> = [
      ['/', '/en'],
      ['/experiences/mentawai?tag=a&tag=b#map', '/en/experiences/mentawai?tag=a&tag=b#map'],
      ['/id', '/id'],
      ['/id/pengalaman/mentawai?adults=2#top', '/id/experiences/mentawai?adults=2#top'],
      ['/id/destinasi/west-sumatra', '/id/destinations/west-sumatra'],
      ['/id/itinerari/sumatra-loop', '/id/itineraries/sumatra-loop'],
      ['/auth?next=%2Fbookings', '/en/auth?next=%2Fbookings'],
      ['/id/bookings', '/id/bookings'],
      ['/id/checkout/bk_1', '/id/checkout/bk_1'],
      ['/id/payments/pay_1', '/id/payments/pay_1'],
    ]

    for (const [publicHref, internalHref] of cases) {
      const inResult = input({ url: new URL(`https://ensu.id${publicHref}`) }) as URL
      expect(`${inResult.pathname}${inResult.search}${inResult.hash}`).toBe(
        internalHref,
      )

      const outResult = output({
        url: new URL(`https://ensu.id${internalHref}`),
      }) as URL
      expect(`${outResult.pathname}${outResult.search}${outResult.hash}`).toBe(
        publicHref,
      )
    }
  })

  it('preserves /en without /en/en duplication and leaves excluded paths untouched', () => {
    const router = getRouter()
    const input = router.options.rewrite!.input!
    const output = router.options.rewrite!.output!

    const enPassThrough = input({ url: new URL('https://ensu.id/en') }) as URL
    expect(enPassThrough.pathname).toBe('/en')

    const enSubPassThrough = input({
      url: new URL('https://ensu.id/en/experiences/mentawai'),
    }) as URL
    expect(enSubPassThrough.pathname).toBe('/en/experiences/mentawai')

    for (const excluded of ['/api/health', '/admin/users/', '/_serverFn/test']) {
      const inRes = input({ url: new URL(`https://ensu.id${excluded}`) }) as URL
      expect(inRes.pathname).toBe(excluded)

      const outRes = output({
        url: new URL(`https://ensu.id${excluded}`),
      }) as URL
      expect(outRes.pathname).toBe(excluded)
    }
  })
})

describe('Phase 7 /sitemap.xml server route and middleware integration', () => {
  const originalAppUrl = process.env.APP_URL
  const originalNodeEnv = process.env.NODE_ENV

  afterEach(() => {
    process.env.APP_URL = originalAppUrl
    process.env.NODE_ENV = originalNodeEnv
    withTenantContextMock.mockClear()
    mockDbFixtures.regions = []
    mockDbFixtures.provinces = []
    mockDbFixtures.experiences = []
    mockDbFixtures.itineraryProducts = []
  })

  it('passes /sitemap.xml through start middleware without locale redirect or Vary: Cookie even with ensu_locale=id', async () => {
    const res = await runStartPipeline(
      new Request('https://encountersumatra.com/sitemap.xml', {
        method: 'GET',
        headers: { cookie: 'ensu_locale=id' },
      }),
    )

    expect(res.reachedTerminal).toBe(true)
    expect(res.response.status).toBe(200)
    expect(res.response.headers.get('location')).toBeNull()
    expect(res.response.headers.get('vary')).toBeNull()
  })

  it('emits valid UTF-8 XML with validated APP_URL, static listings, published entities, region precedence, and reciprocal hreflang', async () => {
    process.env.APP_URL = 'https://encountersumatra.com'
    process.env.NODE_ENV = 'production'

    mockDbFixtures.regions = [{ slug: 'west-sumatra' }, { slug: 'mentawai' }]
    mockDbFixtures.provinces = [
      { slug: 'west-sumatra' },
      { slug: 'aceh' },
    ]
    mockDbFixtures.experiences = [
      { slug: 'mentawai-surf', status: 'active', isFrozenSafety: false },
      { slug: 'paused-exp', status: 'paused', isFrozenSafety: false },
      { slug: 'pending-exp', status: 'pending_review', isFrozenSafety: false },
      { slug: 'frozen-exp', status: 'active', isFrozenSafety: true },
    ]
    mockDbFixtures.itineraryProducts = [
      { slug: 'west-sumatra-7d', isActive: true },
      { slug: 'inactive-itin', isActive: false },
    ]

    const getRes = await handleSitemapRequest('GET')
    expect(getRes.status).toBe(200)
    expect(getRes.headers.get('content-type')).toBe(
      'application/xml; charset=utf-8',
    )
    expect(getRes.headers.get('cache-control')).toBe(
      'public, max-age=300, s-maxage=300',
    )
    expect(getRes.headers.get('vary')).toBeNull()
    expect(withTenantContextMock).toHaveBeenCalledWith(
      expect.anything(),
      {
        actorRole: 'anonymous',
        visitorSessionHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      },
      expect.any(Function),
    )

    const xml = await getRes.text()
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true)
    expect(xml).toContain('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"')
    expect(xml).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"')

    const locs = Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g)).map(
      (m) => m[1],
    )

    // Expected static & published entity URLs
    const expectedLocs = [
      'https://encountersumatra.com/',
      'https://encountersumatra.com/id',
      'https://encountersumatra.com/experiences',
      'https://encountersumatra.com/id/pengalaman',
      'https://encountersumatra.com/experiences/mentawai-surf',
      'https://encountersumatra.com/id/pengalaman/mentawai-surf',
      'https://encountersumatra.com/destinations/west-sumatra',
      'https://encountersumatra.com/id/destinasi/west-sumatra',
      'https://encountersumatra.com/destinations/mentawai',
      'https://encountersumatra.com/id/destinasi/mentawai',
      'https://encountersumatra.com/destinations/aceh',
      'https://encountersumatra.com/id/destinasi/aceh',
      'https://encountersumatra.com/itineraries/west-sumatra-7d',
      'https://encountersumatra.com/id/itinerari/west-sumatra-7d',
    ]

    expect(locs).toEqual(expectedLocs)
    // Region-vs-province collision deduplicated
    expect(
      locs.filter(
        (loc) =>
          loc === 'https://encountersumatra.com/destinations/west-sumatra',
      ),
    ).toHaveLength(1)

    // Non-existent listing routes, unpublished entities, and inactive locales must NEVER appear
    for (const forbidden of [
      '<loc>https://encountersumatra.com/destinations</loc>',
      '<loc>https://encountersumatra.com/id/destinasi</loc>',
      '<loc>https://encountersumatra.com/itineraries</loc>',
      '<loc>https://encountersumatra.com/id/itinerari</loc>',
      'paused-exp',
      'pending-exp',
      'frozen-exp',
      'inactive-itin',
      'unresolvable-slug',
      '/fr/',
      '/es/',
      '/de/',
      '/en/',
    ]) {
      expect(xml).not.toContain(forbidden)
    }

    // Every <url> block has reciprocal en, id, and x-default -> en
    const urlBlocks = xml.match(/<url>[\s\S]*?<\/url>/g) ?? []
    expect(urlBlocks).toHaveLength(expectedLocs.length)
    for (const block of urlBlocks) {
      expect(block).toContain('hreflang="en"')
      expect(block).toContain('hreflang="id"')
      expect(block).toContain('hreflang="x-default"')
    }

    const headRes = await handleSitemapRequest('HEAD')
    expect(headRes.status).toBe(200)
    expect(headRes.headers.get('content-type')).toBe(
      'application/xml; charset=utf-8',
    )
    expect(await headRes.text()).toBe('')
  })

  it('escapes XML special characters, deduplicates entries, and omits excluded/noindex paths', () => {
    const xml = buildSitemapXml('https://encountersumatra.com', [
      {
        enInternalPath: '/en/experiences/surf&dive',
        idInternalPath: '/id/experiences/surf&dive',
      },
      {
        enInternalPath: '/en/experiences/surf&dive',
        idInternalPath: '/id/experiences/surf&dive',
      },
      {
        enInternalPath: '/en/auth',
        idInternalPath: '/id/auth',
      },
      {
        enInternalPath: '/en/bookings',
        idInternalPath: '/id/bookings',
      },
      {
        enInternalPath: '/admin/catalog',
        idInternalPath: '/admin/catalog',
      },
      {
        enInternalPath: '/supplier/orders',
        idInternalPath: '/supplier/orders',
      },
    ])

    expect(xml).toContain(
      '<loc>https://encountersumatra.com/experiences/surf&amp;dive</loc>',
    )
    expect(
      xml.match(
        /<loc>https:\/\/encountersumatra\.com\/experiences\/surf&amp;dive<\/loc>/g,
      ),
    ).toHaveLength(1)
    expect(xml).not.toContain('/auth')
    expect(xml).not.toContain('/bookings')
    expect(xml).not.toContain('/admin')
    expect(xml).not.toContain('/supplier')
  })
})
