import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { getValidatedAppUrl } from './app-url.server'

describe('getValidatedAppUrl', () => {
  let originalAppUrl: string | undefined
  let originalNodeEnv: string | undefined

  beforeEach(() => {
    originalAppUrl = process.env.APP_URL
    originalNodeEnv = process.env.NODE_ENV
  })

  afterEach(() => {
    if (originalAppUrl === undefined) {
      delete process.env.APP_URL
    } else {
      process.env.APP_URL = originalAppUrl
    }

    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV
    } else {
      process.env.NODE_ENV = originalNodeEnv
    }
  })

  it('accepts https origins and normalizes trailing slashes', () => {
    process.env.NODE_ENV = 'production'
    process.env.APP_URL = 'https://encountersumatra.com/'
    expect(getValidatedAppUrl()).toBe('https://encountersumatra.com')

    process.env.APP_URL = 'https://encountersumatra.com:8443'
    expect(getValidatedAppUrl()).toBe('https://encountersumatra.com:8443')
  })

  it('accepts http only for localhost, 127.0.0.1, and ::1 outside production', () => {
    process.env.NODE_ENV = 'development'

    process.env.APP_URL = 'http://localhost:3000'
    expect(getValidatedAppUrl()).toBe('http://localhost:3000')

    process.env.APP_URL = 'http://127.0.0.1:3000/'
    expect(getValidatedAppUrl()).toBe('http://127.0.0.1:3000')

    process.env.APP_URL = 'http://[::1]:3000'
    expect(getValidatedAppUrl()).toBe('http://[::1]:3000')
  })

  it('rejects http for public hostnames even outside production', () => {
    process.env.NODE_ENV = 'test'
    process.env.APP_URL = 'http://example.com'
    expect(() => getValidatedAppUrl()).toThrow()
  })

  it('rejects http in production even for localhost', () => {
    process.env.NODE_ENV = 'production'
    process.env.APP_URL = 'http://localhost:3000'
    expect(() => getValidatedAppUrl()).toThrow()
  })

  it('rejects missing, malformed, credentialed, path, query, and hash URLs', () => {
    process.env.NODE_ENV = 'development'

    delete process.env.APP_URL
    expect(() => getValidatedAppUrl()).toThrow()

    process.env.APP_URL = '   '
    expect(() => getValidatedAppUrl()).toThrow()

    process.env.APP_URL = 'not-a-url'
    expect(() => getValidatedAppUrl()).toThrow()

    process.env.APP_URL = 'ftp://localhost:3000'
    expect(() => getValidatedAppUrl()).toThrow()

    process.env.APP_URL = 'https://user:pass@encountersumatra.com'
    expect(() => getValidatedAppUrl()).toThrow()

    process.env.APP_URL = 'https://encountersumatra.com/en'
    expect(() => getValidatedAppUrl()).toThrow()

    process.env.APP_URL = 'https://encountersumatra.com?a=1'
    expect(() => getValidatedAppUrl()).toThrow()

    process.env.APP_URL = 'https://encountersumatra.com/?'
    expect(() => getValidatedAppUrl()).toThrow()

    process.env.APP_URL = 'https://encountersumatra.com/#hash'
    expect(() => getValidatedAppUrl()).toThrow()
  })
})
