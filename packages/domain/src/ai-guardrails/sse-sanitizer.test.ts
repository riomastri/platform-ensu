import { describe, expect, it } from 'vitest'
import { AG_UI_EVENT_TYPES, sanitizeConciergeSseStream } from './index'

const UUID_1 = '11111111-1111-4111-8111-111111111111'
const UUID_2 = '22222222-2222-4222-8222-222222222222'

async function collectSanitized(events: unknown[]) {
  const dropped: Array<{ type: string; reason: string }> = []
  async function* gen() {
    for (const ev of events) {
      yield ev
    }
  }
  const out: Array<Record<string, unknown>> = []
  for await (const ev of sanitizeConciergeSseStream(gen(), {
    onDroppedEvent: (info) => dropped.push(info),
  })) {
    out.push(ev)
  }
  const rawSseBytes = out.map((ev) => `data: ${JSON.stringify(ev)}\n\n`).join('')
  return { out, dropped, rawSseBytes }
}

describe('Phase 1B — sanitizeConciergeSseStream (31 AG-UI Events & PII Canaries)', () => {
  it('matches all 31 @ag-ui/core@1.0.0 EventType values exactly', () => {
    const expectedAgUiCoreEventTypes = [
      'ACTIVITY_DELTA',
      'ACTIVITY_SNAPSHOT',
      'CUSTOM',
      'MESSAGES_SNAPSHOT',
      'RAW',
      'REASONING_ENCRYPTED_VALUE',
      'REASONING_END',
      'REASONING_MESSAGE_CHUNK',
      'REASONING_MESSAGE_CONTENT',
      'REASONING_MESSAGE_END',
      'REASONING_MESSAGE_START',
      'REASONING_START',
      'RUN_ERROR',
      'RUN_FINISHED',
      'RUN_STARTED',
      'STATE_DELTA',
      'STATE_SNAPSHOT',
      'STEP_FINISHED',
      'STEP_STARTED',
      'SUBAGENT_ERROR',
      'SUBAGENT_FINISHED',
      'SUBAGENT_STARTED',
      'TEXT_MESSAGE_CHUNK',
      'TEXT_MESSAGE_CONTENT',
      'TEXT_MESSAGE_END',
      'TEXT_MESSAGE_START',
      'TOOL_CALL_ARGS',
      'TOOL_CALL_CHUNK',
      'TOOL_CALL_END',
      'TOOL_CALL_RESULT',
      'TOOL_CALL_START',
    ]
    const registryValues = [...AG_UI_EVENT_TYPES].sort()
    expect(registryValues).toHaveLength(31)
    expect(new Set(registryValues).size).toBe(31)
    expect(registryValues).toEqual(expectedAgUiCoreEventTypes)
  })

  it('handles all 31 recognized AG-UI events according to the fail-closed allowlist', async () => {
    const validApprovalCustom = {
      type: 'CUSTOM',
      name: 'ensu:approval_requested',
      value: {
        id: UUID_1,
        threadId: UUID_2,
        turnId: 'turn-1',
        toolCallId: 'tc-1',
        decisionStatus: 'pending',
        executionStatus: 'not_started',
        executionAttemptCount: 0,
        displaySummary: {
          experienceTitle: 'Mentawai Surf',
          serviceStartDate: '2026-12-10',
          serviceEndDate: '2026-12-12',
          paxCount: 2,
          unitCount: 1,
          netPayableIdr: 4500000,
        },
        quotedTotalIdr: 4500000,
        quotedPolicyVersion: 1,
        resultingBookingId: null,
        lastErrorCode: null,
        expiresAt: '2026-12-04T12:00:00Z',
      },
    }

    const events: unknown[] = [
      { type: 'RUN_STARTED', threadId: UUID_2, runId: 'run-1', metadata: { secret: 'x' } },
      { type: 'STEP_STARTED', stepName: 'planning', stepId: 's-1' },
      { type: 'TEXT_MESSAGE_START', messageId: 'm-1', role: 'assistant' },
      { type: 'TEXT_MESSAGE_CONTENT', messageId: 'm-1', delta: 'Hello traveler!' },
      { type: 'TEXT_MESSAGE_CHUNK', messageId: 'm-2', delta: 'Chunked text' },
      { type: 'TEXT_MESSAGE_END', messageId: 'm-1' },
      {
        type: 'TOOL_CALL_START',
        toolCallId: 'tc-ro',
        toolCallName: 'search_destinations',
        metadata: { internal: true },
      },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'tc-ro', delta: '{"query":"padang"}' },
      { type: 'TOOL_CALL_CHUNK', toolCallId: 'tc-ro', delta: '' },
      { type: 'TOOL_CALL_END', toolCallId: 'tc-ro', input: { raw: 1 }, result: { ok: true } },
      { type: 'TOOL_CALL_RESULT', toolCallId: 'tc-ro', content: 'Found 2 destinations' },
      validApprovalCustom,
      { type: 'STEP_FINISHED', stepName: 'planning', stepId: 's-1' },
      { type: 'RUN_ERROR', code: 'AI_PROVIDER_UNAVAILABLE', message: 'SQLSTATE 42P01 secret' },
      { type: 'RUN_FINISHED', threadId: UUID_2, runId: 'run-1', result: { secret: 'leak' } },
      // 16 disallowed AG-UI types
      { type: 'STATE_SNAPSHOT', snapshot: {} },
      { type: 'STATE_DELTA', delta: [] },
      { type: 'MESSAGES_SNAPSHOT', messages: [] },
      { type: 'ACTIVITY_SNAPSHOT', messageId: 'a1', activityType: 'x', content: {} },
      { type: 'ACTIVITY_DELTA', messageId: 'a1', activityType: 'x', patch: [] },
      { type: 'RAW', event: { secret: 'raw' } },
      { type: 'REASONING_START', messageId: 'r1' },
      { type: 'REASONING_MESSAGE_START', messageId: 'r1', role: 'assistant' },
      { type: 'REASONING_MESSAGE_CONTENT', messageId: 'r1', delta: 'thinking' },
      { type: 'REASONING_MESSAGE_END', messageId: 'r1' },
      { type: 'REASONING_MESSAGE_CHUNK', messageId: 'r1', delta: 'x' },
      { type: 'REASONING_END', messageId: 'r1' },
      { type: 'REASONING_ENCRYPTED_VALUE', subtype: 'message', entityId: 'r1', encryptedValue: 'enc' },
      { type: 'SUBAGENT_STARTED', subagentRunId: 'sr1', subagentName: 's' },
      { type: 'SUBAGENT_FINISHED', subagentRunId: 'sr1' },
      { type: 'SUBAGENT_ERROR', subagentRunId: 'sr1', error: 'err' },
    ]

    const { out, dropped, rawSseBytes } = await collectSanitized(events)
    expect(dropped).toHaveLength(16)
    expect(out.some((e) => e.type === 'RUN_STARTED' && !('metadata' in e))).toBe(true)
    expect(out.some((e) => e.type === 'RUN_FINISHED' && !('result' in e))).toBe(true)
    expect(out.some((e) => e.type === 'CUSTOM' && e.name === 'ensu:approval_requested')).toBe(true)
    expect(rawSseBytes).not.toContain('SQLSTATE')
    expect(rawSseBytes).not.toContain('STATE_SNAPSHOT')
    expect(rawSseBytes).not.toContain('REASONING_')
  })

  it('rejects unknown and malformed events without forwarding raw', async () => {
    const { out, dropped, rawSseBytes } = await collectSanitized([
      null,
      'string-event',
      { notType: 'x' },
      { type: 'UNKNOWN_FUTURE_EVENT', secret: 'canary-unknown' },
      { type: 'TEXT_MESSAGE_CONTENT', delta: 'missing messageId' },
      { type: 'CUSTOM', name: 'ensu:unlisted', value: { secret: 'canary-custom' } },
      { type: 'CUSTOM', name: 'ensu:approval_requested', value: { bad: 'shape' } },
    ])

    expect(out).toHaveLength(0)
    expect(dropped).toHaveLength(7)
    expect(rawSseBytes).toBe('')
  })

  it('scrubs PII split across text chunks and preserves ordering without mutating inputs', async () => {
    const chunk1 = {
      type: 'TEXT_MESSAGE_CONTENT',
      messageId: 'm-split',
      delta: 'Contact supplier at +62812',
    }
    const chunk2 = {
      type: 'TEXT_MESSAGE_CONTENT',
      messageId: 'm-split',
      delta: '34567890 or nik 137101234567',
    }
    const chunk3 = {
      type: 'TEXT_MESSAGE_CONTENT',
      messageId: 'm-split',
      delta: '8901, email guide@sumatra.id.',
    }
    const end = { type: 'TEXT_MESSAGE_END', messageId: 'm-split' }

    const { out, rawSseBytes } = await collectSanitized([
      { type: 'TEXT_MESSAGE_START', messageId: 'm-split', role: 'assistant' },
      chunk1,
      chunk2,
      chunk3,
      end,
    ])

    // Original input objects are never mutated
    expect(chunk1.delta).toBe('Contact supplier at +62812')
    expect(chunk2.delta).toBe('34567890 or nik 137101234567')

    expect(out[0]?.type).toBe('TEXT_MESSAGE_START')
    expect(out[out.length - 1]?.type).toBe('TEXT_MESSAGE_END')
    expect(rawSseBytes).not.toContain('6281234567890')
    expect(rawSseBytes).not.toContain('1371012345678901')
    expect(rawSseBytes).not.toContain('guide@sumatra.id')
    expect(rawSseBytes).toContain('[REDACTED_PHONE]')
    expect(rawSseBytes).toContain('[REDACTED_NIK]')
    expect(rawSseBytes).toContain('[REDACTED_EMAIL]')
  })

  it('redacts sensitive tool args, unknown toolCallIds, and scrubs PII/tokens/SQL/stacks across tool results, CUSTOM, and RUN_ERROR', async () => {
    const { out, rawSseBytes } = await collectSanitized([
      // Sensitive booking tool args: emit {"redacted":true} once and drop subsequent chunks
      { type: 'TOOL_CALL_START', toolCallId: 'tc-book', toolCallName: 'create_booking_request' },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'tc-book', delta: '{"nik":"1371012345678901",' },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'tc-book', delta: '"token":"Bearer supersecrettoken12345"}' },
      {
        type: 'TOOL_CALL_END',
        toolCallId: 'tc-book',
        input: { secret: 'should-strip' },
        result: {
          status: 'PENDING_APPROVAL',
          approvalOperationId: UUID_1,
          expiresAt: '2026-12-04T12:00:00Z',
          supplierPhone: '+6281199988877',
        },
      },
      // Unknown toolCallId args: also redacted
      { type: 'TOOL_CALL_ARGS', toolCallId: 'tc-unknown', delta: '{"passport":"Paspor A1234567"}' },
      // Read-only tool args & result with supplier contact, card, token, SQL error, stack trace
      { type: 'TOOL_CALL_START', toolCallId: 'tc-info', toolCallName: 'get_supplier_information' },
      {
        type: 'TOOL_CALL_ARGS',
        toolCallId: 'tc-info',
        delta: '{"note":"card 4111222233334444 sk_live_canary123456789"}',
      },
      {
        type: 'TOOL_CALL_RESULT',
        toolCallId: 'tc-info',
        content:
          'Supplier WA +6281377776666, Paspor B7654321, ERROR: permission denied for table bookings\n at query (db.ts:42:10)',
      },
      // CUSTOM event with PII inside summaryScrubbed
      {
        type: 'CUSTOM',
        name: 'ensu:escalation_requested',
        value: {
          id: UUID_1,
          threadId: UUID_2,
          turnId: 'turn-2',
          category: 'SAFETY',
          summaryScrubbed: 'Call +6281299990000 or mail ops@supplier.id, JWT eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signaturepart',
          status: 'pending',
          escalationId: null,
          expiresAt: '2026-12-04T12:00:00Z',
        },
      },
      // RUN_ERROR with SQL/stack leak
      {
        type: 'RUN_ERROR',
        code: 'PERSISTENCE_UNAVAILABLE',
        message: 'FATAL: password authentication failed for user app_runtime at pg.ts:10:2',
      },
    ])

    const bookArgs = out.filter(
      (e) => e.type === 'TOOL_CALL_ARGS' && e.toolCallId === 'tc-book',
    )
    expect(bookArgs).toHaveLength(1)
    expect(bookArgs[0]?.delta).toBe('{"redacted":true}')

    const unknownArgs = out.filter(
      (e) => e.type === 'TOOL_CALL_ARGS' && e.toolCallId === 'tc-unknown',
    )
    expect(unknownArgs).toHaveLength(1)
    expect(unknownArgs[0]?.delta).toBe('{"redacted":true}')

    // Raw serialized SSE verification
    expect(rawSseBytes).not.toContain('1371012345678901')
    expect(rawSseBytes).not.toContain('supersecrettoken12345')
    expect(rawSseBytes).not.toContain('6281199988877')
    expect(rawSseBytes).not.toContain('A1234567')
    expect(rawSseBytes).not.toContain('4111222233334444')
    expect(rawSseBytes).not.toContain('sk_live_canary123456789')
    expect(rawSseBytes).not.toContain('6281377776666')
    expect(rawSseBytes).not.toContain('B7654321')
    expect(rawSseBytes).not.toContain('permission denied for table bookings')
    expect(rawSseBytes).not.toContain('db.ts:42:10')
    expect(rawSseBytes).not.toContain('6281299990000')
    expect(rawSseBytes).not.toContain('ops@supplier.id')
    expect(rawSseBytes).not.toContain('eyJhbGciOiJIUzI1NiJ9')
    expect(rawSseBytes).not.toContain('app_runtime')
  })
})
