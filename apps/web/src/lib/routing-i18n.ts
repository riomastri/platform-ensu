import { i18nConfig } from '@encounter/shared'
import type { ActiveLocale } from '@encounter/shared'

const EN_TO_ID_PUBLIC_SEGMENT: Record<string, string> = {
  experiences: 'pengalaman',
  destinations: 'destinasi',
  itineraries: 'itinerari',
}

const ID_TO_EN_PUBLIC_SEGMENT: Record<string, string> = {
  pengalaman: 'experiences',
  destinasi: 'destinations',
  itinerari: 'itineraries',
}

const EXCLUDED_PATH_PREFIXES = [
  // API, webhooks, and machine callbacks
  '/api',
  '/webhooks',
  '/auth/callback',
  // Internal portals
  '/admin',
  '/dashboard',
  '/supplier',
  '/supplier-portal',
  '/operator',
  '/staff',
  '/backoffice',
  // System, SEO, and static/framework resources
  '/.well-known',
  '/robots.txt',
  '/sitemap.xml',
  '/favicon.ico',
  '/manifest.webmanifest',
  '/assets',
  '/_build',
  '/_serverFn',
] as const

const NOINDEX_PUBLIC_PATH_PREFIXES = [
  // Transactional routes in both active locales
  '/auth',
  '/id/auth',
  '/bookings',
  '/id/bookings',
  '/checkout',
  '/id/checkout',
  '/payments',
  '/id/payments',
  // Internal portals
  '/admin',
  '/dashboard',
  '/supplier',
  '/supplier-portal',
  '/operator',
  '/staff',
  '/backoffice',
] as const

function normalizePathname(pathname: string): string {
  if (!pathname) {
    return '/'
  }
  const withLeadingSlash = pathname.startsWith('/') ? pathname : `/${pathname}`
  if (withLeadingSlash.length > 1 && withLeadingSlash.endsWith('/')) {
    return withLeadingSlash.slice(0, -1)
  }
  return withLeadingSlash
}

function matchesSegmentPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

export function isExcludedPath(pathname: string): boolean {
  const normalized = normalizePathname(pathname)
  return EXCLUDED_PATH_PREFIXES.some((prefix) =>
    matchesSegmentPrefix(normalized, prefix),
  )
}

export function isNoIndexPath(publicPathname: string): boolean {
  const normalized = normalizePathname(publicPathname)
  return NOINDEX_PUBLIC_PATH_PREFIXES.some((prefix) =>
    matchesSegmentPrefix(normalized, prefix),
  )
}

export function toInternalPathname(publicPathname: string): string {
  const normalized = normalizePathname(publicPathname)

  if (isExcludedPath(normalized)) {
    return normalized
  }

  // Recognize already-prefixed /en paths to prevent duplicate /en/en prefixes.
  if (matchesSegmentPrefix(normalized, '/en')) {
    return normalized
  }

  if (normalized === '/id') {
    return '/id'
  }

  if (normalized.startsWith('/id/')) {
    const segments = normalized.split('/')
    const secondSegment = segments[2]
    if (secondSegment && secondSegment in ID_TO_EN_PUBLIC_SEGMENT) {
      segments[2] = ID_TO_EN_PUBLIC_SEGMENT[secondSegment]
      return segments.join('/')
    }
    return normalized
  }

  return normalized === '/' ? '/en' : `/en${normalized}`
}

export function toPublicPathname(internalPathname: string): string {
  const normalized = normalizePathname(internalPathname)

  if (isExcludedPath(normalized)) {
    return normalized
  }

  if (normalized === '/en') {
    return '/'
  }

  if (normalized.startsWith('/en/')) {
    return normalized.slice(3)
  }

  if (normalized === '/id') {
    return '/id'
  }

  if (normalized.startsWith('/id/')) {
    const segments = normalized.split('/')
    const secondSegment = segments[2]
    if (secondSegment && secondSegment in EN_TO_ID_PUBLIC_SEGMENT) {
      segments[2] = EN_TO_ID_PUBLIC_SEGMENT[secondSegment]
      return segments.join('/')
    }
    return normalized
  }

  return normalized
}

function stripLocalePrefix(pathname: string, locale: ActiveLocale): string {
  const normalized = normalizePathname(pathname)
  const prefix = `/${locale}`

  if (normalized === prefix) {
    return ''
  }

  if (normalized.startsWith(`${prefix}/`)) {
    return normalized.slice(prefix.length)
  }

  return normalized === '/' ? '' : normalized
}

function normalizeSearch(search: string | undefined): string {
  if (!search || search === '?') {
    return ''
  }
  return search.startsWith('?') ? search : `?${search}`
}

function normalizeHash(hash: string | undefined): string {
  if (!hash || hash === '#') {
    return ''
  }
  return hash.startsWith('#') ? hash : `#${hash}`
}

export function buildAlternateUrls(input: {
  pathname: string
  locale: ActiveLocale
  search?: string
  hash?: string
}): {
  canonicalPathByLocale: Record<ActiveLocale, string>
  switchPathByLocale: Record<ActiveLocale, string>
} {
  const relativePath = stripLocalePrefix(input.pathname, input.locale)
  const search = normalizeSearch(input.search)
  const hash = normalizeHash(input.hash)

  const canonicalPathByLocale = {} as Record<ActiveLocale, string>
  const switchPathByLocale = {} as Record<ActiveLocale, string>

  for (const targetLocale of i18nConfig.activeLocales) {
    const internalForTarget = relativePath
      ? `/${targetLocale}${relativePath}`
      : `/${targetLocale}`
    const publicPath = toPublicPathname(internalForTarget)

    canonicalPathByLocale[targetLocale] = publicPath
    switchPathByLocale[targetLocale] = `${publicPath}${search}${hash}`
  }

  return {
    canonicalPathByLocale,
    switchPathByLocale,
  }
}
