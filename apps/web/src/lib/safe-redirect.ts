const DUMMY_ORIGIN = 'https://ensu.local'

function hasAsciiControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) {
      return true
    }
  }
  return false
}

export function sanitizeSameOriginRedirect(
  raw: string | undefined,
  fallback = '/',
): string {
  if (typeof raw !== 'string') {
    return fallback
  }

  if (raw.trim().length === 0) {
    return fallback
  }

  if (hasAsciiControlChars(raw) || raw.includes('\\')) {
    return fallback
  }

  if (!raw.startsWith('/') || raw.startsWith('//')) {
    return fallback
  }

  let parsed: URL
  try {
    parsed = new URL(raw, DUMMY_ORIGIN)
  } catch {
    return fallback
  }

  if (
    parsed.origin !== DUMMY_ORIGIN ||
    !parsed.pathname.startsWith('/') ||
    parsed.pathname.startsWith('//')
  ) {
    return fallback
  }

  return `${parsed.pathname}${parsed.search}${parsed.hash}`
}
