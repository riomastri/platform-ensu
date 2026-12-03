import { i18nConfig } from '@encounter/shared'

export function readCookieValue(
  cookieHeader: string | null,
  names: readonly string[] = [i18nConfig.cookieName],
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
