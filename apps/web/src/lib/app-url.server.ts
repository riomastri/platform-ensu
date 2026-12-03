import '@tanstack/react-start/server-only'

const LOCAL_HTTP_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

export function getValidatedAppUrl(): string {
  const raw = process.env.APP_URL?.trim()

  if (!raw) {
    throw new Error(
      'APP_URL is not configured. Set APP_URL to a valid origin (e.g. https://encountersumatra.com).',
    )
  }

  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error(
      `APP_URL "${raw}" is not a valid URL. Include http:// or https://.`,
    )
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `APP_URL "${raw}" must use http:// or https:// protocol.`,
    )
  }

  if (!parsed.hostname) {
    throw new Error(`APP_URL "${raw}" must include a valid hostname.`)
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error(`APP_URL "${raw}" must not include credentials.`)
  }

  if (parsed.pathname !== '/') {
    throw new Error(`APP_URL "${raw}" must not include a non-root path.`)
  }

  if (
    parsed.search !== '' ||
    parsed.hash !== '' ||
    raw.includes('?') ||
    raw.includes('#')
  ) {
    throw new Error(`APP_URL "${raw}" must not include a query string or hash.`)
  }

  const isProduction = process.env.NODE_ENV === 'production'

  if (isProduction && parsed.protocol !== 'https:') {
    throw new Error(`APP_URL "${raw}" must use https:// in production.`)
  }

  if (
    !isProduction &&
    parsed.protocol === 'http:' &&
    !LOCAL_HTTP_HOSTNAMES.has(parsed.hostname.toLowerCase())
  ) {
    throw new Error(
      `APP_URL "${raw}" may use http:// only for localhost, 127.0.0.1, or ::1.`,
    )
  }

  return parsed.origin
}
