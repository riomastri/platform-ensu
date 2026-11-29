import type { Locale } from '@encounter/shared'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'

import { AuthPanel } from '#/components/AuthPanel'

const authSearchSchema = z.object({
  redirect: z.string().optional(),
})

export const Route = createFileRoute('/$locale/_public/auth')({
  ssr: false,
  validateSearch: authSearchSchema,
  component: AuthScreen,
})

function AuthScreen() {
  const { locale } = Route.useParams()
  const safeLocale: Locale = locale === 'id' ? 'id' : 'en'
  const search = Route.useSearch()
  const navigate = useNavigate()

  const handleAuthenticated = async () => {
    if (search.redirect && search.redirect.startsWith('/')) {
      window.location.href = search.redirect
      return
    }
    await navigate({
      to: '/$locale/bookings',
      params: { locale: safeLocale },
    })
  }

  return (
    <div className="mx-auto max-w-md py-8">
      <AuthPanel
        notice={
          safeLocale === 'id'
            ? 'Masuk atau daftar untuk melanjutkan pemesanan atau mengunduh PDF.'
            : 'Sign in or create an account to continue booking or downloading PDFs.'
        }
        onAuthenticated={handleAuthenticated}
      />
    </div>
  )
}
