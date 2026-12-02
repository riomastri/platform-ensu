import { describe, expect, it } from 'vitest'
import {
  CONTROLLED_TOOL_DEFINITIONS,
  createBookingRequestDef,
  rankHybridRagChunks,
  scrubJsonValue,
  scrubPiiText,
  searchDestinationsDef,
  validateItinerary,
} from './index'

describe('ai-guardrails domain (PII Scrubber, validate_itinerary, 13 Tools, Hybrid RAG)', () => {
  it('scrubs NIK, passport, email, phone, card, and address bidirectionally', () => {
    const raw =
      'Nama saya Budi, NIK 1371012345678901, Paspor A1234567, email budi@example.com, WA +6281234567890, kartu 4111222233334444, alamat Jl. Sudirman No. 45 Padang.'
    const res = scrubPiiText(raw)
    expect(res.scrubbedText).not.toContain('1371012345678901')
    expect(res.scrubbedText).not.toContain('A1234567')
    expect(res.scrubbedText).not.toContain('budi@example.com')
    expect(res.scrubbedText).not.toContain('+6281234567890')
    expect(res.scrubbedText).not.toContain('4111222233334444')
    expect(res.scrubbedText).not.toContain('Jl. Sudirman No. 45')
    expect(res.redactionCount).toBeGreaterThanOrEqual(5)

    const jsonScrubbed = scrubJsonValue({
      note: 'Contact +628111222333 or test@domain.id',
    })
    expect(jsonScrubbed.note).toContain('[REDACTED_PHONE]')
    expect(jsonScrubbed.note).toContain('[REDACTED_EMAIL]')
  })

  it('deterministically blocks Gunung Marapi, non-Saturday Pacu Jawi, Mentawai without H-1, and family >4.5h drive', () => {
    // 2026-12-06 is Sunday (invalid for Pacu Jawi)
    const invalid = validateItinerary({
      paxProfile: 'family',
      stops: [
        {
          destinationSlug: 'gunung-marapi',
          activityTitle: 'Marapi Summit',
          serviceDate: '2026-12-05',
          estimatedDriveHours: 2,
        },
        {
          destinationSlug: 'tanah-datar-pacu-jawi',
          activityTitle: 'Pacu Jawi',
          serviceDate: '2026-12-06',
          estimatedDriveHours: 5.5,
        },
        {
          destinationSlug: 'siberut-mentawai',
          activityTitle: 'Mentawai Immersion',
          serviceDate: '2026-12-08',
          hasPadangHMinus1Buffer: false,
        },
      ],
    })
    expect(invalid.valid).toBe(false)
    expect(invalid.violations.length).toBe(4)

    // 2026-12-05 is Saturday (valid for Pacu Jawi)
    const valid = validateItinerary({
      paxProfile: 'family',
      stops: [
        {
          destinationSlug: 'tanah-datar-pacu-jawi',
          activityTitle: 'Pacu Jawi',
          serviceDate: '2026-12-05',
          estimatedDriveHours: 3.5,
        },
        {
          destinationSlug: 'bukit-lawang',
          activityTitle: 'Orangutan Ethical Trek',
          serviceDate: '2026-12-07',
          estimatedDriveHours: 4.0,
        },
      ],
    })
    expect(valid.valid).toBe(true)
    expect(valid.requiredProtocols.some((p) => p.includes('Biosecurity'))).toBe(
      true,
    )
  })

  it('registers exact 13 Controlled Tools with needsApproval on create_booking_request', () => {
    expect(CONTROLLED_TOOL_DEFINITIONS).toHaveLength(13)
    expect(createBookingRequestDef.needsApproval).toBe(true)
  })

  it('exposes only geographic metadata in search_destinations outputSchema without isBookable', () => {
    const itemShape = searchDestinationsDef.outputSchema.element.shape
    expect(Object.keys(itemShape).sort()).toEqual(['id', 'name', 'slug', 'wave'])
    expect('isBookable' in itemShape).toBe(false)

    const parsed = searchDestinationsDef.outputSchema.parse([
      {
        id: 'reg-mentawai',
        slug: 'mentawai',
        name: 'Kepulauan Mentawai',
        wave: 1,
        isBookable: true,
      },
    ])

    expect(parsed).toEqual([
      {
        id: 'reg-mentawai',
        slug: 'mentawai',
        name: 'Kepulauan Mentawai',
        wave: 1,
      },
    ])
    expect('isBookable' in (parsed[0] ?? {})).toBe(false)
  })

  it('ranks Hybrid RAG candidates with 0.65 cosine + 0.35 RRF', () => {
    const ranked = rankHybridRagChunks([
      {
        id: '1',
        sourceType: 'experience',
        sourceId: 'e1',
        title: 'Mentawai',
        contentText: 'Mentawai H-1 Padang',
        vectorCosineSimilarity: 0.7,
        ftsRank: 5,
      },
      {
        id: '2',
        sourceType: 'safety_policy',
        sourceId: 's1',
        title: 'Marapi Safety',
        contentText: 'Gunung Marapi closed',
        vectorCosineSimilarity: 0.9,
        ftsRank: 1,
      },
    ])
    expect(ranked[0]?.id).toBe('2')
    expect(ranked[0]?.hybridScore).toBeGreaterThan(ranked[1]?.hybridScore ?? 0)
  })

  it('scrubs PII split across streaming SSE text chunks', async () => {
    const { scrubAiStream } = await import('./index')
    async function* mockChunks() {
      yield {
        type: 'TEXT_MESSAGE_START',
        messageId: 'm1',
        role: 'assistant',
        timestamp: 1,
      }
      yield {
        type: 'TEXT_MESSAGE_CONTENT',
        messageId: 'm1',
        delta: 'Hubungi ',
        timestamp: 2,
      }
      yield {
        type: 'TEXT_MESSAGE_CONTENT',
        messageId: 'm1',
        delta: '0812',
        timestamp: 3,
      }
      yield {
        type: 'TEXT_MESSAGE_CONTENT',
        messageId: 'm1',
        delta: '3456',
        timestamp: 4,
      }
      yield {
        type: 'TEXT_MESSAGE_CONTENT',
        messageId: 'm1',
        delta: '7890 atau user@',
        timestamp: 5,
      }
      yield {
        type: 'TEXT_MESSAGE_CONTENT',
        messageId: 'm1',
        delta: 'example.com sekarang.',
        timestamp: 6,
      }
      yield { type: 'TEXT_MESSAGE_END', messageId: 'm1', timestamp: 7 }
    }

    const out: Array<{ type: string; delta?: string }> = []
    for await (const chunk of scrubAiStream(mockChunks())) {
      out.push(chunk)
    }

    const fullText = out
      .filter((c) => c.type === 'TEXT_MESSAGE_CONTENT')
      .map((c) => c.delta ?? '')
      .join('')
    expect(fullText).toContain('[REDACTED_PHONE]')
    expect(fullText).toContain('[REDACTED_EMAIL]')
    expect(fullText).not.toContain('081234567890')
    expect(fullText).not.toContain('user@example.com')
  })

  it('scrubs 16-digit NIK split across SSE chunks and preserves/scrubs non-text SSE events', async () => {
    const { scrubAiStream } = await import('./index')
    async function* mockMixedChunks() {
      yield { type: 'RUN_STARTED', threadId: 't1', runId: 'r1', timestamp: 1 }
      yield {
        type: 'TOOL_CALL_START',
        toolCallId: 'tc1',
        toolCallName: 'lookup_booking',
        timestamp: 2,
      }
      yield {
        type: 'TOOL_CALL_RESULT',
        toolCallId: 'tc1',
        content: '{"nik":"1371012345678902","phone":"+628111222333"}',
        timestamp: 3,
      }
      yield {
        type: 'TEXT_MESSAGE_START',
        messageId: 'm2',
        role: 'assistant',
        timestamp: 4,
      }
      yield {
        type: 'TEXT_MESSAGE_CONTENT',
        messageId: 'm2',
        delta: 'NIK Anda adalah 13710123',
        timestamp: 5,
      }
      yield {
        type: 'TEXT_MESSAGE_CONTENT',
        messageId: 'm2',
        delta: '45678901 telah dicatat.',
        timestamp: 6,
      }
      yield { type: 'TEXT_MESSAGE_END', messageId: 'm2', timestamp: 7 }
      yield {
        type: 'RUN_ERROR',
        message: 'Gagal memverifikasi email admin@example.com',
        timestamp: 8,
      }
    }

    const out: Array<Record<string, unknown> & { type: string }> = []
    for await (const chunk of scrubAiStream(mockMixedChunks())) {
      out.push(chunk)
    }

    expect(out.find((c) => c.type === 'RUN_STARTED')).toEqual({
      type: 'RUN_STARTED',
      threadId: 't1',
      runId: 'r1',
      timestamp: 1,
    })
    expect(out.find((c) => c.type === 'TOOL_CALL_START')).toEqual({
      type: 'TOOL_CALL_START',
      toolCallId: 'tc1',
      toolCallName: 'lookup_booking',
      timestamp: 2,
    })

    const toolResult = out.find((c) => c.type === 'TOOL_CALL_RESULT')
    expect(toolResult?.content).toContain('[REDACTED_NIK]')
    expect(toolResult?.content).toContain('[REDACTED_PHONE]')
    expect(toolResult?.content).not.toContain('1371012345678902')
    expect(toolResult?.content).not.toContain('+628111222333')

    const runError = out.find((c) => c.type === 'RUN_ERROR')
    expect(runError?.message).toContain('[REDACTED_EMAIL]')
    expect(runError?.message).not.toContain('admin@example.com')

    const fullText = out
      .filter((c) => c.type === 'TEXT_MESSAGE_CONTENT')
      .map((c) => (typeof c.delta === 'string' ? c.delta : ''))
      .join('')
    expect(fullText).toContain('[REDACTED_NIK]')
    expect(fullText).not.toContain('1371012345678901')
  })
})
