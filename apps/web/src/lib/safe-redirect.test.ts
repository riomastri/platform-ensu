import { describe, expect, it } from 'vitest'

import { sanitizeSameOriginRedirect } from './safe-redirect'

describe('sanitizeSameOriginRedirect', () => {
  it('accepts valid same-origin relative paths with queries and hashes', () => {
    expect(sanitizeSameOriginRedirect('/')).toBe('/')
    expect(sanitizeSameOriginRedirect('/bookings')).toBe('/bookings')
    expect(
      sanitizeSameOriginRedirect('/id/bookings/123?tab=details&tag=a&tag=b#top'),
    ).toBe('/id/bookings/123?tab=details&tag=a&tag=b#top')
  })

  it('rejects undefined, empty, and whitespace-only values', () => {
    expect(sanitizeSameOriginRedirect(undefined)).toBe('/')
    expect(sanitizeSameOriginRedirect('')).toBe('/')
    expect(sanitizeSameOriginRedirect('   ')).toBe('/')
    expect(sanitizeSameOriginRedirect('\t\n', '/auth')).toBe('/auth')
  })

  it('rejects protocol-relative URLs and backslash variants', () => {
    expect(sanitizeSameOriginRedirect('//evil.com')).toBe('/')
    expect(sanitizeSameOriginRedirect('///evil.com')).toBe('/')
    expect(sanitizeSameOriginRedirect('/\\evil.com')).toBe('/')
    expect(sanitizeSameOriginRedirect('\\evil.com')).toBe('/')
    expect(sanitizeSameOriginRedirect('/bookings\\..\\evil')).toBe('/')
  })

  it('rejects ASCII control characters', () => {
    expect(sanitizeSameOriginRedirect('/bookings\u0000evil')).toBe('/')
    expect(sanitizeSameOriginRedirect('/bookings\r\nLocation: evil')).toBe('/')
    expect(sanitizeSameOriginRedirect('/\u0009/evil.com')).toBe('/')
    expect(sanitizeSameOriginRedirect('/bookings\u007f')).toBe('/')
  })

  it('rejects external URLs and non-relative inputs', () => {
    expect(sanitizeSameOriginRedirect('https://evil.com')).toBe('/')
    expect(sanitizeSameOriginRedirect('http://evil.com/bookings')).toBe('/')
    expect(sanitizeSameOriginRedirect('javascript:alert(1)')).toBe('/')
    expect(sanitizeSameOriginRedirect('data:text/html,<h1>x</h1>')).toBe('/')
    expect(sanitizeSameOriginRedirect('bookings')).toBe('/')
    expect(sanitizeSameOriginRedirect(' /bookings')).toBe('/')
  })

  it('uses custom fallback when provided', () => {
    expect(sanitizeSameOriginRedirect('https://evil.com', '/id')).toBe('/id')
  })
})
