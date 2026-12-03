import { Link, Outlet, createFileRoute, redirect } from '@tanstack/react-router'

import {
  getCurrentSessionFn,
  getSupplierMembershipFn,
} from '#/server/auth.functions'

export const Route = createFileRoute('/_supplier')({
  ssr: false,
  beforeLoad: async () => {
    const session = await getCurrentSessionFn()
    if (!session) {
      throw redirect({
        to: '/$locale/auth',
        params: { locale: 'id' },
      })
    }
    const supplier = await getSupplierMembershipFn()
    if (!supplier) {
      throw redirect({
        to: '/$locale',
        params: { locale: 'id' },
      })
    }
    return { session, supplier }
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
            params={{ locale: 'id' }}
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
