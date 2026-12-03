import { i18nConfig, isActiveLocale, normalizeLocale } from '@encounter/shared'
import type { ActiveLocale } from '@encounter/shared'
import {
  Link,
  Outlet,
  createFileRoute,
  notFound,
  redirect,
  useLocation,
} from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import {
  buildAlternateUrls,
  isNoIndexPath,
  toPublicPathname,
} from '#/lib/routing-i18n'
import { sanitizeSameOriginRedirect } from '#/lib/safe-redirect'
import { getCurrentSessionFn } from '#/server/auth.functions'

const ONE_YEAR_SECONDS = 31536000

export function normalizeTravelerHash(raw: string | undefined): string {
  if (!raw || raw === '#') {
    return ''
  }
  return raw.startsWith('#') ? raw : `#${raw}`
}

export function resolveTravelerLiveSwitcherHref(input: {
  pathname: string
  locale: ActiveLocale
  targetLocale: ActiveLocale
  search: string
  hydratedHash: string
  liveWindowHash: string | undefined
}): string | null {
  const liveHash = normalizeTravelerHash(input.liveWindowHash)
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

export function buildTravelerCookieString(
  locale: ActiveLocale,
  isHttps: boolean,
): string {
  const base = `${i18nConfig.cookieName}=${locale}; Path=/; SameSite=Lax; Max-Age=${ONE_YEAR_SECONDS}`
  return isHttps ? `${base}; Secure` : base
}

function writeTravelerLocaleCookie(locale: ActiveLocale): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return
  }
  document.cookie = buildTravelerCookieString(
    locale,
    window.location.protocol === 'https:',
  )
}

export function buildTravelerAuthReturnLocation(input: {
  pathname?: string
  searchStr?: string
  hash?: string
  fallback?: string
}): string {
  const fallback = input.fallback ?? '/'
  if (!input.pathname) {
    return fallback
  }
  const publicPathname = toPublicPathname(input.pathname)
  const search = input.searchStr ?? ''
  const targetHash = normalizeTravelerHash(input.hash)
  const liveHash =
    targetHash ||
    (typeof window !== 'undefined' &&
    window.location.pathname === publicPathname
      ? normalizeTravelerHash(window.location.hash)
      : '')
  return sanitizeSameOriginRedirect(
    `${publicPathname}${search}${liveHash}`,
    fallback,
  )
}

export const Route = createFileRoute('/$locale/_traveler')({
  beforeLoad: async ({ params, location }) => {
    if (!isActiveLocale(params.locale)) {
      throw notFound()
    }
    const session = await getCurrentSessionFn()
    if (!session) {
      const fallback = params.locale === 'id' ? '/id' : '/'
      throw redirect({
        to: '/$locale/auth',
        params: { locale: params.locale },
        search: {
          redirect: buildTravelerAuthReturnLocation({
            pathname: location.pathname,
            searchStr: location.searchStr,
            hash: location.hash,
            fallback,
          }),
        },
      })
    }
    return { locale: params.locale, session }
  },
  head: ({ matches, match }) => {
    const leafPathname = matches.at(-1)?.pathname ?? match.pathname
    return isNoIndexPath(toPublicPathname(leafPathname))
      ? {
          meta: [{ name: 'robots', content: 'noindex, nofollow' }],
        }
      : {}
  },
  component: TravelerLayout,
})

function TravelerLayout() {
  const { locale } = Route.useParams()
  const safeLocale: ActiveLocale = normalizeLocale(locale)
  const otherLocale: ActiveLocale = safeLocale === 'id' ? 'en' : 'id'
  const location = useLocation()
  const [hydratedHash, setHydratedHash] = useState('')

  useEffect(() => {
    const syncHash = () => {
      setHydratedHash(
        normalizeTravelerHash(window.location.hash || location.hash),
      )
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
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <Link
            to="/$locale"
            params={{ locale: safeLocale }}
            className="font-heading text-base font-bold text-primary"
          >
            Encounter Sumatra
          </Link>
          <nav className="flex items-center gap-4 text-sm">
            <Link
              to="/$locale/bookings"
              params={{ locale: safeLocale }}
              className="text-muted-foreground hover:text-foreground"
            >
              My Bookings
            </Link>
            <Link
              to="/$locale/experiences"
              params={{ locale: safeLocale }}
              className="text-muted-foreground hover:text-foreground"
            >
              Explore
            </Link>
            <a
              href={switchTarget}
              onClick={(e) => {
                writeTravelerLocaleCookie(otherLocale)
                const updatedHref = resolveTravelerLiveSwitcherHref({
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
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <Outlet />
      </main>
    </div>
  )
}
