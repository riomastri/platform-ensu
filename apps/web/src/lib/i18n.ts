import type { Locale } from '@encounter/shared'
import enMessages from '../../messages/en.json'
import idMessages from '../../messages/id.json'

export type Messages = typeof enMessages

export function getMessages(locale: Locale): Messages {
  return locale === 'id' ? idMessages : enMessages
}

export function negotiateLocale(
  acceptLanguage: string | null | undefined,
  cookieLocale?: string | null,
): Locale {
  if (cookieLocale === 'id' || cookieLocale === 'en') {
    return cookieLocale
  }
  if (acceptLanguage && acceptLanguage.toLowerCase().includes('id')) {
    return 'id'
  }
  return 'en'
}
