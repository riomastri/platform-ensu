import { eq } from 'drizzle-orm'
import { rateLimitBuckets  } from '@encounter/db'
import type {DbClient} from '@encounter/db';

export type DrizzleTx = Parameters<Parameters<DbClient['transaction']>[0]>[0]

export type RateLimitEndpointClass =
  | 'auth_recovery'
  | 'search_catalog'
  | 'booking_request_confirm'
  | 'checkout_initiation'
  | 'ai_concierge_anon_minute'
  | 'ai_concierge_anon_daily'
  | 'ai_concierge_auth_minute'
  | 'ai_concierge_auth_daily'
  | 'doku_webhook'
  | 'voucher_verify_fail'
  | 'admin_ops'

export interface RateLimitPolicy {
  limit: number
  windowMs: number
  blockDurationMs?: number
}

export const RATE_LIMIT_POLICIES: Record<
  RateLimitEndpointClass,
  RateLimitPolicy
> = {
  auth_recovery: { limit: 10, windowMs: 15 * 60_000 },
  search_catalog: { limit: 60, windowMs: 60_000 },
  booking_request_confirm: { limit: 5, windowMs: 60_000 },
  checkout_initiation: { limit: 3, windowMs: 10 * 60_000 },
  ai_concierge_anon_minute: { limit: 5, windowMs: 60_000 },
  ai_concierge_anon_daily: { limit: 15, windowMs: 24 * 60 * 60_000 },
  ai_concierge_auth_minute: { limit: 10, windowMs: 60_000 },
  ai_concierge_auth_daily: { limit: 60, windowMs: 24 * 60 * 60_000 },
  doku_webhook: { limit: 120, windowMs: 60_000 },
  voucher_verify_fail: {
    limit: 10,
    windowMs: 15 * 60_000,
    blockDurationMs: 15 * 60_000,
  },
  admin_ops: { limit: 30, windowMs: 60_000 },
}

export interface RateLimitBucketState {
  windowStartedAt: Date
  requestCount: number
  blockedUntil: Date | null
}

export interface RateLimitDecision {
  allowed: boolean
  remaining: number
  retryAfterSeconds: number
  nextState: RateLimitBucketState
}

export function evaluateRateLimitBucket(
  current: RateLimitBucketState | null,
  now: Date,
  policy: RateLimitPolicy,
): RateLimitDecision {
  if (current?.blockedUntil && current.blockedUntil > now) {
    const retryAfterSeconds = Math.ceil(
      (current.blockedUntil.getTime() - now.getTime()) / 1000,
    )
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
      nextState: current,
    }
  }

  const windowExpired =
    !current ||
    now.getTime() - current.windowStartedAt.getTime() >= policy.windowMs

  if (windowExpired) {
    return {
      allowed: true,
      remaining: Math.max(0, policy.limit - 1),
      retryAfterSeconds: 0,
      nextState: {
        windowStartedAt: now,
        requestCount: 1,
        blockedUntil: null,
      },
    }
  }

  if (current.requestCount >= policy.limit) {
    const resetAt =
      policy.blockDurationMs !== undefined
        ? new Date(now.getTime() + policy.blockDurationMs)
        : new Date(current.windowStartedAt.getTime() + policy.windowMs)
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((resetAt.getTime() - now.getTime()) / 1000),
    )
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
      nextState: {
        windowStartedAt: current.windowStartedAt,
        requestCount: current.requestCount,
        blockedUntil: policy.blockDurationMs ? resetAt : current.blockedUntil,
      },
    }
  }

  const nextCount = current.requestCount + 1
  return {
    allowed: true,
    remaining: Math.max(0, policy.limit - nextCount),
    retryAfterSeconds: 0,
    nextState: {
      windowStartedAt: current.windowStartedAt,
      requestCount: nextCount,
      blockedUntil: null,
    },
  }
}

export async function consumePgRateLimitTx(
  tx: DrizzleTx,
  bucketKey: string,
  policy: RateLimitPolicy,
  now: Date = new Date(),
): Promise<RateLimitDecision> {
  const existingRows = await tx
    .select()
    .from(rateLimitBuckets)
    .where(eq(rateLimitBuckets.bucketKey, bucketKey))
    .for('update')
  const existing = existingRows.at(0)

  const decision = evaluateRateLimitBucket(
    existing
      ? {
          windowStartedAt: existing.windowStartedAt,
          requestCount: existing.requestCount,
          blockedUntil: existing.blockedUntil,
        }
      : null,
    now,
    policy,
  )

  if (!existing) {
    await tx.insert(rateLimitBuckets).values({
      bucketKey,
      windowStartedAt: decision.nextState.windowStartedAt,
      requestCount: decision.nextState.requestCount,
      blockedUntil: decision.nextState.blockedUntil,
    })
  } else {
    await tx
      .update(rateLimitBuckets)
      .set({
        windowStartedAt: decision.nextState.windowStartedAt,
        requestCount: decision.nextState.requestCount,
        blockedUntil: decision.nextState.blockedUntil,
      })
      .where(eq(rateLimitBuckets.bucketKey, bucketKey))
  }

  return decision
}
