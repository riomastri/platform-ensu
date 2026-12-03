import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  db,
  experiences,
  itineraryProducts,
  organization,
  provinces,
  regions,
  suppliers,
  transitHubs,
  user,
} from '@encounter/db'
import { expect, test } from '@playwright/test'
import type { APIRequestContext, Page } from '@playwright/test'
import { eq, inArray, like } from 'drizzle-orm'

function ensureLocalTestEnvLoaded() {
  if (process.env.DATABASE_URL && process.env.APP_URL) return
  for (const candidate of [
    resolve(process.cwd(), '.env.local'),
    resolve(process.cwd(), '../../.env.local'),
    resolve(process.cwd(), '.env'),
    resolve(process.cwd(), '../../.env'),
  ]) {
    if (existsSync(candidate) && typeof process.loadEnvFile === 'function') {
      process.loadEnvFile(candidate)
    }
  }
}

ensureLocalTestEnvLoaded()

const RUN_ID = `e2e-i18n-${Date.now().toString(36)}`
const FIXTURE_ORG_ID = `${RUN_ID}-org`
const FIXTURE_PROVINCE_SLUG = `${RUN_ID}-prov`
const FIXTURE_REGION_SLUG = `${RUN_ID}-region`
const FIXTURE_EXP_ACTIVE_SLUG = `${RUN_ID}-exp-active`
const FIXTURE_EXP_FROZEN_SLUG = `${RUN_ID}-exp-frozen`
const FIXTURE_ITIN_ACTIVE_SLUG = `${RUN_ID}-itin-active`
const FIXTURE_ITIN_INACTIVE_SLUG = `${RUN_ID}-itin-inactive`
const FIXTURE_HUB_CODE = `${RUN_ID.toUpperCase()}-HUB`
const FIXTURE_TRAVELER_EMAIL = `${RUN_ID}-traveler@encountersumatra.test`
const FIXTURE_TRAVELER_PASSWORD = 'Password123!'

let seededIds: {
  provinceId?: string
  regionId?: string
  transitHubId?: string
  supplierId?: string
  expActiveId?: string
  expFrozenId?: string
  itinActiveId?: string
  itinInactiveId?: string
  dbAvailable: boolean
} = { dbAvailable: false }

function getExpectedAppOrigin(): string {
  const raw = process.env.APP_URL?.trim() || 'http://localhost:3000'
  return new URL(raw).origin
}

async function signUpAndSignInTraveler(page: Page, email: string) {
  const res = await page.request.post('/api/auth/sign-up/email', {
    headers: {
      Origin: getExpectedAppOrigin(),
    },
    data: {
      name: 'E2E Multilingual Traveler',
      email,
      password: FIXTURE_TRAVELER_PASSWORD,
    },
  })
  expect(res.status(), await res.text()).toBe(200)
}

function getHeader(
  res: { headersArray: () => Array<{ name: string; value: string }> },
  name: string,
): string {
  const target = name.toLowerCase()
  return (
    res.headersArray().find((h) => h.name.toLowerCase() === target)?.value ?? ''
  )
}

async function getRawNoRedirect(
  request: APIRequestContext,
  path: string,
  headers?: Record<string, string>,
) {
  return request.get(path, {
    maxRedirects: 0,
    headers,
  })
}

async function headRawNoRedirect(
  request: APIRequestContext,
  path: string,
  headers?: Record<string, string>,
) {
  return request.head(path, {
    maxRedirects: 0,
    headers,
  })
}

test.describe('Phase 8: Multilingual Routing Full E2E Suite', () => {
  test.beforeAll(async () => {
    try {
      const [prov] = await db
        .insert(provinces)
        .values({
          slug: FIXTURE_PROVINCE_SLUG,
          nameId: 'Sumatera Barat Uji',
          nameEn: 'West Sumatra Test',
          expansionWave: 1,
          isBookable: true,
        })
        .returning({ id: provinces.id })

      const [reg] = await db
        .insert(regions)
        .values({
          provinceId: prov.id,
          slug: FIXTURE_REGION_SLUG,
          nameId: 'Mentawai Uji',
          nameEn: 'Mentawai Test',
          adminType: 'kabupaten',
          expansionWave: 1,
        })
        .returning({ id: regions.id })

      const [hub] = await db
        .insert(transitHubs)
        .values({
          provinceId: prov.id,
          hubType: 'airport',
          code: FIXTURE_HUB_CODE,
          name: 'Minangkabau Test Hub',
          geom: 'SRID=4326;POINT(100.2806 -0.7869)',
          weatherZoneId: 'ID-SB-TEST',
          requiresHMinus1: false,
        })
        .returning({ id: transitHubs.id })

      await db.insert(organization).values({
        id: FIXTURE_ORG_ID,
        name: `Test Supplier Org ${RUN_ID}`,
        slug: `${RUN_ID}-org`,
        createdAt: new Date(),
      })

      const [sup] = await db
        .insert(suppliers)
        .values({
          organizationId: FIXTURE_ORG_ID,
          displayName: 'E2E Test Operator',
          kybStatus: 'APPROVED',
          isActive: true,
          bankAccountSettlementId: 'TEST-BANK-001',
        })
        .returning({ id: suppliers.id })

      const [expActive] = await db
        .insert(experiences)
        .values({
          supplierId: sup.id,
          regionId: reg.id,
          transitHubId: hub.id,
          slug: FIXTURE_EXP_ACTIVE_SLUG,
          category: 'nature-adventure',
          titleId: 'Selancar Mentawai Uji',
          titleEn: 'Mentawai Surf Test',
          summaryId: 'Ringkasan selancar Mentawai.',
          summaryEn: 'Mentawai surf summary.',
          operatorTier: '1P',
          basePriceIdr: 1_500_000,
          inventoryMode: 'PER_PAX',
          capacityBasis: 'PAX',
          minimumAdvanceHours: 24,
          defaultActivityEndTimeWib: '16:00:00',
          status: 'active',
          isFrozenSafety: false,
        })
        .returning({ id: experiences.id })

      const [expFrozen] = await db
        .insert(experiences)
        .values({
          supplierId: sup.id,
          regionId: reg.id,
          transitHubId: hub.id,
          slug: FIXTURE_EXP_FROZEN_SLUG,
          category: 'nature-adventure',
          titleId: 'Selancar Beku Uji',
          titleEn: 'Mentawai Frozen Test',
          summaryId: 'Tidak boleh tampil di sitemap.',
          summaryEn: 'Must not appear in sitemap.',
          operatorTier: '1P',
          basePriceIdr: 1_500_000,
          inventoryMode: 'PER_PAX',
          capacityBasis: 'PAX',
          minimumAdvanceHours: 24,
          defaultActivityEndTimeWib: '16:00:00',
          status: 'active',
          isFrozenSafety: true,
        })
        .returning({ id: experiences.id })

      const [itinActive] = await db
        .insert(itineraryProducts)
        .values({
          slug: FIXTURE_ITIN_ACTIVE_SLUG,
          titleId: 'Itinerari Aktif Uji',
          titleEn: 'Active Test Itinerary',
          summaryId: 'Ringkasan aktif.',
          summaryEn: 'Active summary.',
          priceIdr: 150_000,
          isActive: true,
        })
        .returning({ id: itineraryProducts.id })

      const [itinInactive] = await db
        .insert(itineraryProducts)
        .values({
          slug: FIXTURE_ITIN_INACTIVE_SLUG,
          titleId: 'Itinerari Nonaktif Uji',
          titleEn: 'Inactive Test Itinerary',
          summaryId: 'Ringkasan nonaktif.',
          summaryEn: 'Inactive summary.',
          priceIdr: 150_000,
          isActive: false,
        })
        .returning({ id: itineraryProducts.id })

      seededIds = {
        provinceId: prov.id,
        regionId: reg.id,
        transitHubId: hub.id,
        supplierId: sup.id,
        expActiveId: expActive.id,
        expFrozenId: expFrozen.id,
        itinActiveId: itinActive.id,
        itinInactiveId: itinInactive.id,
        dbAvailable: true,
      }
    } catch (error) {
      throw new Error(
        `Local test DB fixture setup failed: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  })

  test.afterAll(async () => {
    if (!seededIds.dbAvailable) return

    const expIds = [seededIds.expActiveId, seededIds.expFrozenId].filter(
      (id): id is string => Boolean(id),
    )
    if (expIds.length > 0) {
      await db.delete(experiences).where(inArray(experiences.id, expIds))
    }

    const itinIds = [seededIds.itinActiveId, seededIds.itinInactiveId].filter(
      (id): id is string => Boolean(id),
    )
    if (itinIds.length > 0) {
      await db
        .delete(itineraryProducts)
        .where(inArray(itineraryProducts.id, itinIds))
    }

    if (seededIds.supplierId) {
      await db.delete(suppliers).where(eq(suppliers.id, seededIds.supplierId))
    }
    await db.delete(organization).where(eq(organization.id, FIXTURE_ORG_ID))
    if (seededIds.transitHubId) {
      await db
        .delete(transitHubs)
        .where(eq(transitHubs.id, seededIds.transitHubId))
    }
    if (seededIds.regionId) {
      await db.delete(regions).where(eq(regions.id, seededIds.regionId))
    }
    if (seededIds.provinceId) {
      await db.delete(provinces).where(eq(provinces.id, seededIds.provinceId))
    }

    await db.delete(user).where(like(user.email, `${RUN_ID}%`))
  })

  test('1 & 3 & 14 & 15. Unprefixed EN, /id public routes, typed <Link>, SSR <html lang>, canonical & hreflang', async ({
    page,
    request,
  }) => {
    const appOrigin = getExpectedAppOrigin()
    const pairs: Array<{
      enPath: string
      idPath: string
    }> = [
      { enPath: '/', idPath: '/id' },
      { enPath: '/experiences', idPath: '/id/pengalaman' },
      {
        enPath: `/experiences/${FIXTURE_EXP_ACTIVE_SLUG}`,
        idPath: `/id/pengalaman/${FIXTURE_EXP_ACTIVE_SLUG}`,
      },
      {
        enPath: `/destinations/${FIXTURE_REGION_SLUG}`,
        idPath: `/id/destinasi/${FIXTURE_REGION_SLUG}`,
      },
      {
        enPath: `/itineraries/${FIXTURE_ITIN_ACTIVE_SLUG}`,
        idPath: `/id/itinerari/${FIXTURE_ITIN_ACTIVE_SLUG}`,
      },
    ]

    for (const pair of pairs) {
      const enRes = await getRawNoRedirect(request, pair.enPath)
      expect(enRes.status()).toBe(200)
      const enHtml = await enRes.text()
      expect(enHtml).toMatch(/<html[^>]*\blang="en"/)
      expect(enHtml).toContain(
        `<link rel="canonical" href="${appOrigin}${pair.enPath}"`,
      )
      expect(enHtml).toContain(
        `<link rel="alternate" hrefLang="en" href="${appOrigin}${pair.enPath}"`,
      )
      expect(enHtml).toContain(
        `<link rel="alternate" hrefLang="id" href="${appOrigin}${pair.idPath}"`,
      )
      expect(enHtml).toContain(
        `<link rel="alternate" hrefLang="x-default" href="${appOrigin}${pair.enPath}"`,
      )

      const idRes = await getRawNoRedirect(request, pair.idPath)
      expect(idRes.status()).toBe(200)
      const idHtml = await idRes.text()
      expect(idHtml).toMatch(/<html[^>]*\blang="id"/)
      expect(idHtml).toContain(
        `<link rel="canonical" href="${appOrigin}${pair.idPath}"`,
      )
      expect(idHtml).toContain(
        `<link rel="alternate" hrefLang="en" href="${appOrigin}${pair.enPath}"`,
      )
      expect(idHtml).toContain(
        `<link rel="alternate" hrefLang="id" href="${appOrigin}${pair.idPath}"`,
      )
      expect(idHtml).toContain(
        `<link rel="alternate" hrefLang="x-default" href="${appOrigin}${pair.enPath}"`,
      )
    }

    const consoleErrors: string[] = []
    page.on('pageerror', (err) => consoleErrors.push(err.message))

    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')

    const navExpLink = page
      .locator('header a[href="/experiences"], nav a[href="/experiences"]')
      .first()
    await expect(navExpLink).toBeVisible()
    await expect(navExpLink).toHaveAttribute('href', '/experiences')
    expect(await page.locator('a[href^="/en"]').count()).toBe(0)

    await navExpLink.click()
    await expect(page).toHaveURL(`${appOrigin}/experiences`)
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')

    await page.goto('/id')
    await expect(page.locator('html')).toHaveAttribute('lang', 'id')
    const idNavExpLink = page
      .locator('header a[href="/id/pengalaman"], nav a[href="/id/pengalaman"]')
      .first()
    await expect(idNavExpLink).toBeVisible()
    await idNavExpLink.click()
    await expect(page).toHaveURL(`${appOrigin}/id/pengalaman`)
    await expect(page.locator('html')).toHaveAttribute('lang', 'id')
    expect(consoleErrors).toEqual([])
  })

  test('4. Deep-link URL locale wins over stale ensu_locale cookie', async ({
    request,
  }) => {
    const enWithIdCookie = await getRawNoRedirect(
      request,
      `/experiences/${FIXTURE_EXP_ACTIVE_SLUG}`,
      { Cookie: 'ensu_locale=id' },
    )
    expect(enWithIdCookie.status()).toBe(200)
    expect(await enWithIdCookie.text()).toMatch(/<html[^>]*\blang="en"/)

    const idWithEnCookie = await getRawNoRedirect(
      request,
      `/id/pengalaman/${FIXTURE_EXP_ACTIVE_SLUG}`,
      { Cookie: 'ensu_locale=en' },
    )
    expect(idWithEnCookie.status()).toBe(200)
    expect(await idWithEnCookie.text()).toMatch(/<html[^>]*\blang="id"/)
  })

  test('5 & 6. Exact root-only cookie redirect, duplicate query preservation & header hygiene', async ({
    request,
  }) => {
    const rootIdGet = await getRawNoRedirect(
      request,
      '/?tag=surf&tag=culture',
      { Cookie: 'ensu_locale=id' },
    )
    expect(rootIdGet.status()).toBe(302)
    expect(rootIdGet.headers().location).toBe('/id?tag=surf&tag=culture')
    expect(rootIdGet.headers()['cache-control']).toBe('private, no-store')

    const rootIdHead = await headRawNoRedirect(
      request,
      '/?tag=surf&tag=culture',
      { Cookie: 'ensu_locale=id' },
    )
    expect(rootIdHead.status()).toBe(302)
    expect(rootIdHead.headers().location).toBe('/id?tag=surf&tag=culture')
    expect(rootIdHead.headers()['cache-control']).toBe('private, no-store')

    const headerVariants: Array<Record<string, string> | undefined> = [
      undefined,
      { Cookie: 'ensu_locale=en' },
      { Cookie: 'ensu_locale=fr' },
      { 'Accept-Language': 'id-ID,id;q=0.9' },
      { Cookie: 'locale=id' },
    ]
    for (const headers of headerVariants) {
      const res = await getRawNoRedirect(request, '/', headers)
      expect(res.status(), await res.text()).toBe(200)
      expect(res.headers()['cache-control']).toBe('private, no-store')
      expect(await res.text()).toMatch(/<html[^>]*\blang="en"/)
    }
  })

  test('7, 8, 9, 10, 11 & 26. /en redirects, legacy 301s, trailing slashes, Indonesian collision & non-GET/HEAD pass-through', async ({
    request,
  }) => {
    for (const enRootPath of [
      '/en?tag=surf&tag=culture',
      '/en/?tag=surf&tag=culture',
    ]) {
      const res = await getRawNoRedirect(request, enRootPath, {
        Cookie: 'ensu_locale=id',
      })
      expect(res.status()).toBe(301)
      expect(res.headers().location).toBe('/?tag=surf&tag=culture')
      expect(res.headers()['cache-control']).toBe('private, no-store')
      expect(res.headers()['set-cookie']).toContain('ensu_locale=en')
    }

    const enDeepGet = await getRawNoRedirect(
      request,
      '/en/experiences?tag=surf&tag=culture',
    )
    expect(enDeepGet.status()).toBe(301)
    expect(enDeepGet.headers().location).toBe(
      '/experiences?tag=surf&tag=culture',
    )
    expect(enDeepGet.headers()['set-cookie']).toBeUndefined()

    const enDeepHead = await headRawNoRedirect(
      request,
      `/en/experiences/${FIXTURE_EXP_ACTIVE_SLUG}`,
    )
    expect(enDeepHead.status()).toBe(301)
    expect(enDeepHead.headers().location).toBe(
      `/experiences/${FIXTURE_EXP_ACTIVE_SLUG}`,
    )

    const legacyCases: Array<[string, string]> = [
      [
        '/12days-mentawai-tribe-orangutan-toba-lake?tag=surf&tag=culture',
        '/experiences/12-days-mentawai-orangutan-toba-expedition?tag=surf&tag=culture',
      ],
      [
        '/15-days-holiday-mentawai-orangutan-pulauweh?tag=surf&tag=culture',
        '/experiences/15-days-mentawai-orangutan-pulau-weh?tag=surf&tag=culture',
      ],
      [
        '/private-driver-sumatra?tag=surf&tag=culture',
        '/experiences?category=private-transfer&tag=surf&tag=culture',
      ],
      [
        '/our-destination?tag=surf&tag=culture',
        '/destinations/west-sumatra?tag=surf&tag=culture',
      ],
      ['/about-us?tag=surf&tag=culture', '/?tag=surf&tag=culture'],
    ]
    for (const [fromPath, expectedLocation] of legacyCases) {
      const res = await getRawNoRedirect(request, fromPath)
      expect(res.status()).toBe(301)
      expect(res.headers().location).toBe(expectedLocation)
    }

    const slashRes = await getRawNoRedirect(request, '/experiences/')
    expect(slashRes.status()).toBe(301)
    expect(slashRes.headers().location).toBe('/experiences')

    const collisionCases: Array<[string, string]> = [
      ['/id/experiences/', '/id/pengalaman'],
      ['/id/destinations/padang/', '/id/destinasi/padang'],
      [
        '/id/itineraries/example/?tab=details',
        '/id/itinerari/example?tab=details',
      ],
    ]
    for (const [fromPath, expectedLocation] of collisionCases) {
      const res = await getRawNoRedirect(request, fromPath)
      expect(res.status()).toBe(301)
      expect(res.headers().location).toBe(expectedLocation)
    }

    for (const idTransactionalPath of [
      '/id/auth',
      '/id/bookings',
      '/id/checkout/123',
      '/id/payments/123',
    ]) {
      const res = await getRawNoRedirect(request, idTransactionalPath)
      expect(res.status()).not.toBe(301)
    }

    for (const postPath of ['/', '/en', '/en/experiences/example']) {
      const res = await request.post(postPath, {
        maxRedirects: 0,
        data: { probe: true },
      })
      expect(res.status()).not.toBe(301)
      expect(res.status()).not.toBe(302)
    }
  })

  test('12, 18, 19, 20, 21 & 24. Exclusions, cacheability, transactional/portal noindex & false-positive preservation', async ({
    request,
  }) => {
    for (const publicPath of [
      '/experiences',
      `/experiences/${FIXTURE_EXP_ACTIVE_SLUG}`,
      `/destinations/${FIXTURE_REGION_SLUG}`,
      `/itineraries/${FIXTURE_ITIN_ACTIVE_SLUG}`,
      '/id',
      '/id/pengalaman',
      `/id/pengalaman/${FIXTURE_EXP_ACTIVE_SLUG}`,
      `/id/destinasi/${FIXTURE_REGION_SLUG}`,
      `/id/itinerari/${FIXTURE_ITIN_ACTIVE_SLUG}`,
    ]) {
      const res = await getRawNoRedirect(request, publicPath, {
        Cookie: 'ensu_locale=id',
      })
      expect(res.status(), await res.text()).toBe(200)
      expect(getHeader(res, 'cache-control')).not.toContain('no-store')
      expect(getHeader(res, 'vary').toLowerCase()).not.toContain('cookie')
    }

    for (const privatePath of ['/auth', '/id/auth']) {
      const res = await getRawNoRedirect(request, privatePath)
      expect(res.status(), await res.text()).toBe(200)
      expect(res.headers()['cache-control']).toBe('private, no-store')
      const html = await res.text()
      expect(html).toContain('name="robots" content="noindex, nofollow"')
    }

    for (const guardedPath of [
      '/bookings',
      '/id/bookings',
      '/admin',
      '/supplier',
    ]) {
      const res = await getRawNoRedirect(request, guardedPath)
      expect(res.headers()['cache-control']).toBe('private, no-store')
      if (res.status() === 200) {
        const html = await res.text()
        expect(html).toContain('name="robots" content="noindex, nofollow"')
      }
    }

    for (const falsePositivePath of [
      '/supplier-news',
      '/bookings-help',
      '/admin-news',
    ]) {
      const res = await getRawNoRedirect(request, falsePositivePath)
      expect(res.headers()['cache-control'] ?? '').not.toContain('no-store')
      expect(await res.text()).not.toContain('noindex, nofollow')
    }

    const sitemapBypass = await getRawNoRedirect(request, '/sitemap.xml', {
      Cookie: 'ensu_locale=id',
    })
    expect(sitemapBypass.status()).toBe(200)
  })

  test('13. Public & Traveler language switchers preserve query + hash, write cookie synchronously, and avoid prefetch', async ({
    page,
    context,
  }) => {
    const appOrigin = getExpectedAppOrigin()
    const requestedUrls: string[] = []
    page.on('request', (req) => {
      requestedUrls.push(req.url())
    })

    await page.goto(
      `/experiences/${FIXTURE_EXP_ACTIVE_SLUG}?tag=surf&tag=culture#overview`,
    )
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')

    const switcherToId = page.getByRole('link', { name: /^id$/i })
    await expect(switcherToId).toBeVisible()
    await expect(switcherToId).toHaveAttribute('href', /#overview$/)
    const idHref = await switcherToId.getAttribute('href')
    expect(idHref).toBeTruthy()
    const parsedIdHref = new URL(idHref!, appOrigin)
    expect(parsedIdHref.pathname).toBe(
      `/id/pengalaman/${FIXTURE_EXP_ACTIVE_SLUG}`,
    )
    expect(parsedIdHref.search).toContain('surf')
    expect(parsedIdHref.search).toContain('culture')
    expect(parsedIdHref.hash).toBe('#overview')

    const beforeHoverCount = requestedUrls.length
    await switcherToId.hover()
    await page.waitForTimeout(200)
    const hoveredIdRequests = requestedUrls
      .slice(beforeHoverCount)
      .filter((u) => u.includes('/id/pengalaman'))
    expect(hoveredIdRequests).toEqual([])

    await switcherToId.click()
    await expect(page).toHaveURL(
      new RegExp(
        `^${appOrigin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/id/pengalaman/${FIXTURE_EXP_ACTIVE_SLUG}\\?.*#overview$`,
      ),
    )
    await expect(page.locator('html')).toHaveAttribute('lang', 'id')

    let cookies = await context.cookies(appOrigin)
    expect(cookies.find((c) => c.name === 'ensu_locale')?.value).toBe('id')

    await page.evaluate(() => {
      window.location.hash = 'updated-section'
    })
    const switcherToEn = page.getByRole('link', { name: /^en$/i })
    await expect(switcherToEn).toHaveAttribute('href', /#updated-section$/)

    await page.evaluate(() => {
      window.history.replaceState(
        null,
        '',
        window.location.pathname + window.location.search,
      )
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    await expect(switcherToEn).not.toHaveAttribute('href', /#/)

    await switcherToEn.click()
    await expect(page).toHaveURL(
      new RegExp(
        `^${appOrigin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/experiences/${FIXTURE_EXP_ACTIVE_SLUG}\\?`,
      ),
    )
    expect(page.url()).not.toContain('#')
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')

    cookies = await context.cookies(appOrigin)
    expect(cookies.find((c) => c.name === 'ensu_locale')?.value).toBe('en')

    // Traveler switcher with authenticated traveler session
    await signUpAndSignInTraveler(page, FIXTURE_TRAVELER_EMAIL)
    await page.goto('/bookings?tab=history&view=compact#details')
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')

    const travelerToId = page.getByRole('link', { name: /^id$/i })
    await expect(travelerToId).toHaveAttribute(
      'href',
      '/id/bookings?tab=history&view=compact#details',
    )
    await travelerToId.click()
    await expect(page).toHaveURL(
      `${appOrigin}/id/bookings?tab=history&view=compact#details`,
    )
    await expect(page.locator('html')).toHaveAttribute('lang', 'id')

    cookies = await context.cookies(appOrigin)
    expect(cookies.find((c) => c.name === 'ensu_locale')?.value).toBe('id')

    // Verify root honors newly written cookie
    await page.goto('/')
    await expect(page).toHaveURL(`${appOrigin}/id`)
  })

  test('17. Auth redirect security, traveler return location, and _admin / _supplier portal guards', async ({
    page,
  }) => {
    const appOrigin = getExpectedAppOrigin()
    const test7Email = `${RUN_ID}-${randomUUID().slice(0, 8)}@encountersumatra.test`
    await signUpAndSignInTraveler(page, test7Email)
    await page.context().clearCookies()

    // Unauthenticated traveler redirects preserve pathname + serialized query
    await page.goto('/bookings?tab=a&tab=b')
    await expect(page).toHaveURL(/\/auth\?redirect=%2Fbookings%3Ftab%3D/)
    expect(
      new URL(page.url()).searchParams.get('redirect'),
    ).toMatch(/^\/bookings\?tab=/)

    await page.goto('/id/bookings?tab=a&tab=b')
    await expect(page).toHaveURL(/\/id\/auth\?redirect=%2Fid%2Fbookings%3Ftab%3D/)
    expect(
      new URL(page.url()).searchParams.get('redirect'),
    ).toMatch(/^\/id\/bookings\?tab=/)

    // Unauthenticated portals redirect to unprefixed /auth
    await page.goto('/admin/operations')
    await expect(page).toHaveURL(/\/auth\?redirect=%2Fadmin%2Foperations/)

    await page.goto('/supplier')
    await expect(page).toHaveURL(/\/auth\?redirect=%2Fsupplier/)

    // Unsafe redirect params are rejected and fall back to safe same-origin root
    await page.goto(`/auth?redirect=${encodeURIComponent('https://evil.com')}`)
    await page.getByLabel(/email/i).fill(test7Email)
    await page.getByLabel(/password/i).fill(FIXTURE_TRAVELER_PASSWORD)
    await page.locator('form button[type="submit"]').click()
    await expect(page).toHaveURL(`${appOrigin}/`)

    await page.context().clearCookies()
    await page.goto(`/id/auth?redirect=${encodeURIComponent('/%252f/evil.com')}`)
    await page.getByLabel(/email/i).fill(test7Email)
    await page.getByLabel(/password/i).fill(FIXTURE_TRAVELER_PASSWORD)
    await page.locator('form button[type="submit"]').click()
    await expect(page).toHaveURL(`${appOrigin}/id`)

    // Authenticated traveler (unauthorized for admin/supplier) redirects to unprefixed /
    await page.goto('/admin/operations')
    await expect(page).toHaveURL(`${appOrigin}/`)

    await page.goto('/supplier')
    await expect(page).toHaveURL(`${appOrigin}/`)
  })

  test('16 & 25. Live /sitemap.xml returns valid XML, reciprocal alternates, published DB entities, and strict exclusions', async ({
    request,
  }) => {
    const appOrigin = getExpectedAppOrigin()

    const headRes = await headRawNoRedirect(request, '/sitemap.xml')
    expect(headRes.status()).toBe(200)
    expect(headRes.headers()['content-type']).toBe(
      'application/xml; charset=utf-8',
    )
    expect(getHeader(headRes, 'vary').toLowerCase()).not.toContain('cookie')

    const getRes = await getRawNoRedirect(request, '/sitemap.xml')
    expect(getRes.status()).toBe(200)
    expect(getRes.headers()['content-type']).toBe(
      'application/xml; charset=utf-8',
    )
    expect(getHeader(getRes, 'vary').toLowerCase()).not.toContain('cookie')

    const xml = await getRes.text()
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>')
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"')

    // Published static & seeded DB entities included
    for (const expectedLoc of [
      `${appOrigin}/`,
      `${appOrigin}/id`,
      `${appOrigin}/experiences`,
      `${appOrigin}/id/pengalaman`,
      `${appOrigin}/experiences/${FIXTURE_EXP_ACTIVE_SLUG}`,
      `${appOrigin}/id/pengalaman/${FIXTURE_EXP_ACTIVE_SLUG}`,
      `${appOrigin}/destinations/${FIXTURE_REGION_SLUG}`,
      `${appOrigin}/id/destinasi/${FIXTURE_REGION_SLUG}`,
      `${appOrigin}/itineraries/${FIXTURE_ITIN_ACTIVE_SLUG}`,
      `${appOrigin}/id/itinerari/${FIXTURE_ITIN_ACTIVE_SLUG}`,
    ]) {
      expect(xml).toContain(`<loc>${expectedLoc}</loc>`)
    }

    // Deduplicated <loc> entries
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
    expect(new Set(locs).size).toBe(locs.length)

    // Excluded / frozen / inactive / nonexistent listings omitted
    for (const forbidden of [
      FIXTURE_EXP_FROZEN_SLUG,
      FIXTURE_ITIN_INACTIVE_SLUG,
      `<loc>${appOrigin}/destinations</loc>`,
      `<loc>${appOrigin}/itineraries</loc>`,
      `<loc>${appOrigin}/id/destinasi</loc>`,
      `<loc>${appOrigin}/id/itinerari</loc>`,
      `${appOrigin}/auth`,
      `${appOrigin}/bookings`,
      `${appOrigin}/admin`,
      `${appOrigin}/supplier`,
      `${appOrigin}/en`,
      'hreflang="fr"',
    ]) {
      expect(xml).not.toContain(forbidden)
    }
  })
})
