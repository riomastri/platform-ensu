import type { Locale } from '@encounter/shared'
import {
  Link,
  Outlet,
  createFileRoute,
  notFound,
  redirect,
} from '@tanstack/react-router'

import { getCurrentSessionFn } from '#/server/auth.functions'

export const Route = createFileRoute('/$locale/_traveler')({
  beforeLoad: async ({ params, location }) => {
    if (params.locale !== 'id' && params.locale !== 'en') {
      throw notFound()
    }
    const session = await getCurrentSessionFn()
    if (!session) {
      throw redirect({
        to: '/$locale/auth',
        params: { locale: params.locale },
        search: { redirect: location.pathname },
      })
    }
    return { locale: params.locale as Locale, session }
  },
  component: TravelerLayout,
})

function TravelerLayout() {
  const { locale } = Route.useParams()
  const safeLocale: Locale = locale === 'id' ? 'id' : 'en'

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
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <Outlet />
      </main>
    </div>
  )
}
