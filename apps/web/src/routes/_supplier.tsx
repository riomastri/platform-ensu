import { Link, Outlet, createFileRoute, redirect } from '@tanstack/react-router'

import { isNoIndexPath, toPublicPathname } from '#/lib/routing-i18n'
import { sanitizeSameOriginRedirect } from '#/lib/safe-redirect'
import {
  getCurrentSessionFn,
  getSupplierMembershipFn,
} from '#/server/auth.functions'

function normalizePortalHash(raw: string | undefined): string {
  if (!raw || raw === '#') {
    return ''
  }
  return raw.startsWith('#') ? raw : `#${raw}`
}

function buildPortalReturnLocation(location?: {
  pathname?: string
  searchStr?: string
  hash?: string
}): string {
  if (!location?.pathname) {
    return '/'
  }
  const publicPathname = toPublicPathname(location.pathname)
  const search = location.searchStr ?? ''
  const targetHash = normalizePortalHash(location.hash)
  const hash =
    targetHash ||
    (typeof window !== 'undefined' &&
    window.location.pathname === publicPathname
      ? normalizePortalHash(window.location.hash)
      : '')
  return sanitizeSameOriginRedirect(`${publicPathname}${search}${hash}`, '/')
}

export const Route = createFileRoute('/_supplier')({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const session = await getCurrentSessionFn()
    if (!session) {
      throw redirect({
        to: '/$locale/auth',
        params: { locale: 'en' },
        search: { redirect: buildPortalReturnLocation(location) },
      })
    }
    const supplier = await getSupplierMembershipFn()
    if (!supplier) {
      throw redirect({
        to: '/$locale',
        params: { locale: 'en' },
      })
    }
    return { session, supplier }
  },
  head: ({ matches, match }) => {
    const leafPathname = matches.at(-1)?.pathname ?? match.pathname
    return isNoIndexPath(toPublicPathname(leafPathname))
      ? {
          meta: [{ name: 'robots', content: 'noindex, nofollow' }],
        }
      : {}
  },
  component: SupplierLayout,
})

function SupplierLayout() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
          <Link
            to="/supplier"
            className="font-heading text-base font-bold text-primary"
          >
            Encounter Sumatra — Supplier Web Portal
          </Link>
          <Link
            to="/$locale"
            params={{ locale: 'en' }}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            Marketplace Home
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <Outlet />
      </main>
    </div>
  )
}
