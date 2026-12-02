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

const STREAM_TAIL_HOLDBACK = 96

export interface StreamingPiiScrubber {
  push: (delta: string) => string
  flush: () => string
}

/**
 * Streaming PII scrubber dengan lookbehind window untuk menangkap pola PII
 * (email, telepon/WA, NIK, paspor, kartu/rekening, alamat) yang terpotong antar-chunk.
 */
export function createStreamingPiiScrubber(
  tailHoldback = STREAM_TAIL_HOLDBACK,
): StreamingPiiScrubber {
  let buffer = ''

  return {
    push(delta: string): string {
      if (!delta) return ''
      buffer += delta
      const { scrubbedText } = scrubPiiText(buffer)
      if (scrubbedText.length <= tailHoldback) {
        buffer = scrubbedText
        return ''
      }
      const safeCut = scrubbedText.length - tailHoldback
      const emit = scrubbedText.slice(0, safeCut)
      buffer = scrubbedText.slice(safeCut)
      return emit
    },
    flush(): string {
      if (!buffer) return ''
      const { scrubbedText } = scrubPiiText(buffer)
      buffer = ''
      return scrubbedText
    },
  }
}

export async function* scrubAiStream<T extends { type: string }>(
  stream: AsyncIterable<T>,
): AsyncGenerator<T> {
  const scrubbers = new Map<string, StreamingPiiScrubber>()

  const getScrubber = (messageId: string): StreamingPiiScrubber => {
    let scrubber = scrubbers.get(messageId)
    if (!scrubber) {
      scrubber = createStreamingPiiScrubber()
      scrubbers.set(messageId, scrubber)
    }
    return scrubber
  }

  for await (const rawChunk of stream) {
    const chunk = rawChunk as Record<string, unknown> & { type: string }

    if (
      (chunk.type === 'TEXT_MESSAGE_CONTENT' ||
        chunk.type === 'TEXT_MESSAGE_CHUNK') &&
      typeof chunk.delta === 'string'
    ) {
      const messageId =
        typeof chunk.messageId === 'string' ? chunk.messageId : '__default__'
      const safeDelta = getScrubber(messageId).push(chunk.delta)
      if (safeDelta.length > 0) {
        yield { ...chunk, delta: safeDelta } as unknown as T
      }
      continue
    }

    if (chunk.type === 'TEXT_MESSAGE_END') {
      const messageId =
        typeof chunk.messageId === 'string' ? chunk.messageId : '__default__'
      const scrubber = scrubbers.get(messageId)
      if (scrubber) {
        const flushed = scrubber.flush()
        scrubbers.delete(messageId)
        if (flushed.length > 0) {
          yield {
            type: 'TEXT_MESSAGE_CONTENT',
            messageId,
            timestamp:
              typeof chunk.timestamp === 'number'
                ? chunk.timestamp
                : Date.now(),
            ...(typeof chunk.model === 'string' ? { model: chunk.model } : {}),
            delta: flushed,
          } as unknown as T
        }
      }
      yield rawChunk
      continue
    }

    if (
      chunk.type === 'TOOL_CALL_RESULT' &&
      typeof chunk.content === 'string'
    ) {
      yield {
        ...chunk,
        content: scrubPiiText(chunk.content).scrubbedText,
      } as unknown as T
      continue
    }

    if (chunk.type === 'RUN_ERROR' && typeof chunk.message === 'string') {
      yield {
        ...chunk,
        message: scrubPiiText(chunk.message).scrubbedText,
      } as unknown as T
      continue
    }

    yield rawChunk
  }

  for (const [messageId, scrubber] of scrubbers.entries()) {
    const flushed = scrubber.flush()
    if (flushed.length > 0) {
      yield {
        type: 'TEXT_MESSAGE_CONTENT',
        messageId,
        timestamp: Date.now(),
        delta: flushed,
      } as unknown as T
    }
  }
}
