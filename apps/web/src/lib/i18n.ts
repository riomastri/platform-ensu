import type { Locale } from '@encounter/shared'
import enMessages from '../../messages/en.json'
import idMessages from '../../messages/id.json'

export type Messages = typeof enMessages

export function getMessages(locale: Locale): Messages {
  return locale === 'id' ? idMessages : enMessages
}
