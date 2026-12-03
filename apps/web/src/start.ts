import { i18nConfig } from '@encounter/shared'
import type { ActiveLocale } from '@encounter/shared'
import {
  createCsrfMiddleware,
  createMiddleware,
  createStart,
} from '@tanstack/react-start'

import { resolveLegacyRedirect } from './lib/legacy-redirects'
import {
  isExcludedPath,
  isNoIndexPath,
  toPublicPathname,
} from './lib/routing-i18n'
import { readCookieValue } from './server/locale.functions'

const ONE_YEAR_SECONDS = 31536000

function isReadOnlyMethod(method: string): boolean {
  return method === 'GET' || method === 'HEAD'
}

function normalizeRedirectPathname(pathname: string): string {
  if (!pathname) {
    return '/'
  }
  let normalized = pathname.replace(/^[/\\]+/, '/')
  if (normalized.length > 1) {
    normalized = normalized.replace(/\/+$/, '')
  }
  return normalized || '/'
}

function sanitizeRedirectLocation(location: string): string {
  if (location.startsWith('//') || location.startsWith('/\\')) {
    return location.replace(/^[/\\]+/, '/')
  }
  return location
}

function redirect301(
  location: string,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(null, {
    status: 301,
    headers: {
      Location: sanitizeRedirectLocation(location),
      ...extraHeaders,
    },
  })
}

function buildEnLocaleCookie(url: URL): string {
  const isSecure =
    url.protocol === 'https:' || process.env.NODE_ENV === 'production'
  const base = `${i18nConfig.cookieName}=en; Path=/; SameSite=Lax; Max-Age=${ONE_YEAR_SECONDS}`
  return isSecure ? `${base}; Secure` : base
}

function withCacheControlHeader(
  response: Response,
  cacheControl: string,
): Response {
  try {
    response.headers.set('Cache-Control', cacheControl)
    return response
  } catch {
    const headers = new Headers(response.headers)
    headers.set('Cache-Control', cacheControl)
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    })
  }
}

export const canonicalAndLegacyRedirectMiddleware = createMiddleware().server(
  async ({ request, next }) => {
    if (!isReadOnlyMethod(request.method)) {
      return next()
    }

    const url = new URL(request.url)

    if (isExcludedPath(url.pathname)) {
      return next()
    }

    // Exact /en and /en/ redirect 301 to / and set ensu_locale=en so a stale
    // ensu_locale=id cookie does not bounce the next root request back to /id.
    if (url.pathname === '/en' || url.pathname === '/en/') {
      return redirect301(`/${url.search}`, {
        'Set-Cookie': buildEnLocaleCookie(url),
        'Cache-Control': 'private, no-store',
      })
    }

    // /en/* strips /en, normalizes slashes, and resolves legacy targets
    // in a single 301 hop without setting the ensu_locale cookie.
    if (url.pathname.startsWith('/en/')) {
      const strippedEn = normalizeRedirectPathname(url.pathname.slice(3))

      if (strippedEn === '/') {
        return redirect301(`/${url.search}`, {
          'Set-Cookie': buildEnLocaleCookie(url),
          'Cache-Control': 'private, no-store',
        })
      }

      const legacyFromEn = resolveLegacyRedirect(strippedEn, url.search)
      if (legacyFromEn) {
        return redirect301(legacyFromEn)
      }

      const normalizedEnTarget =
        strippedEn === '/id' || strippedEn.startsWith('/id/')
          ? toPublicPathname(strippedEn)
          : strippedEn

      return redirect301(`${normalizedEnTarget}${url.search}`)
    }

    const strippedPath = normalizeRedirectPathname(url.pathname)

    const legacyTarget = resolveLegacyRedirect(strippedPath, url.search)
    if (legacyTarget) {
      return redirect301(legacyTarget)
    }

    if (strippedPath === '/id' || strippedPath.startsWith('/id/')) {
      const canonicalIdPath = toPublicPathname(strippedPath)
      if (canonicalIdPath !== url.pathname) {
        return redirect301(`${canonicalIdPath}${url.search}`)
      }
    }

    if (strippedPath !== url.pathname) {
      return redirect301(`${strippedPath}${url.search}`)
    }

    return next()
  },
)

export const rootLocalePreferenceMiddleware = createMiddleware().server(
  async ({ request, next }) => {
    const url = new URL(request.url)

    if (!isReadOnlyMethod(request.method) || url.pathname !== '/') {
      return next()
    }

    const cookieLocale = readCookieValue(request.headers.get('cookie'), [
      i18nConfig.cookieName,
    ])

    if (cookieLocale === 'id') {
      return new Response(null, {
        status: 302,
        headers: {
          Location: `/id${url.search}`,
          'Cache-Control': 'private, no-store',
        },
      })
    }

    const result = await next()
    return {
      ...result,
      response: withCacheControlHeader(result.response, 'private, no-store'),
    }
  },
)

export const localeHeaderMiddleware = createMiddleware().server(
  async ({ request, next }) => {
    const url = new URL(request.url)

    if (isExcludedPath(url.pathname)) {
      const result = await next({
        context: {
          locale: i18nConfig.defaultLocale as ActiveLocale,
        },
      })

      if (isNoIndexPath(url.pathname)) {
        return {
          ...result,
          response: withCacheControlHeader(
            result.response,
            'private, no-store',
          ),
        }
      }

      return result
    }

    const firstSegment = url.pathname.split('/')[1]
    const locale: ActiveLocale = firstSegment === 'id' ? 'id' : 'en'

    const result = await next({
      context: {
        locale,
      },
    })

    const publicPathname = toPublicPathname(url.pathname)
    if (publicPathname === '/' || isNoIndexPath(publicPathname)) {
      return {
        ...result,
        response: withCacheControlHeader(result.response, 'private, no-store'),
      }
    }

    return result
  },
)

export const csrfServerFnMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === 'serverFn',
})

export const startInstance = createStart(() => ({
  requestMiddleware: [
    canonicalAndLegacyRedirectMiddleware,
    rootLocalePreferenceMiddleware,
    localeHeaderMiddleware,
    csrfServerFnMiddleware,
  ],
}))
