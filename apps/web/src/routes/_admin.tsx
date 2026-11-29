import { Link, Outlet, createFileRoute, redirect } from '@tanstack/react-router'

import { getCurrentSessionFn } from '#/server/auth.functions'

export const Route = createFileRoute('/_admin')({
  ssr: false,
  beforeLoad: async () => {
    const session = await getCurrentSessionFn()
    if (!session) {
      throw redirect({
        to: '/$locale/auth',
        params: { locale: 'id' },
      })
    }
    if (!['admin', 'travel_ops', 'cs'].includes(session.user.role)) {
      throw redirect({
        to: '/$locale',
        params: { locale: 'id' },
      })
    }
    return { session }
  },
  component: AdminLayout,
})

function AdminLayout() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
          <span className="font-heading text-base font-bold text-primary">
            Encounter Sumatra — Operations & Catalog Console
          </span>
          <nav className="flex items-center gap-4 text-sm">
            <Link to="/admin/catalog" className="hover:underline">
              Catalog & KYB
            </Link>
            <Link to="/admin/operations" className="hover:underline">
              Operations & Ledger
            </Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <Outlet />
      </main>
    </div>
  )
}
