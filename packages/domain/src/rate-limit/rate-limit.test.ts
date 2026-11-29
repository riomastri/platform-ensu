import { describe, expect, it } from 'vitest'
import { evaluateRateLimitBucket, RATE_LIMIT_POLICIES } from './index'

describe('rate-limit domain (8 endpoint classes)', () => {
  it('defines all Day-1 calibrated policies without Upstash', () => {
    expect(RATE_LIMIT_POLICIES.ai_concierge_anon_minute.limit).toBe(5)
    expect(RATE_LIMIT_POLICIES.ai_concierge_anon_daily.limit).toBe(15)
    expect(RATE_LIMIT_POLICIES.ai_concierge_auth_minute.limit).toBe(10)
    expect(RATE_LIMIT_POLICIES.ai_concierge_auth_daily.limit).toBe(60)
    expect(RATE_LIMIT_POLICIES.voucher_verify_fail.limit).toBe(10)
  })

  it('blocks requests when quota is exceeded and returns retryAfterSeconds', () => {
    const start = new Date('2026-11-29T10:00:00Z')
    const policy = RATE_LIMIT_POLICIES.checkout_initiation // 3 per 10m

    let state = null
    for (let i = 0; i < 3; i += 1) {
      const res = evaluateRateLimitBucket(state, start, policy)
      expect(res.allowed).toBe(true)
      state = res.nextState
    }

    const blocked = evaluateRateLimitBucket(state, start, policy)
    expect(blocked.allowed).toBe(false)
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0)
  })

  it('locks voucher_verify_fail for 15 minutes after 10 failures', () => {
    const start = new Date('2026-11-29T10:00:00Z')
    const policy = RATE_LIMIT_POLICIES.voucher_verify_fail

    let state = null
    for (let i = 0; i < 10; i += 1) {
      const res = evaluateRateLimitBucket(state, start, policy)
      expect(res.allowed).toBe(true)
      state = res.nextState
    }

    const locked = evaluateRateLimitBucket(state, start, policy)
    expect(locked.allowed).toBe(false)
    expect(locked.nextState.blockedUntil).not.toBeNull()
  })
})
