import { i18nConfig, isActiveLocale, normalizeLocale } from '@encounter/shared'
import type { ActiveLocale } from '@encounter/shared'
import { Button } from '@encounter/ui'
import {
  Link,
  Outlet,
  createFileRoute,
  notFound,
  useLocation,
  useMatchRoute,
} from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { useEffect, useState } from 'react'

import { ConciergeDrawer } from '#/components/ai/ConciergeDrawer'
import { getMessages } from '#/lib/i18n'
import { buildAlternateUrls } from '#/lib/routing-i18n'

const ONE_YEAR_SECONDS = 31536000

const getValidatedAppUrlFn = createServerFn({ method: 'GET' }).handler(
  async () => {
    const { getValidatedAppUrl } = await import('#/lib/app-url.server')
    return getValidatedAppUrl()
  },
)

export interface PublicSeoHeadLink {
  rel: 'canonical' | 'alternate'
  href: string
  hrefLang?: ActiveLocale | 'x-default'
}

export function normalizeHash(raw: string | undefined): string {
  if (!raw || raw === '#') {
    return ''
  }
  return raw.startsWith('#') ? raw : `#${raw}`
}

export function resolveLiveSwitcherHref(input: {
  pathname: string
  locale: ActiveLocale
  targetLocale: ActiveLocale
  search: string
  hydratedHash: string
  liveWindowHash: string | undefined
}): string | null {
  const liveHash = normalizeHash(input.liveWindowHash)
  if (liveHash === input.hydratedHash) {
    return null
  }
  return buildAlternateUrls({
    pathname: input.pathname,
    locale: input.locale,
    search: input.search,
    hash: liveHash,
  }).switchPathByLocale[input.targetLocale]
}

export function buildClientLocaleCookieString(
  locale: ActiveLocale,
  isHttps: boolean,
): string {
  const base = `${i18nConfig.cookieName}=${locale}; Path=/; SameSite=Lax; Max-Age=${ONE_YEAR_SECONDS}`
  return isHttps ? `${base}; Secure` : base
}

function writeLocaleCookie(locale: ActiveLocale): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return
  }
  document.cookie = buildClientLocaleCookieString(
    locale,
    window.location.protocol === 'https:',
  )
}

export function getPublicAppOriginFromMatches(
  matches: ReadonlyArray<{ routeId?: string; loaderData?: unknown }>,
): string | undefined {
  const publicMatch = matches.find(
    (item) => item.routeId === '/$locale/_public',
  )
  const data = publicMatch?.loaderData as { appOrigin?: unknown } | undefined
  return typeof data?.appOrigin === 'string' ? data.appOrigin : undefined
}

export function buildPublicSeoHeadLinks(input: {
  appOrigin: string | undefined
  pathname: string
  locale: unknown
}): PublicSeoHeadLink[] {
  if (!input.appOrigin) {
    return []
  }

  const safeLocale = normalizeLocale(input.locale)
  const { canonicalPathByLocale } = buildAlternateUrls({
    pathname: input.pathname,
    locale: safeLocale,
  })

  const enUrl = `${input.appOrigin}${canonicalPathByLocale.en}`
  const idUrl = `${input.appOrigin}${canonicalPathByLocale.id}`
  const currentUrl = safeLocale === 'id' ? idUrl : enUrl

  return [
    { rel: 'canonical', href: currentUrl },
    { rel: 'alternate', hrefLang: 'en', href: enUrl },
    { rel: 'alternate', hrefLang: 'id', href: idUrl },
    { rel: 'alternate', hrefLang: 'x-default', href: enUrl },
  ]
}

export const Route = createFileRoute('/$locale/_public')({
  beforeLoad: ({ params }) => {
    if (!isActiveLocale(params.locale)) {
      throw notFound()
    }
    return { locale: params.locale }
  },
  loader: async () => {
    const appOrigin = await getValidatedAppUrlFn()
    return { appOrigin }
  },
  component: PublicLayout,
})

function PublicLayout() {
  const { locale } = Route.useParams()
  const safeLocale: ActiveLocale = normalizeLocale(locale)
  const t = getMessages(safeLocale)
  const otherLocale: ActiveLocale = safeLocale === 'id' ? 'en' : 'id'
  const location = useLocation()
  const [hydratedHash, setHydratedHash] = useState('')
  const matchRoute = useMatchRoute()
  const isAuthRoute = Boolean(
    matchRoute({ to: '/$locale/auth', params: { locale: safeLocale } }),
  )

  useEffect(() => {
    const syncHash = () => {
      setHydratedHash(normalizeHash(window.location.hash || location.hash))
    }
    syncHash()
    window.addEventListener('hashchange', syncHash)
    return () => window.removeEventListener('hashchange', syncHash)
  }, [location.hash])

  const { switchPathByLocale } = buildAlternateUrls({
    pathname: location.pathname,
    locale: safeLocale,
    search: location.searchStr,
    hash: hydratedHash,
  })
  const switchTarget = switchPathByLocale[otherLocale]

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b bg-card/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-6">
            <Link
              to="/$locale"
              params={{ locale: safeLocale }}
              className="font-heading text-lg font-bold tracking-tight text-primary"
            >
              {t.brand}
            </Link>
            <nav className="hidden items-center gap-4 text-sm font-medium md:flex">
              <Link
                to="/$locale/experiences"
                params={{ locale: safeLocale }}
                className="text-muted-foreground hover:text-foreground"
              >
                {t.nav.experiences}
              </Link>
              <Link
                to="/$locale/destinations/$slug"
                params={{ locale: safeLocale, slug: 'west-sumatra' }}
                className="text-muted-foreground hover:text-foreground"
              >
                {t.nav.destinations}
              </Link>
              <Link
                to="/$locale/itineraries/$slug"
                params={{ locale: safeLocale, slug: 'west-sumatra-7d' }}
                className="text-muted-foreground hover:text-foreground"
              >
                {t.nav.itineraries}
              </Link>
              <Link
                to="/$locale/bookings"
                params={{ locale: safeLocale }}
                className="text-muted-foreground hover:text-foreground"
              >
                {t.nav.myBookings}
              </Link>
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <a
              href={switchTarget}
              onClick={(e) => {
                writeLocaleCookie(otherLocale)
                const updatedHref = resolveLiveSwitcherHref({
                  pathname: location.pathname,
                  locale: safeLocale,
                  targetLocale: otherLocale,
                  search: location.searchStr,
                  hydratedHash,
                  liveWindowHash:
                    typeof window !== 'undefined'
                      ? window.location.hash
                      : undefined,
                })
                if (updatedHref !== null) {
                  e.currentTarget.setAttribute('href', updatedHref)
                }
              }}
              className="rounded-md border px-2.5 py-1 text-xs font-medium uppercase hover:bg-muted"
            >
              {otherLocale}
            </a>
            <Link to="/$locale/auth" params={{ locale: safeLocale }}>
              <Button size="sm" variant="outline">
                {t.nav.signIn}
              </Button>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <Outlet />
      </main>

      <footer className="mt-16 border-t bg-muted/40 py-8 text-xs text-muted-foreground">
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-4 px-4 sm:flex-row sm:px-6">
          <p>{t.common.idrOnlyNotice}</p>
          <p>{t.common.emergency247}</p>
        </div>
      </footer>

      {!isAuthRoute && <ConciergeDrawer locale={safeLocale} />}
    </div>
  )
}
