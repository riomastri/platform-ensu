import { integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core'

export const rateLimitBuckets = pgTable('rate_limit_buckets', {
  bucketKey: text('bucket_key').primaryKey(),
  windowStartedAt: timestamp('window_started_at', {
    withTimezone: true,
  }).notNull(),
  requestCount: integer('request_count').default(0).notNull(),
  blockedUntil: timestamp('blocked_until', { withTimezone: true }),
})
