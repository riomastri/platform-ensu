import { describe, expect, it } from 'vitest'
import {
  CANONICAL_JSON_VERSION,
  CanonicalJsonError,
  canonicalJsonV1,
  computeAiMessagePayloadSha256,
  computeApprovalAttemptRequestHash,
  computeEscalationConfirmationAttemptRequestHash,
  computeEscalationFallbackRequestHash,
  computePdfReservationRequestFingerprint,
  sha256CanonicalJsonV1,
} from './index'

const UUID_1 = '11111111-1111-4111-8111-111111111111'
const UUID_2 = '22222222-2222-4222-8222-222222222222'

describe('Phase 1C — Canonical JSON v1 and SHA-256 (§13.1)', () => {
  it('declares canonicalization version v1', () => {
    expect(CANONICAL_JSON_VERSION).toBe('v1')
  })

  it('normalizes strings and keys to Unicode NFC and sorts keys by UTF-16 code units', () => {
    // NFD 'e\u0301' vs NFC '\u00e9'
    const nfd = canonicalJsonV1({ b: 'cafe\u0301', a: 1 })
    const nfc = canonicalJsonV1({ a: 1, b: 'caf\u00e9' })
    expect(nfd).toBe(nfc)
    expect(nfd).toBe('{"a":1,"b":"café"}')

    // UTF-16 code unit ordering ('Z' = 90 < '_' = 95 < 'a' = 97)
    expect(canonicalJsonV1({ a: 1, _: 2, Z: 3 })).toBe('{"Z":3,"_":2,"a":1}')

    // Key NFC collision is rejected
    expect(() =>
      canonicalJsonV1({ ['cafe\u0301']: 1, ['caf\u00e9']: 2 }),
    ).toThrow(CanonicalJsonError)
  })

  it('handles nested objects, arrays, null vs omitted undefined, and -0 -> 0', () => {
    const out = canonicalJsonV1({
      z: -0,
      a: null,
      omitted: undefined,
      arr: [3, { y: undefined, x: null, b: 'hi', a: true }, 1],
    })
    expect(out).toBe('{"a":null,"arr":[3,{"a":true,"b":"hi","x":null},1],"z":0}')
  })

  it('rejects non-finite numbers and unsupported types', () => {
    expect(() => canonicalJsonV1(NaN)).toThrow(CanonicalJsonError)
    expect(() => canonicalJsonV1(Infinity)).toThrow(CanonicalJsonError)
    expect(() => canonicalJsonV1(-Infinity)).toThrow(CanonicalJsonError)
    expect(() => canonicalJsonV1(undefined)).toThrow(CanonicalJsonError)
    expect(() => canonicalJsonV1([1, undefined, 2])).toThrow(CanonicalJsonError)
    expect(() => canonicalJsonV1(BigInt(42))).toThrow(CanonicalJsonError)
    expect(() => canonicalJsonV1(() => {})).toThrow(CanonicalJsonError)
    expect(() => canonicalJsonV1(Symbol('s'))).toThrow(CanonicalJsonError)
    expect(() => canonicalJsonV1(new Date('2026-12-04T00:00:00Z'))).toThrow(
      CanonicalJsonError,
    )
    expect(() => canonicalJsonV1(new Map())).toThrow(CanonicalJsonError)
    expect(() => canonicalJsonV1(new Set())).toThrow(CanonicalJsonError)
  })

  it('produces exact deterministic SHA-256 test vectors', () => {
    // sha256('{"a":1,"b":2}') = 43258cff783fe7036d8a43033f830adfc60ec037382473548ac742b888292777
    expect(sha256CanonicalJsonV1({ b: 2, a: 1 })).toBe(
      '43258cff783fe7036d8a43033f830adfc60ec037382473548ac742b888292777',
    )
  })

  it('computes deterministic SHA-256 hashes for all 5 v10.1 §13.1 targets', () => {
    const h1 = computeAiMessagePayloadSha256({
      action: 'chat',
      threadId: undefined,
      turnId: 'turn-1',
      message: 'Halo Sumatra',
    })
    const h1ExplicitNull = computeAiMessagePayloadSha256({
      action: 'chat',
      threadId: null,
      turnId: 'turn-1',
      message: 'Halo Sumatra',
    })
    expect(h1).toMatch(/^[0-9a-f]{64}$/)
    expect(h1).toBe(h1ExplicitNull)

    const h2 = computeApprovalAttemptRequestHash({
      approvalOperationId: UUID_1,
      decision: 'approve',
    })
    expect(h2).toMatch(/^[0-9a-f]{64}$/)
    expect(h2).not.toBe(
      computeApprovalAttemptRequestHash({
        approvalOperationId: UUID_1,
        decision: 'reject',
      }),
    )

    const h3 = computeEscalationConfirmationAttemptRequestHash({
      confirmationId: UUID_2,
      decision: 'confirm',
    })
    expect(h3).toMatch(/^[0-9a-f]{64}$/)

    const h4 = computeEscalationFallbackRequestHash({
      threadId: null,
      category: 'SAFETY',
      summary: 'Need help with Padang ferry schedule',
    })
    expect(h4).toMatch(/^[0-9a-f]{64}$/)

    const h5 = computePdfReservationRequestFingerprint({
      threadId: UUID_1,
      planRevision: 2,
      planHash: 'a'.repeat(64),
    })
    expect(h5).toMatch(/^[0-9a-f]{64}$/)
  })
})
