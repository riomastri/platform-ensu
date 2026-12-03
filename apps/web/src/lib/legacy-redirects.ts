export const LEGACY_301_REDIRECTS: Record<string, string> = {
  '/12days-mentawai-tribe-orangutan-toba-lake':
    '/experiences/12-days-mentawai-orangutan-toba-expedition',
  '/15-days-holiday-mentawai-orangutan-pulauweh':
    '/experiences/15-days-mentawai-orangutan-pulau-weh',
  '/private-driver-sumatra': '/experiences?category=private-transfer',
  '/our-destination': '/destinations/west-sumatra',
  '/about-us': '/',
}

function mergeLegacyQuery(target: string, incomingSearch?: string): string {
  if (!incomingSearch || incomingSearch === '?') {
    return target
  }

  const normalizedIncoming = incomingSearch.startsWith('?')
    ? incomingSearch
    : `?${incomingSearch}`

  const targetUrl = new URL(target, 'https://ensu.local')
  if (!targetUrl.search) {
    return `${targetUrl.pathname}${normalizedIncoming}`
  }

  const merged = new URLSearchParams(targetUrl.search)
  for (const [key, value] of new URLSearchParams(normalizedIncoming)) {
    merged.append(key, value)
  }

  const serialized = merged.toString()
  return serialized ? `${targetUrl.pathname}?${serialized}` : targetUrl.pathname
}

export function resolveLegacyRedirect(
  pathname: string,
  search?: string,
): string | null {
  const normalized =
    pathname.length > 1 && pathname.endsWith('/')
      ? pathname.slice(0, -1)
      : pathname
  const target = LEGACY_301_REDIRECTS[normalized]
  if (!target) {
    return null
  }
  return mergeLegacyQuery(target, search)
}
