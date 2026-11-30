import { sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import {
  boolean,
  customType,
  date,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { user } from './auth'
import {
  aiEscalationCategoryEnum,
  aiEscalationStatusEnum,
  aiLocaleEnum,
  aiMessageRoleEnum,
  aiSourceTypeEnum,
} from './enums'

const vector1024 = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return 'vector(1024)'
  },
  toDriver(value: number[]): string {
    return `[${value.join(',')}]`
  },
  fromDriver(value: string): number[] {
    return value
      .replace(/^\[|\]$/g, '')
      .split(',')
      .filter(Boolean)
      .map(Number)
  },
})

const tsvector = customType<{ data: string; driverData: string }>({
  dataType() {
    return 'tsvector'
  },
})

export const aiThreads = pgTable('ai_threads', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
  visitorSessionHash: text('visitor_session_hash'),
  locale: aiLocaleEnum('locale').default('id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
})

export const aiMessages = pgTable('ai_messages', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  threadId: uuid('thread_id')
    .notNull()
    .references(() => aiThreads.id, { onDelete: 'cascade' }),
  role: aiMessageRoleEnum('role').notNull(),
  contentScrubbed: text('content_scrubbed').notNull(),
  modelProvider: text('model_provider').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
})

export const aiKnowledgeChunks = pgTable('ai_knowledge_chunks', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  locale: aiLocaleEnum('locale').notNull(),
  sourceType: aiSourceTypeEnum('source_type').notNull(),
  sourceId: uuid('source_id').notNull(),
  title: text('title').notNull(),
  contentText: text('content_text').notNull(),
  embedding: vector1024('embedding').notNull(),
  ftsTsv: tsvector('fts_tsv')
    .generatedAlwaysAs(
      (): SQL =>
        sql`to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(content_text, ''))`,
    )
    .notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
})

export const aiToolAuditLogs = pgTable('ai_tool_audit_logs', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  threadId: uuid('thread_id')
    .notNull()
    .references(() => aiThreads.id, { onDelete: 'cascade' }),
  toolName: text('tool_name').notNull(),
  argsScrubbedJson: jsonb('args_scrubbed_json')
    .$type<Record<string, string | number | boolean | null>>()
    .notNull(),
  approvalRequired: boolean('approval_required').default(false).notNull(),
  approvalResolvedByUserId: text('approval_resolved_by_user_id').references(
    () => user.id,
    { onDelete: 'set null' },
  ),
  executionStatus: text('execution_status').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
})

export const aiEscalations = pgTable('ai_escalations', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  threadId: uuid('thread_id')
    .notNull()
    .references(() => aiThreads.id, { onDelete: 'cascade' }),
  userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
  category: aiEscalationCategoryEnum('category').notNull(),
  summaryScrubbed: text('summary_scrubbed').notNull(),
  status: aiEscalationStatusEnum('status').default('OPEN').notNull(),
  assignedCsId: text('assigned_cs_id').references(() => user.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
})

export const aiDailyUsage = pgTable('ai_daily_usage', {
  usageDate: date('usage_date').primaryKey(),
  cfNeuronsEstimated: integer('cf_neurons_estimated').default(0).notNull(),
  cfRequestCount: integer('cf_request_count').default(0).notNull(),
  alibabaFailoverCount: integer('alibaba_failover_count').default(0).notNull(),
})
