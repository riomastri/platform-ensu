import type { Locale } from '@encounter/shared'
import { Button } from '@encounter/ui'
import {
  Link,
  Outlet,
  createFileRoute,
  notFound,
  useMatchRoute,
} from '@tanstack/react-router'

import { ConciergeDrawer } from '#/components/ai/ConciergeDrawer'
import { getMessages } from '#/lib/i18n'

export const Route = createFileRoute('/$locale/_public')({
  beforeLoad: ({ params }) => {
    if (params.locale !== 'id' && params.locale !== 'en') {
      throw notFound()
    }
    return { locale: params.locale }
  },
  component: PublicLayout,
})

function PublicLayout() {
  const { locale } = Route.useParams()
  const safeLocale: Locale = locale === 'id' ? 'id' : 'en'
  const t = getMessages(safeLocale)
  const otherLocale: Locale = safeLocale === 'id' ? 'en' : 'id'
  const matchRoute = useMatchRoute()
  const isAuthRoute = Boolean(
    matchRoute({ to: '/$locale/auth', params: { locale: safeLocale } }),
  )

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
            <Link
              to="/$locale"
              params={{ locale: otherLocale }}
              className="rounded-md border px-2.5 py-1 text-xs font-medium uppercase hover:bg-muted"
            >
              {otherLocale}
            </Link>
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
