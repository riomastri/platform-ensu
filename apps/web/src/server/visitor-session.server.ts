import { createHmac, randomUUID } from 'node:crypto'

import { getRequest } from '@tanstack/react-start/server'

export const ANON_COOKIE_NAME = 'ensu_ai_anon'

function getAnonCookieSecret(): string {
  return (
    process.env.ANON_AI_COOKIE_SECRET?.trim() ||
    process.env.BETTER_AUTH_SECRET?.trim() ||
    'dev-anon-ai-secret'
  )
}

export function signVisitorToken(visitorId: string): string {
  const sig = createHmac('sha256', getAnonCookieSecret())
    .update(visitorId)
    .digest('hex')
  return `${visitorId}.${sig}`
}

export function verifyVisitorToken(token: string): string | null {
  const [visitorId, sig] = token.split('.')
  if (!visitorId || !sig) return null
  const expected = createHmac('sha256', getAnonCookieSecret())
    .update(visitorId)
    .digest('hex')
  return sig === expected ? visitorId : null
}

export function hashVisitorId(visitorId: string): string {
  return createHmac('sha256', getAnonCookieSecret())
    .update(`hash:${visitorId}`)
    .digest('hex')
}

export function parseCookie(header: string | null, name: string): string | null {
  if (!header) return null
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=')
    if (k === name) return decodeURIComponent(rest.join('='))
  }
  return null
}

/**
 * Resolves a server-validated `visitorSessionHash` from the signed anonymous
 * cookie on the current request, or generates a fresh ephemeral server-side
 * hash when no valid cookie or request context is present.
 */
export function resolveAnonymousVisitorHash(request?: Request): string {
  let req = request
  if (!req) {
    try {
      req = getRequest()
    } catch {
      req = undefined
    }
  }

  const cookieToken = req
    ? parseCookie(req.headers.get('cookie'), ANON_COOKIE_NAME) ?? ''
    : ''
  const verifiedVisitorId = cookieToken ? verifyVisitorToken(cookieToken) : null
  const visitorId = verifiedVisitorId ?? randomUUID()
  return hashVisitorId(visitorId)
}
