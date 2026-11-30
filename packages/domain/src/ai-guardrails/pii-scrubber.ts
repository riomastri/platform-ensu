const EMAIL_REGEX = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi
const PHONE_REGEX =
  /(?:\+?\d{1,3}[\s.-]?)?(?:\(0\)|0)?8\d{1,3}[\s.-]?\d{3,4}[\s.-]?\d{3,5}\b|\+\d{1,3}[\s.-]?\d{6,14}\b/g
const NIK_REGEX = /\b\d{16}\b/g
const CARD_OR_ACCOUNT_REGEX = /\b(?:\d[ -]*?){13,19}\b/g
const PASSPORT_REGEX =
  /\b(?:passport|paspor)\s*(?:no\.?|nomor|#|:)?\s*[A-Z]{1,2}\d{6,8}\b/gi
const ADDRESS_REGEX =
  /\b(?:jl\.?|jalan|komplek|perum|perumahan|rt\s*\d+\s*\/?\s*rw\s*\d+)\s+[a-z0-9\s.,/-]{5,60}\b/gi

export interface ScrubResult {
  scrubbedText: string
  redactionCount: number
  detectedTypes: string[]
}

/**
 * PII Scrubber dua arah:
 * Menyensor NIK, paspor, email, nomor telepon/WhatsApp, nomor kartu/rekening,
 * dan alamat rinci pada input sebelum keluar ke LLM, output stream LLM, dan log DB.
 */
export function scrubPiiText(input: string): ScrubResult {
  let text = input
  let redactionCount = 0
  const detectedTypes = new Set<string>()

  const replacePattern = (regex: RegExp, token: string, typeLabel: string) => {
    text = text.replace(regex, () => {
      redactionCount += 1
      detectedTypes.add(typeLabel)
      return token
    })
  }

  replacePattern(EMAIL_REGEX, '[REDACTED_EMAIL]', 'email')
  replacePattern(PASSPORT_REGEX, '[REDACTED_PASSPORT]', 'passport')
  replacePattern(NIK_REGEX, '[REDACTED_NIK]', 'nik')
  replacePattern(
    CARD_OR_ACCOUNT_REGEX,
    '[REDACTED_CARD_OR_ACCOUNT]',
    'card_or_account',
  )
  replacePattern(PHONE_REGEX, '[REDACTED_PHONE]', 'phone')
  replacePattern(ADDRESS_REGEX, '[REDACTED_ADDRESS]', 'address')

  return {
    scrubbedText: text,
    redactionCount,
    detectedTypes: [...detectedTypes],
  }
}

export function scrubJsonValue<T>(value: T): T {
  if (typeof value === 'string') {
    return scrubPiiText(value).scrubbedText as T
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubJsonValue(item)) as T
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      out[k] = scrubJsonValue(v)
    }
    return out as T
  }
  return value
}
