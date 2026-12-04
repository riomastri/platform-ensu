import {
  ApprovalOperationDtoSchema,
  AvailabilityIntentPromptDtoSchema,
  EscalationConfirmationDtoSchema,
  PlannerStateDtoSchema,
} from './tools-registry'

const EMAIL_REGEX = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi
const PHONE_REGEX =
  /(?:\+?\d{1,3}[\s.-]?)?(?:\(0\)|0)?8\d{1,3}[\s.-]?\d{3,4}[\s.-]?\d{3,5}\b|\+\d{1,3}[\s.-]?\d{6,14}\b/g
const NIK_REGEX = /\b\d{16}\b/g
const CARD_OR_ACCOUNT_REGEX = /\b(?:\d[ -]*?){13,19}\b/g
const PASSPORT_REGEX =
  /\b(?:passport|paspor)\s*(?:no\.?|nomor|#|:)?\s*[A-Z]{1,2}\d{6,8}\b/gi
const ADDRESS_REGEX =
  /\b(?:jl\.?|jalan|komplek|perum|perumahan|rt\s*\d+\s*\/?\s*rw\s*\d+)\s+[a-z0-9\s.,/-]{5,60}\b/gi
const SECRET_TOKEN_REGEX =
  /\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b|\b(?:sk_live_|sk_test_|pk_live_|pk_test_|sk-|ghp_|xox[baprs]-|AKIA|cf_)[A-Za-z0-9_-]{8,}\b/g

const STACK_TRACE_REGEX =
  /(?:\r?\n\s*at\s+[^\r\n]+)+|\b[A-Za-z0-9_.-]+\.(?:ts|js|tsx|jsx|mjs|cjs):\d+:\d+\b/g
const SQL_ERROR_REGEX =
  /\b(?:SQLSTATE\s*\[?[0-9A-Z]{5}\]?|PG::[A-Za-z_]+|ERROR:\s+[^\r\n]{1,160}|DETAIL:\s+[^\r\n]{1,160}|(?:SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+[^\r\n;]{1,160})/gi

export interface ScrubResult {
  scrubbedText: string
  redactionCount: number
  detectedTypes: string[]
}

const UUID_SPAN_REGEX =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi

/**
 * PII Scrubber dua arah:
 * Menyensor NIK, paspor, email, nomor telepon/WhatsApp, nomor kartu/rekening,
 * token/secret, dan alamat rinci pada input sebelum keluar ke LLM, output stream LLM, dan log DB.
 */
export function scrubPiiText(input: string): ScrubResult {
  let text = input
  let redactionCount = 0
  const detectedTypes = new Set<string>()

  const getUuidSpans = (s: string): Array<[number, number]> => {
    const spans: Array<[number, number]> = []
    UUID_SPAN_REGEX.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = UUID_SPAN_REGEX.exec(s)) !== null) {
      spans.push([m.index, m.index + m[0].length])
    }
    return spans
  }

  const replacePattern = (
    regex: RegExp,
    token: string,
    typeLabel: string,
    protectUuids = false,
  ) => {
    const uuidSpans = protectUuids ? getUuidSpans(text) : []
    text = text.replace(regex, (match, ...args) => {
      const offset = args[args.length - 2] as number
      if (
        protectUuids &&
        uuidSpans.some(
          ([start, end]) => offset >= start && offset + match.length <= end,
        )
      ) {
        return match
      }
      redactionCount += 1
      detectedTypes.add(typeLabel)
      return token
    })
  }

  replacePattern(SECRET_TOKEN_REGEX, '[REDACTED_SECRET]', 'secret')
  replacePattern(EMAIL_REGEX, '[REDACTED_EMAIL]', 'email')
  replacePattern(PASSPORT_REGEX, '[REDACTED_PASSPORT]', 'passport')
  replacePattern(NIK_REGEX, '[REDACTED_NIK]', 'nik', true)
  replacePattern(PHONE_REGEX, '[REDACTED_PHONE]', 'phone', true)
  replacePattern(
    CARD_OR_ACCOUNT_REGEX,
    '[REDACTED_CARD_OR_ACCOUNT]',
    'card_or_account',
    true,
  )
  replacePattern(ADDRESS_REGEX, '[REDACTED_ADDRESS]', 'address')

  return {
    scrubbedText: text,
    redactionCount,
    detectedTypes: [...detectedTypes],
  }
}

export function scrubDiagnosticText(input: string): string {
  const withoutSqlOrStack = input
    .replace(STACK_TRACE_REGEX, ' [REDACTED_STACK]')
    .replace(SQL_ERROR_REGEX, '[REDACTED_SQL_DETAIL]')
  return scrubPiiText(withoutSqlOrStack).scrubbedText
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
 * (email, telepon/WA, NIK, paspor, kartu/rekening, token, alamat) yang terpotong antar-chunk.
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

// ============================================================================
// v10.1 Secure SSE Sanitizer (§17 SEC-SSE-01)
// Exact 31 AG-UI EventType values from @ag-ui/core@1.0.0
// ============================================================================

export const AG_UI_EVENT_TYPES = [
  'TEXT_MESSAGE_START',
  'TEXT_MESSAGE_CONTENT',
  'TEXT_MESSAGE_END',
  'TEXT_MESSAGE_CHUNK',
  'TOOL_CALL_START',
  'TOOL_CALL_ARGS',
  'TOOL_CALL_END',
  'TOOL_CALL_CHUNK',
  'TOOL_CALL_RESULT',
  'STATE_SNAPSHOT',
  'STATE_DELTA',
  'MESSAGES_SNAPSHOT',
  'ACTIVITY_SNAPSHOT',
  'ACTIVITY_DELTA',
  'RAW',
  'CUSTOM',
  'RUN_STARTED',
  'RUN_FINISHED',
  'RUN_ERROR',
  'STEP_STARTED',
  'STEP_FINISHED',
  'REASONING_START',
  'REASONING_MESSAGE_START',
  'REASONING_MESSAGE_CONTENT',
  'REASONING_MESSAGE_END',
  'REASONING_MESSAGE_CHUNK',
  'REASONING_END',
  'REASONING_ENCRYPTED_VALUE',
  'SUBAGENT_STARTED',
  'SUBAGENT_FINISHED',
  'SUBAGENT_ERROR',
] as const

export type AgUiEventType = (typeof AG_UI_EVENT_TYPES)[number]

export const CONCIERGE_ALLOWED_CUSTOM_EVENT_NAMES = [
  'ensu:approval_requested',
  'ensu:escalation_requested',
  'ensu:planner_updated',
  'ensu:availability_intent_required',
] as const

export const CONCIERGE_ALLOWED_RUN_ERROR_CODES = [
  'PERSISTENCE_UNAVAILABLE',
  'STREAM_INTERRUPTED',
  'AI_PROVIDER_UNAVAILABLE',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
] as const

export type ConciergeAllowedRunErrorCode =
  (typeof CONCIERGE_ALLOWED_RUN_ERROR_CODES)[number]

const SENSITIVE_ARG_TOOL_NAMES = new Set([
  'create_booking_request',
  'request_human_assistance',
])

const DROPPED_AG_UI_EVENT_TYPES = new Set<string>([
  'STATE_SNAPSHOT',
  'STATE_DELTA',
  'MESSAGES_SNAPSHOT',
  'ACTIVITY_SNAPSHOT',
  'ACTIVITY_DELTA',
  'RAW',
  'REASONING_START',
  'REASONING_MESSAGE_START',
  'REASONING_MESSAGE_CONTENT',
  'REASONING_MESSAGE_END',
  'REASONING_MESSAGE_CHUNK',
  'REASONING_END',
  'REASONING_ENCRYPTED_VALUE',
  'SUBAGENT_STARTED',
  'SUBAGENT_FINISHED',
  'SUBAGENT_ERROR',
])

const ALLOWED_RUN_ERROR_MESSAGES: Record<ConciergeAllowedRunErrorCode, string> =
  {
    PERSISTENCE_UNAVAILABLE: 'Conversation persistence is temporarily unavailable.',
    STREAM_INTERRUPTED: 'The response stream was interrupted. Please retry.',
    AI_PROVIDER_UNAVAILABLE: 'AI Concierge provider is temporarily unavailable.',
    RATE_LIMITED: 'Too many requests. Please wait before trying again.',
    INTERNAL_ERROR: 'An unexpected concierge error occurred.',
  }

export interface SanitizeSseStreamOptions {
  onDroppedEvent?: (info: { type: string; reason: string }) => void
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isFiniteTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function sanitizeSensitiveToolResult(value: unknown): Record<string, unknown> | undefined {
  if (!isPlainRecord(value)) return undefined
  const out: Record<string, unknown> = {}
  const allowKeys = [
    'status',
    'approvalOperationId',
    'confirmationId',
    'expiresAt',
    'redirectUrl',
  ] as const
  for (const key of allowKeys) {
    if (typeof value[key] === 'string') {
      out[key] = scrubPiiText(value[key]).scrubbedText
    }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function sanitizeReadOnlyToolResult(value: unknown): unknown {
  if (typeof value === 'string') {
    return scrubDiagnosticText(value)
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeReadOnlyToolResult(item))
  }
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      if (k === 'stack' || k === 'rawEvent' || k === 'metadata') continue
      out[k] = sanitizeReadOnlyToolResult(v)
    }
    return out
  }
  return value
}

function validateAndSanitizeCustomEvent(
  chunk: Record<string, unknown>,
): Record<string, unknown> | null {
  if (!isNonEmptyString(chunk.name)) return null
  const scrubbedValue = scrubJsonValue(chunk.value)

  try {
    switch (chunk.name) {
      case 'ensu:approval_requested': {
        const parsed = ApprovalOperationDtoSchema.parse(scrubbedValue)
        return {
          type: 'CUSTOM',
          name: chunk.name,
          value: parsed,
          ...(isFiniteTimestamp(chunk.timestamp)
            ? { timestamp: chunk.timestamp }
            : {}),
        }
      }
      case 'ensu:escalation_requested': {
        const parsed = EscalationConfirmationDtoSchema.parse(scrubbedValue)
        return {
          type: 'CUSTOM',
          name: chunk.name,
          value: parsed,
          ...(isFiniteTimestamp(chunk.timestamp)
            ? { timestamp: chunk.timestamp }
            : {}),
        }
      }
      case 'ensu:planner_updated': {
        const parsed = PlannerStateDtoSchema.parse(scrubbedValue)
        return {
          type: 'CUSTOM',
          name: chunk.name,
          value: parsed,
          ...(isFiniteTimestamp(chunk.timestamp)
            ? { timestamp: chunk.timestamp }
            : {}),
        }
      }
      case 'ensu:availability_intent_required': {
        const parsed = AvailabilityIntentPromptDtoSchema.parse(scrubbedValue)
        return {
          type: 'CUSTOM',
          name: chunk.name,
          value: parsed,
          ...(isFiniteTimestamp(chunk.timestamp)
            ? { timestamp: chunk.timestamp }
            : {}),
        }
      }
      default:
        return null
    }
  } catch {
    return null
  }
}

/**
 * Fail-closed AG-UI SSE stream sanitizer (§17 SEC-SSE-01).
 * Validates every event against the 31 @ag-ui/core@1.0.0 EventType values,
 * never mutates input objects, and never forwards unknown or malformed events raw.
 */
export async function* sanitizeConciergeSseStream<
  T extends Record<string, unknown> = Record<string, unknown>,
>(
  stream: AsyncIterable<unknown>,
  options?: SanitizeSseStreamOptions,
): AsyncGenerator<T> {
  const textScrubbers = new Map<string, StreamingPiiScrubber>()
  const toolArgScrubbers = new Map<string, StreamingPiiScrubber>()
  const toolCallNames = new Map<string, string>()
  const redactedToolArgsEmitted = new Set<string>()

  const getTextScrubber = (messageId: string): StreamingPiiScrubber => {
    let scrubber = textScrubbers.get(messageId)
    if (!scrubber) {
      scrubber = createStreamingPiiScrubber()
      textScrubbers.set(messageId, scrubber)
    }
    return scrubber
  }

  const getToolArgScrubber = (toolCallId: string): StreamingPiiScrubber => {
    let scrubber = toolArgScrubbers.get(toolCallId)
    if (!scrubber) {
      scrubber = createStreamingPiiScrubber()
      toolArgScrubbers.set(toolCallId, scrubber)
    }
    return scrubber
  }

  const reportDrop = (type: string, reason: string) => {
    options?.onDroppedEvent?.({ type, reason })
  }

  for await (const rawChunk of stream) {
    if (!isPlainRecord(rawChunk) || !isNonEmptyString(rawChunk.type)) {
      reportDrop('UNKNOWN', 'MALFORMED_EVENT')
      continue
    }

    const eventType = rawChunk.type

    if (DROPPED_AG_UI_EVENT_TYPES.has(eventType)) {
      reportDrop(eventType, 'DISALLOWED_EVENT_TYPE')
      continue
    }

    switch (eventType) {
      case 'RUN_STARTED': {
        yield {
          type: 'RUN_STARTED',
          ...(isNonEmptyString(rawChunk.threadId)
            ? { threadId: rawChunk.threadId }
            : {}),
          ...(isNonEmptyString(rawChunk.runId) ? { runId: rawChunk.runId } : {}),
          ...(isFiniteTimestamp(rawChunk.timestamp)
            ? { timestamp: rawChunk.timestamp }
            : {}),
        } as unknown as T
        break
      }

      case 'RUN_FINISHED': {
        yield {
          type: 'RUN_FINISHED',
          ...(isNonEmptyString(rawChunk.threadId)
            ? { threadId: rawChunk.threadId }
            : {}),
          ...(isNonEmptyString(rawChunk.runId) ? { runId: rawChunk.runId } : {}),
          ...(isNonEmptyString(rawChunk.finishReason)
            ? { finishReason: rawChunk.finishReason }
            : {}),
          ...(isFiniteTimestamp(rawChunk.timestamp)
            ? { timestamp: rawChunk.timestamp }
            : {}),
        } as unknown as T
        break
      }

      case 'STEP_STARTED':
      case 'STEP_FINISHED': {
        if (!isNonEmptyString(rawChunk.stepName)) {
          reportDrop(eventType, 'INVALID_STEP_EVENT')
          break
        }
        yield {
          type: eventType,
          stepName: rawChunk.stepName,
          ...(isNonEmptyString(rawChunk.stepId)
            ? { stepId: rawChunk.stepId }
            : {}),
          ...(isFiniteTimestamp(rawChunk.timestamp)
            ? { timestamp: rawChunk.timestamp }
            : {}),
        } as unknown as T
        break
      }

      case 'TEXT_MESSAGE_START': {
        if (!isNonEmptyString(rawChunk.messageId)) {
          reportDrop(eventType, 'MISSING_MESSAGE_ID')
          break
        }
        const role =
          rawChunk.role === 'assistant' ||
          rawChunk.role === 'developer' ||
          rawChunk.role === 'system' ||
          rawChunk.role === 'user'
            ? rawChunk.role
            : undefined
        yield {
          type: 'TEXT_MESSAGE_START',
          messageId: rawChunk.messageId,
          ...(role ? { role } : {}),
          ...(isFiniteTimestamp(rawChunk.timestamp)
            ? { timestamp: rawChunk.timestamp }
            : {}),
        } as unknown as T
        break
      }

      case 'TEXT_MESSAGE_CONTENT': {
        if (
          !isNonEmptyString(rawChunk.messageId) ||
          typeof rawChunk.delta !== 'string'
        ) {
          reportDrop(eventType, 'INVALID_TEXT_CONTENT')
          break
        }
        const safeDelta = getTextScrubber(rawChunk.messageId).push(
          rawChunk.delta,
        )
        if (safeDelta.length > 0) {
          yield {
            type: 'TEXT_MESSAGE_CONTENT',
            messageId: rawChunk.messageId,
            delta: safeDelta,
            ...(isFiniteTimestamp(rawChunk.timestamp)
              ? { timestamp: rawChunk.timestamp }
              : {}),
            ...(isNonEmptyString(rawChunk.model)
              ? { model: rawChunk.model }
              : {}),
          } as unknown as T
        }
        break
      }

      case 'TEXT_MESSAGE_CHUNK': {
        if (typeof rawChunk.delta !== 'string') {
          reportDrop(eventType, 'INVALID_TEXT_CHUNK')
          break
        }
        const messageId = isNonEmptyString(rawChunk.messageId)
          ? rawChunk.messageId
          : '__default__'
        const safeDelta = getTextScrubber(messageId).push(rawChunk.delta)
        if (safeDelta.length > 0) {
          yield {
            type: 'TEXT_MESSAGE_CHUNK',
            ...(isNonEmptyString(rawChunk.messageId)
              ? { messageId: rawChunk.messageId }
              : {}),
            delta: safeDelta,
            ...(isFiniteTimestamp(rawChunk.timestamp)
              ? { timestamp: rawChunk.timestamp }
              : {}),
            ...(isNonEmptyString(rawChunk.model)
              ? { model: rawChunk.model }
              : {}),
          } as unknown as T
        }
        break
      }

      case 'TEXT_MESSAGE_END': {
        if (!isNonEmptyString(rawChunk.messageId)) {
          reportDrop(eventType, 'MISSING_MESSAGE_ID')
          break
        }
        const scrubber = textScrubbers.get(rawChunk.messageId)
        if (scrubber) {
          const flushed = scrubber.flush()
          textScrubbers.delete(rawChunk.messageId)
          if (flushed.length > 0) {
            yield {
              type: 'TEXT_MESSAGE_CONTENT',
              messageId: rawChunk.messageId,
              delta: flushed,
              ...(isFiniteTimestamp(rawChunk.timestamp)
                ? { timestamp: rawChunk.timestamp }
                : {}),
              ...(isNonEmptyString(rawChunk.model)
                ? { model: rawChunk.model }
                : {}),
            } as unknown as T
          }
        }
        yield {
          type: 'TEXT_MESSAGE_END',
          messageId: rawChunk.messageId,
          ...(isFiniteTimestamp(rawChunk.timestamp)
            ? { timestamp: rawChunk.timestamp }
            : {}),
          ...(isNonEmptyString(rawChunk.model)
            ? { model: rawChunk.model }
            : {}),
        } as unknown as T
        break
      }

      case 'TOOL_CALL_START': {
        if (
          !isNonEmptyString(rawChunk.toolCallId) ||
          !isNonEmptyString(rawChunk.toolCallName)
        ) {
          reportDrop(eventType, 'INVALID_TOOL_CALL_START')
          break
        }
        toolCallNames.set(rawChunk.toolCallId, rawChunk.toolCallName)
        yield {
          type: 'TOOL_CALL_START',
          toolCallId: rawChunk.toolCallId,
          toolCallName: rawChunk.toolCallName,
          ...(isNonEmptyString(rawChunk.parentMessageId)
            ? { parentMessageId: rawChunk.parentMessageId }
            : {}),
          ...(isNonEmptyString(rawChunk.finishReason)
            ? { finishReason: rawChunk.finishReason }
            : {}),
          ...(isFiniteTimestamp(rawChunk.timestamp)
            ? { timestamp: rawChunk.timestamp }
            : {}),
        } as unknown as T
        break
      }

      case 'TOOL_CALL_ARGS':
      case 'TOOL_CALL_CHUNK': {
        if (
          !isNonEmptyString(rawChunk.toolCallId) ||
          typeof rawChunk.delta !== 'string'
        ) {
          reportDrop(eventType, 'INVALID_TOOL_CALL_ARGS')
          break
        }
        const toolName = toolCallNames.get(rawChunk.toolCallId)
        if (!toolName || SENSITIVE_ARG_TOOL_NAMES.has(toolName)) {
          if (!redactedToolArgsEmitted.has(rawChunk.toolCallId)) {
            redactedToolArgsEmitted.add(rawChunk.toolCallId)
            yield {
              type: eventType,
              toolCallId: rawChunk.toolCallId,
              delta: '{"redacted":true}',
              ...(isFiniteTimestamp(rawChunk.timestamp)
                ? { timestamp: rawChunk.timestamp }
                : {}),
            } as unknown as T
          }
          break
        }
        const safeDelta = getToolArgScrubber(rawChunk.toolCallId).push(
          rawChunk.delta,
        )
        if (safeDelta.length > 0) {
          yield {
            type: eventType,
            toolCallId: rawChunk.toolCallId,
            delta: safeDelta,
            ...(isFiniteTimestamp(rawChunk.timestamp)
              ? { timestamp: rawChunk.timestamp }
              : {}),
          } as unknown as T
        }
        break
      }

      case 'TOOL_CALL_END': {
        if (!isNonEmptyString(rawChunk.toolCallId)) {
          reportDrop(eventType, 'MISSING_TOOL_CALL_ID')
          break
        }
        const argScrubber = toolArgScrubbers.get(rawChunk.toolCallId)
        if (argScrubber) {
          const flushedArgs = argScrubber.flush()
          toolArgScrubbers.delete(rawChunk.toolCallId)
          if (flushedArgs.length > 0) {
            yield {
              type: 'TOOL_CALL_ARGS',
              toolCallId: rawChunk.toolCallId,
              delta: flushedArgs,
              ...(isFiniteTimestamp(rawChunk.timestamp)
                ? { timestamp: rawChunk.timestamp }
                : {}),
            } as unknown as T
          }
        }

        const toolName =
          toolCallNames.get(rawChunk.toolCallId) ??
          (isNonEmptyString(rawChunk.toolCallName)
            ? rawChunk.toolCallName
            : undefined)
        const isSensitiveOrUnknown =
          !toolName || SENSITIVE_ARG_TOOL_NAMES.has(toolName)

        const rawOutput =
          rawChunk.result !== undefined ? rawChunk.result : rawChunk.output
        const sanitizedOutput =
          rawOutput === undefined
            ? undefined
            : isSensitiveOrUnknown
              ? sanitizeSensitiveToolResult(rawOutput)
              : sanitizeReadOnlyToolResult(rawOutput)

        yield {
          type: 'TOOL_CALL_END',
          toolCallId: rawChunk.toolCallId,
          ...(isNonEmptyString(toolName) ? { toolCallName: toolName } : {}),
          ...(rawChunk.result !== undefined && sanitizedOutput !== undefined
            ? { result: sanitizedOutput }
            : {}),
          ...(rawChunk.output !== undefined &&
          rawChunk.result === undefined &&
          sanitizedOutput !== undefined
            ? { output: sanitizedOutput }
            : {}),
          ...(isFiniteTimestamp(rawChunk.timestamp)
            ? { timestamp: rawChunk.timestamp }
            : {}),
        } as unknown as T
        break
      }

      case 'TOOL_CALL_RESULT': {
        if (
          !isNonEmptyString(rawChunk.toolCallId) ||
          typeof rawChunk.content !== 'string'
        ) {
          reportDrop(eventType, 'INVALID_TOOL_CALL_RESULT')
          break
        }
        yield {
          type: 'TOOL_CALL_RESULT',
          toolCallId: rawChunk.toolCallId,
          content: scrubDiagnosticText(rawChunk.content),
          ...(isNonEmptyString(rawChunk.messageId)
            ? { messageId: rawChunk.messageId }
            : {}),
          ...(isFiniteTimestamp(rawChunk.timestamp)
            ? { timestamp: rawChunk.timestamp }
            : {}),
        } as unknown as T
        break
      }

      case 'CUSTOM': {
        const sanitizedCustom = validateAndSanitizeCustomEvent(rawChunk)
        if (!sanitizedCustom) {
          reportDrop(
            'CUSTOM',
            isNonEmptyString(rawChunk.name)
              ? `INVALID_CUSTOM_${rawChunk.name}`
              : 'INVALID_CUSTOM_EVENT',
          )
          break
        }
        yield sanitizedCustom as unknown as T
        break
      }

      case 'RUN_ERROR': {
        const rawCode = isNonEmptyString(rawChunk.code) ? rawChunk.code : ''
        const code: ConciergeAllowedRunErrorCode = (
          CONCIERGE_ALLOWED_RUN_ERROR_CODES as readonly string[]
        ).includes(rawCode)
          ? (rawCode as ConciergeAllowedRunErrorCode)
          : 'INTERNAL_ERROR'
        yield {
          type: 'RUN_ERROR',
          code,
          message: ALLOWED_RUN_ERROR_MESSAGES[code],
          ...(isFiniteTimestamp(rawChunk.timestamp)
            ? { timestamp: rawChunk.timestamp }
            : {}),
        } as unknown as T
        break
      }

      default: {
        reportDrop(eventType, 'UNKNOWN_EVENT_TYPE')
        break
      }
    }
  }

  for (const [messageId, scrubber] of textScrubbers.entries()) {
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

  for (const [toolCallId, scrubber] of toolArgScrubbers.entries()) {
    const flushed = scrubber.flush()
    if (flushed.length > 0) {
      yield {
        type: 'TOOL_CALL_ARGS',
        toolCallId,
        timestamp: Date.now(),
        delta: flushed,
      } as unknown as T
    }
  }
}

/**
 * @deprecated Transitional legacy stream scrubber for apps/web/src/routes/api/concierge.ts.
 * Do NOT treat as the v10.1 security boundary; use sanitizeConciergeSseStream instead.
 * Remove in Engineering Phase 4.
 */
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
