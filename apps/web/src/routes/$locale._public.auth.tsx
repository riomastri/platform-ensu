import { normalizeLocale } from '@encounter/shared'
import type { ActiveLocale } from '@encounter/shared'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'

import { AuthPanel } from '#/components/AuthPanel'
import { isNoIndexPath, toPublicPathname } from '#/lib/routing-i18n'
import { sanitizeSameOriginRedirect } from '#/lib/safe-redirect'

const authSearchSchema = z.object({
  redirect: z.string().optional(),
})

export function resolvePostAuthRedirect(
  rawRedirect: string | undefined,
  locale: ActiveLocale,
): string | null {
  if (rawRedirect === undefined) {
    return null
  }
  const fallback = locale === 'id' ? '/id' : '/'
  return sanitizeSameOriginRedirect(rawRedirect, fallback)
}

export const Route = createFileRoute('/$locale/_public/auth')({
  ssr: false,
  validateSearch: authSearchSchema,
  head: ({ matches, match }) => {
    const leafPathname = matches.at(-1)?.pathname ?? match.pathname
    return isNoIndexPath(toPublicPathname(leafPathname))
      ? {
          meta: [{ name: 'robots', content: 'noindex, nofollow' }],
        }
      : {}
  },
  component: AuthScreen,
})

function AuthScreen() {
  const { locale } = Route.useParams()
  const safeLocale: ActiveLocale = normalizeLocale(locale)
  const search = Route.useSearch()
  const navigate = useNavigate()

  const handleAuthenticated = async () => {
    const safeRedirect = resolvePostAuthRedirect(search.redirect, safeLocale)
    if (safeRedirect !== null) {
      window.location.href = safeRedirect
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
