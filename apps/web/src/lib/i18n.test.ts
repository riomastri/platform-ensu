import { i18nConfig } from '@encounter/shared'
import { describe, expect, it } from 'vitest'

import { getMessages } from '#/lib/i18n'
import { readCookieValue } from '#/server/locale.functions'

describe('getMessages', () => {
  it('returns English messages for "en" and Indonesian messages for "id"', () => {
    const en = getMessages('en')
    const id = getMessages('id')

    expect(en).toBeDefined()
    expect(id).toBeDefined()
    expect(en).not.toBe(id)
  })
})

describe('readCookieValue', () => {
  it('reads only ensu_locale and ignores legacy locale cookie', () => {
    expect(
      readCookieValue('locale=en; ensu_locale=id', [i18nConfig.cookieName]),
    ).toBe('id')
    expect(
      readCookieValue('foo=bar; locale=id; baz=1', [i18nConfig.cookieName]),
    ).toBeNull()
  })

  it('returns null when cookie header is missing or no target cookie matches', () => {
    expect(readCookieValue(null, [i18nConfig.cookieName])).toBeNull()
    expect(
      readCookieValue('session=abc', [i18nConfig.cookieName]),
    ).toBeNull()
  })
})
