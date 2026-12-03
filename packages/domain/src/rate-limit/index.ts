import { sql } from 'drizzle-orm'
import { rateLimitBuckets } from '@encounter/db'
import type { DbClient } from '@encounter/db'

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
  const windowCutoff = new Date(now.getTime() - policy.windowMs)
  const blockUntilValue =
    policy.blockDurationMs !== undefined
      ? new Date(now.getTime() + policy.blockDurationMs)
      : null

  // Atomic upsert prevents first-request PK races and concurrent counter drift
  const rows = await tx
    .insert(rateLimitBuckets)
    .values({
      bucketKey,
      windowStartedAt: now,
      requestCount: 1,
      blockedUntil: null,
    })
    .onConflictDoUpdate({
      target: rateLimitBuckets.bucketKey,
      set: {
        windowStartedAt: sql`CASE
          WHEN ${rateLimitBuckets.blockedUntil} IS NOT NULL AND ${rateLimitBuckets.blockedUntil} > ${now}
            THEN ${rateLimitBuckets.windowStartedAt}
          WHEN ${rateLimitBuckets.windowStartedAt} <= ${windowCutoff}
            THEN ${now}
          ELSE ${rateLimitBuckets.windowStartedAt}
        END`,
        requestCount: sql`CASE
          WHEN ${rateLimitBuckets.blockedUntil} IS NOT NULL AND ${rateLimitBuckets.blockedUntil} > ${now}
            THEN ${policy.limit + 1}
          WHEN ${rateLimitBuckets.windowStartedAt} <= ${windowCutoff}
            THEN 1
          ELSE LEAST(${rateLimitBuckets.requestCount} + 1, ${policy.limit + 1})
        END`,
        blockedUntil: sql`CASE
          WHEN ${rateLimitBuckets.blockedUntil} IS NOT NULL AND ${rateLimitBuckets.blockedUntil} > ${now}
            THEN ${rateLimitBuckets.blockedUntil}
          WHEN ${rateLimitBuckets.windowStartedAt} <= ${windowCutoff}
            THEN NULL
          WHEN ${rateLimitBuckets.requestCount} >= ${policy.limit}
            THEN ${blockUntilValue}
          ELSE NULL
        END`,
      },
    })
    .returning()

  const updated = rows.at(0)
  if (!updated) {
    throw new Error(`Failed to upsert rate limit bucket: ${bucketKey}`)
  }

  const nextState: RateLimitBucketState = {
    windowStartedAt: updated.windowStartedAt,
    requestCount: updated.requestCount,
    blockedUntil: updated.blockedUntil,
  }

  if (updated.blockedUntil && updated.blockedUntil > now) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(
        1,
        Math.ceil((updated.blockedUntil.getTime() - now.getTime()) / 1000),
      ),
      nextState,
    }
  }

  if (updated.requestCount > policy.limit) {
    const resetAt = new Date(
      updated.windowStartedAt.getTime() + policy.windowMs,
    )
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(
        1,
        Math.ceil((resetAt.getTime() - now.getTime()) / 1000),
      ),
      nextState,
    }
  }

  return {
    allowed: true,
    remaining: Math.max(0, policy.limit - updated.requestCount),
    retryAfterSeconds: 0,
    nextState,
  }
}
