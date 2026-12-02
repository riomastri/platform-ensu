import { describe, expect, it, vi } from 'vitest'

import { negotiateLocale } from '#/lib/i18n'
import { Route as IndexRoute } from '#/routes/index'
import { readCookieValue } from '#/server/locale.functions'
import type * as LocaleFunctions from '#/server/locale.functions'

const { negotiateRequestLocaleMock } = vi.hoisted(() => ({
  negotiateRequestLocaleMock: vi.fn<() => Promise<'en' | 'id'>>(),
}))

vi.mock('#/server/locale.functions', async (importOriginal) => {
  const actual = await importOriginal<typeof LocaleFunctions>()
  return {
    ...actual,
    negotiateRequestLocaleFn: negotiateRequestLocaleMock,
  }
})

describe('negotiateLocale', () => {
  it('returns "id" when Accept-Language contains id-ID and no cookie is set', () => {
    expect(negotiateLocale('id-ID,id;q=0.9,en-US;q=0.8', null)).toBe('id')
  })

  it('prioritizes valid cookie locale over Accept-Language header', () => {
    expect(negotiateLocale('id-ID,id;q=0.9', 'en')).toBe('en')
    expect(negotiateLocale('en-US,en;q=0.9', 'id')).toBe('id')
  })

  it('ignores invalid cookie locale and falls back to Accept-Language or default "en"', () => {
    expect(negotiateLocale('id-ID', 'fr')).toBe('id')
    expect(negotiateLocale('fr-FR,fr;q=0.9', 'de')).toBe('en')
    expect(negotiateLocale(undefined, undefined)).toBe('en')
  })
})

describe('readCookieValue', () => {
  it('prioritizes ensu_locale over locale regardless of header order', () => {
    expect(
      readCookieValue('locale=en; ensu_locale=id', ['ensu_locale', 'locale']),
    ).toBe('id')
    expect(
      readCookieValue('foo=bar; locale=id; baz=1', ['ensu_locale', 'locale']),
    ).toBe('id')
  })

  it('returns null when cookie header is missing or no target cookie matches', () => {
    expect(readCookieValue(null, ['ensu_locale', 'locale'])).toBeNull()
    expect(readCookieValue('session=abc', ['ensu_locale', 'locale'])).toBeNull()
  })
})

describe('IndexRoute beforeLoad 302 redirect', () => {
  it('throws a 302 redirect to /$locale using negotiated locale', async () => {
    const beforeLoad = IndexRoute.options.beforeLoad
    expect(beforeLoad).toBeTypeOf('function')

    negotiateRequestLocaleMock.mockResolvedValueOnce('id')
    await expect(beforeLoad?.({} as never)).rejects.toMatchObject({
      options: {
        to: '/$locale',
        params: { locale: 'id' },
        statusCode: 302,
      },
    })

    negotiateRequestLocaleMock.mockResolvedValueOnce('en')
    await expect(beforeLoad?.({} as never)).rejects.toMatchObject({
      options: {
        to: '/$locale',
        params: { locale: 'en' },
        statusCode: 302,
      },
    })
  })
})
