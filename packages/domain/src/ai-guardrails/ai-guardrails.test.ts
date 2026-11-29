import { describe, expect, it } from 'vitest'
import {
  CONTROLLED_TOOL_DEFINITIONS,
  createBookingRequestDef,
  rankHybridRagChunks,
  scrubJsonValue,
  scrubPiiText,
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
})
