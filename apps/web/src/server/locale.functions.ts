import type { Locale } from '@encounter/shared'
import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'

import { negotiateLocale } from '#/lib/i18n'

export function readCookieValue(
  cookieHeader: string | null,
  names: string[],
): string | null {
  if (!cookieHeader) return null
  const cookies = new Map<string, string>()
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim()
    const eqIndex = trimmed.indexOf('=')
    if (eqIndex <= 0) continue
    const key = trimmed.slice(0, eqIndex).trim()
    if (!cookies.has(key)) {
      const rawValue = trimmed.slice(eqIndex + 1).trim()
      try {
        cookies.set(key, decodeURIComponent(rawValue))
      } catch {
        cookies.set(key, rawValue)
      }
    }
  }
  for (const name of names) {
    const value = cookies.get(name)
    if (value !== undefined) return value
  }
  return null
}

export const negotiateRequestLocaleFn = createServerFn({
  method: 'GET',
}).handler(async (): Promise<Locale> => {
  const request = getRequest()
  const cookieLocale = readCookieValue(request.headers.get('cookie'), [
    'ensu_locale',
    'locale',
  ])
  const acceptLanguage = request.headers.get('accept-language')
  return negotiateLocale(acceptLanguage, cookieLocale)
})
