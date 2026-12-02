import { createHmac } from 'node:crypto'

import { beforeEach, describe, expect, it, vi } from 'vitest'

type ThreadRow = {
  id: string
  userId: string | null
  visitorSessionHash: string | null
  locale: 'id' | 'en'
}

type MessageRow = {
  threadId: string
  role: 'user' | 'assistant'
  contentScrubbed: string
  modelProvider: string
}

const mockState = vi.hoisted(() => ({
  authUserId: null as string | null,
  threads: new Map<string, ThreadRow>(),
  messages: [] as MessageRow[],
  insertThreadCalls: 0,
  updateThreadCalls: 0,
  insertMessageCalls: 0,
  forUpdateCalled: false,
  txRolledBack: false,
  conflictOnNextInsert: false,
  racedThreadToSeed: null as ThreadRow | null,
  resolveAiTextAdapterCalls: 0,
  chatCalls: 0,
  lastChatArgs: null as Record<string, unknown> | null,
}))

vi.mock('@encounter/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@encounter/db')>()

  const buildTx = (draft: {
    threads: Map<string, ThreadRow>
    messages: MessageRow[]
  }) => ({
    select: () => ({
      from: (table: unknown) => {
        if (table === actual.aiThreads) {
          let targetId: string | null = null
          const chain = {
            where: (cond: unknown) => {
              // Extract threadId from drizzle eq() if present, or fall back to single-entry lookup
              const chunks = (cond as { queryChunks?: unknown[] })?.queryChunks
              if (Array.isArray(chunks)) {
                for (const c of chunks) {
                  if (
                    c &&
                    typeof c === 'object' &&
                    'value' in c &&
                    typeof (c as { value: unknown }).value === 'string'
                  ) {
                    targetId = (c as { value: string }).value
                  }
                }
              }
              return chain
            },
            for: (mode: string) => {
              if (mode === 'update') {
                mockState.forUpdateCalled = true
              }
              return chain
            },
            limit: async () => {
              if (targetId && draft.threads.has(targetId)) {
                return [draft.threads.get(targetId)!]
              }
              return []
            },
          }
          return chain
        }

        if (table === actual.aiDailyUsage) {
          const chain = {
            where: () => chain,
            limit: async () => [{ cfNeuronsEstimated: 0 }],
          }
          return chain
        }

        const chain = {
          where: () => chain,
          limit: async () => [],
        }
        return chain
      },
    }),
    insert: (table: unknown) => ({
      values: (vals: Record<string, unknown>) => {
        if (table === actual.aiThreads) {
          const row: ThreadRow = {
            id: vals.id as string,
            userId: (vals.userId as string | null) ?? null,
            visitorSessionHash: (vals.visitorSessionHash as string | null) ?? null,
            locale: (vals.locale as 'id' | 'en') ?? 'id',
          }

          const executeInsert = () => {
            mockState.insertThreadCalls += 1
            if (mockState.conflictOnNextInsert) {
              mockState.conflictOnNextInsert = false
              if (mockState.racedThreadToSeed) {
                draft.threads.set(
                  mockState.racedThreadToSeed.id,
                  mockState.racedThreadToSeed,
                )
              }
              return []
            }
            draft.threads.set(row.id, row)
            return [{ id: row.id }]
          }

          return {
            onConflictDoNothing: () => ({
              returning: async () => executeInsert(),
            }),
            then: (resolve: (v: unknown) => void) => resolve(executeInsert()),
          }
        }

        if (table === actual.aiMessages) {
          mockState.insertMessageCalls += 1
          draft.messages.push({
            threadId: vals.threadId as string,
            role: vals.role as 'user' | 'assistant',
            contentScrubbed: vals.contentScrubbed as string,
            modelProvider: vals.modelProvider as string,
          })
          return Promise.resolve([])
        }

        if (table === actual.aiDailyUsage) {
          return {
            onConflictDoUpdate: async () => [],
          }
        }

        return Promise.resolve([])
      },
    }),
    update: (table: unknown) => ({
      set: (vals: Partial<ThreadRow>) => ({
        where: () => ({
          returning: async () => {
            if (table === actual.aiThreads) {
              mockState.updateThreadCalls += 1
              for (const [id, existing] of draft.threads.entries()) {
                if (existing.userId === null && vals.userId !== undefined) {
                  draft.threads.set(id, { ...existing, userId: vals.userId })
                  return [{ id }]
                }
              }
              return []
            }
            return []
          },
        }),
      }),
    }),
  })

  return {
    ...actual,
    db: {},
    withTenantContext: vi.fn(
      async (
        _db: unknown,
        _ctx: unknown,
        fn: (tx: ReturnType<typeof buildTx>) => Promise<unknown>,
      ) => {
        const draft = {
          threads: new Map(
            Array.from(mockState.threads.entries()).map(([k, v]) => [
              k,
              { ...v },
            ]),
          ),
          messages: [...mockState.messages],
        }
        try {
          const result = await fn(buildTx(draft))
          mockState.threads = draft.threads
          mockState.messages = draft.messages
          return result
        } catch (err) {
          mockState.txRolledBack = true
          throw err
        }
      },
    ),
  }
})

vi.mock('#/lib/auth.server', () => ({
  getAuth: () => ({
    api: {
      getSession: async () =>
        mockState.authUserId ? { user: { id: mockState.authUserId } } : null,
    },
  }),
}))

vi.mock('@encounter/domain/rate-limit', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@encounter/domain/rate-limit')>()
  return {
    ...actual,
    consumePgRateLimitTx: vi.fn(async () => ({
      allowed: true,
      remaining: 10,
      retryAfterSeconds: 0,
    })),
  }
})

vi.mock('@encounter/integrations/ai-router', () => ({
  resolveAiTextAdapter: vi.fn(() => {
    mockState.resolveAiTextAdapterCalls += 1
    return {
      adapter: { name: 'mock-adapter' },
      decision: { provider: 'cloudflare_glm_4_7_flash' },
    }
  }),
}))

vi.mock('@tanstack/ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/ai')>()
  return {
    ...actual,
    chat: vi.fn((args: Record<string, unknown>) => {
      mockState.chatCalls += 1
      mockState.lastChatArgs = args
      return (async function* () {
        yield { type: 'RUN_STARTED', runId: 'run-1' }
      })()
    }),
    toServerSentEventsResponse: vi.fn(
      () =>
        new Response('data: {}\n\n', {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        }),
    ),
  }
})

import { createBookingRequestDef } from '@encounter/domain/ai-guardrails'
import { Route, evaluateThreadOwnership } from '#/routes/api/concierge'
import * as bookingRequestServer from '#/server/booking-request.server'

const THREAD_1 = '01950000-0000-7000-8000-000000000001'
const THREAD_2 = '01950000-0000-7000-8000-000000000002'

function makeSignedAnonCookie(visitorId: string): {
  cookieHeader: string
  visitorSessionHash: string
} {
  const secret =
    process.env.ANON_AI_COOKIE_SECRET?.trim() ||
    process.env.BETTER_AUTH_SECRET?.trim() ||
    'dev-anon-ai-secret'
  const sig = createHmac('sha256', secret).update(visitorId).digest('hex')
  const token = `${visitorId}.${sig}`
  const visitorSessionHash = createHmac('sha256', secret)
    .update(`hash:${visitorId}`)
    .digest('hex')
  return {
    cookieHeader: `ensu_ai_anon=${encodeURIComponent(token)}`,
    visitorSessionHash,
  }
}

async function callConciergePost(opts: {
  threadId: string
  cookie?: string
  locale?: 'id' | 'en'
  messages?: unknown[]
}) {
  const handler = (
    Route.options as unknown as {
      server: { handlers: { POST: (ctx: { request: Request }) => Promise<Response> } }
    }
  ).server.handlers.POST

  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (opts.cookie) {
    headers.set('cookie', opts.cookie)
  }

  const request = new Request('http://localhost/api/concierge', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      threadId: opts.threadId,
      runId: 'run-test-1',
      tools: [],
      context: [],
      forwardedProps: opts.locale ? { locale: opts.locale } : undefined,
      messages: opts.messages ?? [
        {
          id: 'msg-1',
          role: 'user',
          content: 'Halo Sumatra',
        },
      ],
    }),
  })

  return handler({ request })
}

describe('evaluateThreadOwnership', () => {
  it('allows authenticated owner and denies other users and anonymous callers', () => {
    const ownedThread = {
      id: THREAD_1,
      userId: 'user-a',
      visitorSessionHash: 'hash-a',
    }
    expect(
      evaluateThreadOwnership(ownedThread, {
        authUserId: 'user-a',
        visitorSessionHash: 'hash-other',
      }),
    ).toBe('authorized')
    expect(
      evaluateThreadOwnership(ownedThread, {
        authUserId: 'user-b',
        visitorSessionHash: 'hash-a',
      }),
    ).toBe('denied')
    expect(
      evaluateThreadOwnership(ownedThread, {
        authUserId: null,
        visitorSessionHash: 'hash-a',
      }),
    ).toBe('denied')
  })

  it('allows matching anonymous visitor and supports verified cookie claim for authenticated user', () => {
    const anonThread = {
      id: THREAD_1,
      userId: null,
      visitorSessionHash: 'hash-a',
    }
    expect(
      evaluateThreadOwnership(anonThread, {
        authUserId: null,
        visitorSessionHash: 'hash-a',
      }),
    ).toBe('authorized')
    expect(
      evaluateThreadOwnership(anonThread, {
        authUserId: null,
        visitorSessionHash: 'hash-b',
      }),
    ).toBe('denied')
    expect(
      evaluateThreadOwnership(anonThread, {
        authUserId: 'user-a',
        visitorSessionHash: 'hash-b',
      }),
    ).toBe('denied')
    expect(
      evaluateThreadOwnership(anonThread, {
        authUserId: 'user-a',
        visitorSessionHash: 'hash-a',
      }),
    ).toBe('claim_for_user')
  })
})

describe('POST /api/concierge thread ownership enforcement', () => {
  beforeEach(() => {
    mockState.authUserId = null
    mockState.threads.clear()
    mockState.messages = []
    mockState.insertThreadCalls = 0
    mockState.updateThreadCalls = 0
    mockState.insertMessageCalls = 0
    mockState.forUpdateCalled = false
    mockState.txRolledBack = false
    mockState.conflictOnNextInsert = false
    mockState.racedThreadToSeed = null
    mockState.resolveAiTextAdapterCalls = 0
    mockState.chatCalls = 0
    mockState.lastChatArgs = null
  })

  it('1. Authenticated user can continue their own thread', async () => {
    mockState.authUserId = 'user-1'
    mockState.threads.set(THREAD_1, {
      id: THREAD_1,
      userId: 'user-1',
      visitorSessionHash: 'old-hash',
      locale: 'id',
    })

    const res = await callConciergePost({ threadId: THREAD_1, locale: 'en' })
    expect(res.status).toBe(200)
    expect(mockState.forUpdateCalled).toBe(true)
    expect(mockState.insertMessageCalls).toBe(1)
    expect(mockState.messages).toHaveLength(1)
    expect(mockState.resolveAiTextAdapterCalls).toBe(1)
    expect(mockState.chatCalls).toBe(1)
  })

  it('2. Authenticated user cannot access another authenticated user thread', async () => {
    mockState.authUserId = 'user-attacker'
    mockState.threads.set(THREAD_1, {
      id: THREAD_1,
      userId: 'user-victim',
      visitorSessionHash: 'victim-hash',
      locale: 'id',
    })

    const res = await callConciergePost({ threadId: THREAD_1 })
    expect(res.status).toBe(403)
    const body = (await res.json()) as { error: string }
    expect(body.error).toBe('Conversation thread access denied.')
    expect(mockState.txRolledBack).toBe(true)
    expect(mockState.insertMessageCalls).toBe(0)
    expect(mockState.messages).toHaveLength(0)
    expect(mockState.updateThreadCalls).toBe(0)
    expect(mockState.resolveAiTextAdapterCalls).toBe(0)
    expect(mockState.chatCalls).toBe(0)
  })

  it('3. Anonymous visitor can continue their own thread', async () => {
    const visitor = makeSignedAnonCookie('visitor-a')
    mockState.threads.set(THREAD_1, {
      id: THREAD_1,
      userId: null,
      visitorSessionHash: visitor.visitorSessionHash,
      locale: 'id',
    })

    const res = await callConciergePost({
      threadId: THREAD_1,
      cookie: visitor.cookieHeader,
    })
    expect(res.status).toBe(200)
    expect(mockState.forUpdateCalled).toBe(true)
    expect(mockState.insertMessageCalls).toBe(1)
    expect(mockState.chatCalls).toBe(1)
  })

  it('4. Anonymous visitor cannot access another visitor thread', async () => {
    const victim = makeSignedAnonCookie('visitor-victim')
    const attacker = makeSignedAnonCookie('visitor-attacker')
    mockState.threads.set(THREAD_1, {
      id: THREAD_1,
      userId: null,
      visitorSessionHash: victim.visitorSessionHash,
      locale: 'id',
    })

    const res = await callConciergePost({
      threadId: THREAD_1,
      cookie: attacker.cookieHeader,
    })
    expect(res.status).toBe(403)
    expect(mockState.txRolledBack).toBe(true)
    expect(mockState.insertMessageCalls).toBe(0)
    expect(mockState.updateThreadCalls).toBe(0)
    expect(mockState.resolveAiTextAdapterCalls).toBe(0)
    expect(mockState.chatCalls).toBe(0)
  })

  it('5. Authenticated user cannot claim an anonymous thread without matching verified visitor cookie', async () => {
    const victim = makeSignedAnonCookie('visitor-victim')
    const attacker = makeSignedAnonCookie('visitor-attacker')
    mockState.authUserId = 'user-attacker'
    mockState.threads.set(THREAD_1, {
      id: THREAD_1,
      userId: null,
      visitorSessionHash: victim.visitorSessionHash,
      locale: 'id',
    })

    const res = await callConciergePost({
      threadId: THREAD_1,
      cookie: attacker.cookieHeader,
    })
    expect(res.status).toBe(403)
    expect(mockState.txRolledBack).toBe(true)
    expect(mockState.threads.get(THREAD_1)?.userId).toBeNull()
    expect(mockState.insertMessageCalls).toBe(0)
    expect(mockState.updateThreadCalls).toBe(0)
    expect(mockState.chatCalls).toBe(0)
  })

  it('5b. Authenticated user WITH matching verified visitor cookie claims their own anonymous thread atomically', async () => {
    const visitor = makeSignedAnonCookie('visitor-same')
    mockState.authUserId = 'user-1'
    mockState.threads.set(THREAD_1, {
      id: THREAD_1,
      userId: null,
      visitorSessionHash: visitor.visitorSessionHash,
      locale: 'id',
    })

    const res = await callConciergePost({
      threadId: THREAD_1,
      cookie: visitor.cookieHeader,
    })
    expect(res.status).toBe(200)
    expect(mockState.updateThreadCalls).toBe(1)
    expect(mockState.threads.get(THREAD_1)?.userId).toBe('user-1')
    expect(mockState.insertMessageCalls).toBe(1)
  })

  it('6. Anonymous visitor cannot access an authenticated user thread even with matching visitor cookie', async () => {
    const visitor = makeSignedAnonCookie('visitor-same')
    mockState.authUserId = null
    mockState.threads.set(THREAD_1, {
      id: THREAD_1,
      userId: 'user-owner',
      visitorSessionHash: visitor.visitorSessionHash,
      locale: 'id',
    })

    const res = await callConciergePost({
      threadId: THREAD_1,
      cookie: visitor.cookieHeader,
    })
    expect(res.status).toBe(403)
    expect(mockState.txRolledBack).toBe(true)
    expect(mockState.insertMessageCalls).toBe(0)
    expect(mockState.updateThreadCalls).toBe(0)
    expect(mockState.chatCalls).toBe(0)
  })

  it('7. New authenticated conversation binds ownership to the authenticated user', async () => {
    mockState.authUserId = 'user-new'

    const res = await callConciergePost({ threadId: THREAD_2, locale: 'en' })
    expect(res.status).toBe(200)
    const created = mockState.threads.get(THREAD_2)
    expect(created).toBeDefined()
    expect(created?.userId).toBe('user-new')
    expect(created?.visitorSessionHash).toBeTruthy()
    expect(created?.locale).toBe('en')
    expect(mockState.insertMessageCalls).toBe(1)
  })

  it('8. New anonymous conversation binds ownership to the verified visitor hash and sets signed cookie', async () => {
    mockState.authUserId = null

    const res = await callConciergePost({ threadId: THREAD_2 })
    expect(res.status).toBe(200)
    const created = mockState.threads.get(THREAD_2)
    expect(created).toBeDefined()
    expect(created?.userId).toBeNull()
    expect(created?.visitorSessionHash).toMatch(/^[a-f0-9]{64}$/)
    expect(res.headers.get('Set-Cookie')).toContain('ensu_ai_anon=')
    expect(mockState.insertMessageCalls).toBe(1)
  })

  it('9. Concurrent insert conflict re-checks ownership and denies unauthorized racer', async () => {
    mockState.authUserId = 'user-attacker'
    mockState.conflictOnNextInsert = true
    mockState.racedThreadToSeed = {
      id: THREAD_2,
      userId: 'user-winner',
      visitorSessionHash: 'winner-hash',
      locale: 'id',
    }

    const res = await callConciergePost({ threadId: THREAD_2 })
    expect(res.status).toBe(403)
    expect(mockState.txRolledBack).toBe(true)
    expect(mockState.insertMessageCalls).toBe(0)
    expect(mockState.chatCalls).toBe(0)
  })

  it('10. Preserves locale, forwardedProps, and string-content useChat compatibility', async () => {
    mockState.authUserId = 'user-1'

    const res = await callConciergePost({
      threadId: THREAD_1,
      locale: 'en',
      messages: [{ id: 'msg-10', role: 'user', content: 'Plan a 3-day trip' }],
    })
    expect(res.status).toBe(200)
    expect(mockState.messages[0]?.contentScrubbed).toBe('Plan a 3-day trip')
    expect(mockState.lastChatArgs?.threadId).toBe(THREAD_1)
    expect(
      (mockState.lastChatArgs?.systemPrompts as string[])?.[0],
    ).toContain('locale=en')
  })
})

describe('create_booking_request tool delegation & parity', () => {
  beforeEach(() => {
    mockState.authUserId = null
    mockState.threads.clear()
    mockState.messages = []
    mockState.insertThreadCalls = 0
    mockState.updateThreadCalls = 0
    mockState.insertMessageCalls = 0
    mockState.forUpdateCalled = false
    mockState.txRolledBack = false
    mockState.conflictOnNextInsert = false
    mockState.racedThreadToSeed = null
    mockState.resolveAiTextAdapterCalls = 0
    mockState.chatCalls = 0
    mockState.lastChatArgs = null
    vi.restoreAllMocks()
  })

  async function getCreateBookingToolExecute() {
    const res = await callConciergePost({
      threadId: THREAD_1,
      locale: 'en',
    })
    expect(res.status).toBe(200)
    const tools = mockState.lastChatArgs?.tools as Array<{
      name: string
      execute?: (input: Record<string, unknown>) => Promise<unknown>
    }>
    const tool = tools.find((t) => t.name === 'create_booking_request')
    expect(tool).toBeDefined()
    expect(tool?.execute).toBeTypeOf('function')
    return tool!.execute!
  }

  it('11. unauthenticated Concierge caller returns AUTH_REQUIRED and never calls booking core', async () => {
    mockState.authUserId = null
    const spy = vi.spyOn(bookingRequestServer, 'createBookingRequestCore')
    const execute = await getCreateBookingToolExecute()

    const out = await execute({
      experienceId: '01950000-0000-7000-8000-000000000001',
      startDate: '2026-12-10',
      endDate: '2026-12-10',
      paxCount: 2,
    })

    expect(spy).not.toHaveBeenCalled()
    const parsed = createBookingRequestDef.outputSchema.parse(out)
    expect(parsed.status).toBe('AUTH_REQUIRED')
    expect(parsed.redirectUrl).toContain('/en/auth')
  })

  it('12. authenticated Concierge caller delegates to createBookingRequestCore and maps BOOKING_CREATED', async () => {
    mockState.authUserId = 'user-1'
    const spy = vi
      .spyOn(bookingRequestServer, 'createBookingRequestCore')
      .mockResolvedValue({
        ok: true,
        status: 'BOOKING_CREATED',
        bookingId: '01950000-0000-7000-8000-000000000999',
        bookingCode: 'ES-20261201-ABCDEF',
        bookingStatus: 'SUPPLIER_REVIEW',
        durationDays: 2,
        sla: { tier: 'REGULAR_4H', timeoutMinutes: 240 },
        capacityPreflight: {
          available: true,
          remainingCapacity: 5,
          capacityBasis: 'PAX',
        },
        financialSnapshot: {
          grossTotalIdr: 1_000_000,
          pdfCreditAppliedIdr: 0,
          netPayableIdr: 1_000_000,
          commissionRateBps: 1200,
          platformCommissionIdr: 120_000,
          supplierNetIdr: 880_000,
          communityShareIdr: 0,
        },
      })

    const execute = await getCreateBookingToolExecute()
    const out = await execute({
      experienceId: '01950000-0000-7000-8000-000000000001',
      startDate: '2026-12-10',
      endDate: '2026-12-11',
      paxCount: 2,
      unitCount: 1,
    })

    expect(spy).toHaveBeenCalledWith(
      {
        experienceId: '01950000-0000-7000-8000-000000000001',
        serviceStartDate: '2026-12-10',
        serviceEndDate: '2026-12-11',
        paxCount: 2,
        unitCount: 1,
      },
      { userId: 'user-1' },
    )
    const parsed = createBookingRequestDef.outputSchema.parse(out)
    expect(parsed).toMatchObject({
      status: 'BOOKING_CREATED',
      bookingId: '01950000-0000-7000-8000-000000000999',
      bookingCode: 'ES-20261201-ABCDEF',
      bookingStatus: 'SUPPLIER_REVIEW',
      redirectUrl: '/en/bookings/01950000-0000-7000-8000-000000000999/status',
    })
  })

  it('13. maps INELIGIBLE, UNAVAILABLE, INVALID_INPUT, and unexpected errors safely without leaking SQL', async () => {
    mockState.authUserId = 'user-1'
    const spy = vi.spyOn(bookingRequestServer, 'createBookingRequestCore')
    const execute = await getCreateBookingToolExecute()

    for (const status of ['INELIGIBLE', 'UNAVAILABLE', 'INVALID_INPUT'] as const) {
      spy.mockResolvedValueOnce({
        ok: false,
        status,
        reason: `TEST_${status}`,
        message: `Blocked: ${status}`,
      })
      const out = await execute({
        experienceId: '01950000-0000-7000-8000-000000000001',
        startDate: '2026-12-10',
        endDate: '2026-12-10',
        paxCount: 2,
      })
      const parsed = createBookingRequestDef.outputSchema.parse(out)
      expect(parsed).toMatchObject({
        status,
        reason: `TEST_${status}`,
        message: `Blocked: ${status}`,
      })
    }

    spy.mockRejectedValueOnce(
      new Error('SELECT * FROM bookings WHERE secret_key = 123'),
    )
    const errOut = await execute({
      experienceId: '01950000-0000-7000-8000-000000000001',
      startDate: '2026-12-10',
      endDate: '2026-12-10',
      paxCount: 2,
    })
    const parsedErr = createBookingRequestDef.outputSchema.parse(errOut)
    expect(parsedErr.status).toBe('INTERNAL_ERROR')
    expect(parsedErr.message).not.toContain('SELECT')
    expect(parsedErr.message).not.toContain('secret_key')
  })
})
