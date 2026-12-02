import { createHmac, randomUUID } from 'node:crypto'

import {
  aiDailyUsage,
  aiEscalations,
  aiMessages,
  aiThreads,
  aiToolAuditLogs,
  db,
  experiences,
  itineraryProducts,
  suppliers,
  transitHubs,
  withTenantContext,
} from '@encounter/db'
import {
  calculateRouteDef,
  calculateTripBudgetDef,
  checkProductAvailabilityDef,
  createBookingRequestDef,
  generateItineraryDraftDef,
  generateItineraryPdfDef,
  getProductDetailsDef,
  getSupplierInformationDef,
  requestHumanAssistanceDef,
  scrubAiStream,
  scrubJsonValue,
  scrubPiiText,
  searchDestinationsDef,
  searchExperiencesDef,
  searchItineraryProductsDef,
  validateItinerary,
  validateItineraryDef,
} from '@encounter/domain/ai-guardrails'
import {
  RATE_LIMIT_POLICIES,
  consumePgRateLimitTx,
} from '@encounter/domain/rate-limit'
import { resolveAiTextAdapter } from '@encounter/integrations/ai-router'
import {
  chat,
  chatParamsFromRequestBody,
  toServerSentEventsResponse,
} from '@tanstack/ai'
import { createFileRoute } from '@tanstack/react-router'
import { and, eq, isNull, sql } from 'drizzle-orm'

import { getAuth } from '#/lib/auth.server'
import { checkProductAvailability } from '#/server/availability.server'
import { createBookingRequestCore } from '#/server/booking-request.server'
import { searchDestinations } from '#/server/destination-search.server'

const MAX_REQUEST_BYTES = 64 * 1024
const MAX_MESSAGES = 30
const MAX_TOTAL_CHARS = 24_000
const ANON_COOKIE_NAME = 'ensu_ai_anon'

export class ThreadOwnershipError extends Error {
  constructor() {
    super('Conversation thread access denied.')
    this.name = 'ThreadOwnershipError'
  }
}

export interface ThreadOwnershipRecord {
  id: string
  userId: string | null
  visitorSessionHash: string | null
}

export interface ThreadCallerPrincipal {
  authUserId: string | null
  visitorSessionHash: string
}

export type ThreadOwnershipDecision =
  | 'authorized'
  | 'claim_for_user'
  | 'denied'

export function evaluateThreadOwnership(
  thread: ThreadOwnershipRecord,
  caller: ThreadCallerPrincipal,
): ThreadOwnershipDecision {
  if (thread.userId !== null) {
    return caller.authUserId === thread.userId ? 'authorized' : 'denied'
  }

  if (
    !thread.visitorSessionHash ||
    thread.visitorSessionHash !== caller.visitorSessionHash
  ) {
    return 'denied'
  }

  return caller.authUserId !== null ? 'claim_for_user' : 'authorized'
}

function getAnonCookieSecret(): string {
  return (
    process.env.ANON_AI_COOKIE_SECRET?.trim() ||
    process.env.BETTER_AUTH_SECRET?.trim() ||
    'dev-anon-ai-secret'
  )
}

function signVisitorToken(visitorId: string): string {
  const sig = createHmac('sha256', getAnonCookieSecret())
    .update(visitorId)
    .digest('hex')
  return `${visitorId}.${sig}`
}

function verifyVisitorToken(token: string): string | null {
  const [visitorId, sig] = token.split('.')
  if (!visitorId || !sig) return null
  const expected = createHmac('sha256', getAnonCookieSecret())
    .update(visitorId)
    .digest('hex')
  return sig === expected ? visitorId : null
}

function hashVisitorId(visitorId: string): string {
  return createHmac('sha256', getAnonCookieSecret())
    .update(`hash:${visitorId}`)
    .digest('hex')
}

function parseCookie(header: string | null, name: string): string | null {
  if (!header) return null
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=')
    if (k === name) return decodeURIComponent(rest.join('='))
  }
  return null
}

export const Route = createFileRoute('/api/concierge')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const rawText = await request.text()
        if (Buffer.byteLength(rawText, 'utf8') > MAX_REQUEST_BYTES) {
          return Response.json(
            { error: 'Request payload exceeds 64KB limit.' },
            { status: 413 },
          )
        }

        let body: Record<string, unknown>
        try {
          body = JSON.parse(rawText) as Record<string, unknown>
        } catch {
          return Response.json({ error: 'Invalid JSON body.' }, { status: 400 })
        }

        const threadId =
          typeof body.threadId === 'string' && body.threadId.length > 0
            ? body.threadId
            : null
        if (!threadId) {
          return Response.json(
            { error: 'threadId is required for AI Concierge Core.' },
            { status: 400 },
          )
        }

        const forwardedProps =
          (body.forwardedProps as Record<string, unknown> | undefined) ?? {}
        const locale = forwardedProps.locale === 'id' ? 'id' : 'en'

        const auth = getAuth()
        const sessionData = await auth.api.getSession({
          headers: request.headers,
        })
        const authUserId = sessionData?.user.id ?? null

        let visitorId = verifyVisitorToken(
          parseCookie(request.headers.get('cookie'), ANON_COOKIE_NAME) ?? '',
        )
        let setCookieHeader: string | null = null
        if (!visitorId) {
          visitorId = randomUUID()
          setCookieHeader = `${ANON_COOKIE_NAME}=${encodeURIComponent(
            signVisitorToken(visitorId),
          )}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`
        }
        const visitorSessionHash = hashVisitorId(visitorId)

        // Enforce Day-1 PG Rate Limiting (per-minute + daily)
        const rateLimitResult = await withTenantContext(
          db,
          {
            actorRole: authUserId ? 'traveler' : 'anonymous',
            userId: authUserId,
          },
          async (tx) => {
            const minuteClass = authUserId
              ? 'ai_concierge_auth_minute'
              : 'ai_concierge_anon_minute'
            const dailyClass = authUserId
              ? 'ai_concierge_auth_daily'
              : 'ai_concierge_anon_daily'
            const identifier = authUserId ?? visitorSessionHash
            const minRes = await consumePgRateLimitTx(
              tx,
              `${minuteClass}:${identifier}`,
              RATE_LIMIT_POLICIES[minuteClass],
            )
            if (!minRes.allowed) return minRes
            return consumePgRateLimitTx(
              tx,
              `${dailyClass}:${identifier}`,
              RATE_LIMIT_POLICIES[dailyClass],
            )
          },
        )

        if (!rateLimitResult.allowed) {
          return Response.json(
            { error: 'AI Concierge rate limit exceeded. Please retry later.' },
            {
              status: 429,
              headers: {
                'Retry-After': String(rateLimitResult.retryAfterSeconds),
              },
            },
          )
        }

        const parsedParams = await chatParamsFromRequestBody(body)
        if (parsedParams.messages.length > MAX_MESSAGES) {
          return Response.json(
            { error: `Maximum ${MAX_MESSAGES} messages allowed per request.` },
            { status: 400 },
          )
        }

        const totalChars = JSON.stringify(parsedParams.messages).length
        if (totalChars > MAX_TOTAL_CHARS) {
          return Response.json(
            { error: 'Conversation context exceeds 24,000 characters.' },
            { status: 400 },
          )
        }

        // PII Scrubber dua arah sebelum kirim ke provider & simpan ke DB
        const scrubbedMessages = parsedParams.messages.map((msg) => {
          if ('content' in msg && typeof msg.content === 'string') {
            return { ...msg, content: scrubPiiText(msg.content).scrubbedText }
          }
          if ('parts' in msg && Array.isArray(msg.parts)) {
            return {
              ...msg,
              parts: msg.parts.map((p) =>
                p.type === 'text'
                  ? { ...p, content: scrubPiiText(p.content).scrubbedText }
                  : p,
              ),
            }
          }
          return msg
        })

        const todayStr = new Date().toISOString().slice(0, 10)
        let usageStats: { cfNeuronsEstimatedToday: number }
        try {
          usageStats = await withTenantContext(
            db,
            { actorRole: 'worker' },
            async (tx) => {
              const authorizeExistingThread = async (
                thread: ThreadOwnershipRecord,
              ) => {
                const ownershipDecision = evaluateThreadOwnership(thread, {
                  authUserId,
                  visitorSessionHash,
                })
                if (ownershipDecision === 'denied') {
                  throw new ThreadOwnershipError()
                }
                if (ownershipDecision === 'claim_for_user' && authUserId) {
                  const claimed = await tx
                    .update(aiThreads)
                    .set({ userId: authUserId })
                    .where(
                      and(eq(aiThreads.id, threadId), isNull(aiThreads.userId)),
                    )
                    .returning({ id: aiThreads.id })
                  if (claimed.length === 0) {
                    throw new ThreadOwnershipError()
                  }
                }
              }

              const existingThreads = await tx
                .select()
                .from(aiThreads)
                .where(eq(aiThreads.id, threadId))
                .for('update')
                .limit(1)
              const existingThread = existingThreads.at(0)

              if (!existingThread) {
                const inserted = await tx
                  .insert(aiThreads)
                  .values({
                    id: threadId,
                    userId: authUserId,
                    visitorSessionHash,
                    locale,
                  })
                  .onConflictDoNothing({ target: aiThreads.id })
                  .returning({ id: aiThreads.id })

                if (inserted.length === 0) {
                  const racedThreads = await tx
                    .select()
                    .from(aiThreads)
                    .where(eq(aiThreads.id, threadId))
                    .for('update')
                    .limit(1)
                  const racedThread = racedThreads.at(0)
                  if (!racedThread) {
                    throw new ThreadOwnershipError()
                  }
                  await authorizeExistingThread(racedThread)
                }
              } else {
                await authorizeExistingThread(existingThread)
              }

              const lastMsg = scrubbedMessages.at(-1)
              const lastText =
                lastMsg &&
                'content' in lastMsg &&
                typeof lastMsg.content === 'string'
                  ? lastMsg.content
                  : lastMsg && 'parts' in lastMsg && Array.isArray(lastMsg.parts)
                    ? lastMsg.parts
                        .filter(
                          (p): p is { type: 'text'; content: string } =>
                            p.type === 'text',
                        )
                        .map((p) => p.content)
                        .join('\n')
                    : null
              if (lastMsg && lastText) {
                await tx.insert(aiMessages).values({
                  threadId,
                  role: lastMsg.role === 'assistant' ? 'assistant' : 'user',
                  contentScrubbed: lastText,
                  modelProvider: 'pending',
                })
              }

              const usageRows = await tx
                .select()
                .from(aiDailyUsage)
                .where(eq(aiDailyUsage.usageDate, todayStr))
                .limit(1)
              const usage = usageRows.at(0)

              return {
                cfNeuronsEstimatedToday: usage?.cfNeuronsEstimated ?? 0,
              }
            },
          )
        } catch (error) {
          if (error instanceof ThreadOwnershipError) {
            return Response.json(
              { error: 'Conversation thread access denied.' },
              { status: 403 },
            )
          }
          throw error
        }

        const { adapter, decision } = resolveAiTextAdapter({
          cfNeuronsEstimatedToday: usageStats.cfNeuronsEstimatedToday,
        })

        const serverTools = [
          searchDestinationsDef.server(
            async ({ query, wave, locale: toolLocale }) =>
              searchDestinations({ query, wave, locale: toolLocale }),
          ),

          searchExperiencesDef.server(
            async ({ category, maxPriceIdr, locale: toolLocale }) => {
              const rows = await withTenantContext(
                db,
                { actorRole: 'anonymous' },
                async (tx) => {
                  return tx
                    .select()
                    .from(experiences)
                    .where(
                      and(
                        eq(experiences.status, 'active'),
                        category
                          ? eq(experiences.category, category)
                          : undefined,
                      ),
                    )
                    .limit(12)
                },
              )
              return rows
                .filter((e) => !maxPriceIdr || e.basePriceIdr <= maxPriceIdr)
                .map((e) => ({
                  id: e.id,
                  slug: e.slug,
                  title: toolLocale === 'id' ? e.titleId : e.titleEn,
                  category: e.category,
                  basePriceIdr: e.basePriceIdr,
                  isFrozenSafety: e.isFrozenSafety,
                }))
            },
          ),

          searchItineraryProductsDef.server(async ({ locale: toolLocale }) => {
            const rows = await withTenantContext(
              db,
              { actorRole: 'anonymous' },
              async (tx) => {
                return tx
                  .select()
                  .from(itineraryProducts)
                  .where(eq(itineraryProducts.isActive, true))
                  .limit(10)
              },
            )
            return rows.map((p) => ({
              id: p.id,
              slug: p.slug,
              title: toolLocale === 'id' ? p.titleId : p.titleEn,
              priceIdr: p.priceIdr,
              minBookingThresholdIdr: p.minBookingThresholdIdr,
            }))
          }),

          getProductDetailsDef.server(async ({ slug }) => {
            const expRows = await withTenantContext(
              db,
              { actorRole: 'anonymous' },
              async (tx) =>
                tx
                  .select()
                  .from(experiences)
                  .where(eq(experiences.slug, slug))
                  .limit(1),
            )
            const exp = expRows.at(0)
            if (!exp) {
              throw new Error(`Experience not found: ${slug}`)
            }
            return {
              id: exp.id,
              slug: exp.slug,
              titleId: exp.titleId,
              titleEn: exp.titleEn,
              basePriceIdr: exp.basePriceIdr,
              inventoryMode: exp.inventoryMode,
              minimumAdvanceHours: exp.minimumAdvanceHours,
              isHighRisk: exp.isHighRisk,
              isFrozenSafety: exp.isFrozenSafety,
            }
          }),

          checkProductAvailabilityDef.server(async (input) => {
            return checkProductAvailability(input)
          }),

          calculateTripBudgetDef.server(async ({ items, applyPdfCreditId }) => {
            const grossTotalIdr = items.reduce(
              (sum, item) => sum + item.unitPriceIdr * item.quantity,
              0,
            )
            const creditAppliedIdr =
              applyPdfCreditId && grossTotalIdr >= 2_500_000 ? 210_000 : 0
            return {
              grossTotalIdr,
              creditAppliedIdr,
              netPayableIdr: Math.max(0, grossTotalIdr - creditAppliedIdr),
            }
          }),

          calculateRouteDef.server(
            async ({ originHubCode, destinationRegionSlug, travelProfile }) => {
              const hubRows = await withTenantContext(
                db,
                { actorRole: 'anonymous' },
                async (tx) =>
                  tx
                    .select()
                    .from(transitHubs)
                    .where(eq(transitHubs.code, originHubCode))
                    .limit(1),
              )
              const hub = hubRows.at(0)
              const requiresHMinus1 =
                destinationRegionSlug.includes('mentawai') ||
                Boolean(hub?.requiresHMinus1)
              return {
                originHubCode,
                destinationRegionSlug,
                estimatedDriveHours: travelProfile === 'family' ? 3.5 : 4.5,
                requiresHMinus1,
                notes: requiresHMinus1
                  ? 'H-1 Padang arrival required before Mentawai ferry.'
                  : 'Standard Wave 1 overland corridor.',
              }
            },
          ),

          getSupplierInformationDef.server(async ({ supplierId }) => {
            const supRows = await withTenantContext(
              db,
              { actorRole: 'anonymous' },
              async (tx) =>
                tx
                  .select({
                    id: suppliers.id,
                    displayName: suppliers.displayName,
                    kybStatus: suppliers.kybStatus,
                    isUrgentApproved: suppliers.isUrgentApproved,
                  })
                  .from(suppliers)
                  .where(eq(suppliers.id, supplierId))
                  .limit(1),
            )
            const sup = supRows.at(0)
            return {
              supplierId: sup?.id ?? supplierId,
              displayName: sup?.displayName ?? 'Verified Local Operator',
              kybApproved: sup?.kybStatus === 'APPROVED',
              supportsUrgentSla: Boolean(sup?.isUrgentApproved),
            }
          }),

          generateItineraryDraftDef.server(
            async ({ corridorWave1RegionIds, days, paxProfile }) => {
              const baseDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
              return {
                paxProfile,
                stops: corridorWave1RegionIds.map((slug, idx) => {
                  const d = new Date(
                    baseDate.getTime() + Math.min(days - 1, idx) * 86_400_000,
                  )
                  return {
                    destinationSlug: slug,
                    activityTitle: `Curated Sumatra Stop (${slug})`,
                    serviceDate: d.toISOString().slice(0, 10),
                    estimatedDriveHours: paxProfile === 'family' ? 3.5 : 4.5,
                  }
                }),
              }
            },
          ),

          validateItineraryDef.server(async (draft) => {
            return validateItinerary(draft)
          }),

          generateItineraryPdfDef.server(async ({ itineraryProductId }) => {
            const slugOrId = itineraryProductId ?? 'west-sumatra-7d'
            return {
              action: 'REDIRECT_READY_MADE_CHECKOUT' as const,
              checkoutUrl: `/${locale}/itineraries/${slugOrId}`,
            }
          }),

          createBookingRequestDef.server(
            async ({
              experienceId,
              startDate,
              endDate,
              paxCount,
              unitCount,
            }) => {
              await withTenantContext(
                db,
                {
                  actorRole: authUserId ? 'traveler' : 'anonymous',
                  userId: authUserId,
                },
                async (tx) => {
                  await tx.insert(aiToolAuditLogs).values({
                    threadId,
                    toolName: 'create_booking_request',
                    argsScrubbedJson: scrubJsonValue({
                      experienceId,
                      startDate,
                      endDate,
                      paxCount,
                      unitCount: unitCount ?? 1,
                    }) as Record<string, string | number | boolean | null>,
                    approvalRequired: true,
                    approvalResolvedByUserId: authUserId,
                    executionStatus: authUserId ? 'APPROVED' : 'AUTH_REQUIRED',
                  })
                },
              )

              if (!authUserId) {
                return {
                  status: 'AUTH_REQUIRED' as const,
                  redirectUrl: `/${locale}/auth?redirect=${encodeURIComponent(
                    `/${locale}/experiences`,
                  )}`,
                  reason: 'AUTHENTICATION_REQUIRED',
                  message:
                    'Authentication is required to create a booking request.',
                }
              }

              try {
                const res = await createBookingRequestCore(
                  {
                    experienceId,
                    serviceStartDate: startDate,
                    serviceEndDate: endDate,
                    paxCount,
                    unitCount,
                  },
                  { userId: authUserId },
                )

                if (res.ok) {
                  return {
                    status: 'BOOKING_CREATED' as const,
                    bookingId: res.bookingId,
                    bookingCode: res.bookingCode,
                    bookingStatus: res.bookingStatus,
                    redirectUrl: `/${locale}/bookings/${res.bookingId}/status`,
                    capacityPreflight: res.capacityPreflight,
                  }
                }

                if (res.status === 'AUTH_REQUIRED') {
                  return {
                    status: 'AUTH_REQUIRED' as const,
                    redirectUrl: `/${locale}/auth?redirect=${encodeURIComponent(
                      `/${locale}/experiences`,
                    )}`,
                    reason: res.reason,
                    message: res.message,
                  }
                }

                if (
                  res.status === 'RATE_LIMITED' ||
                  res.status === 'INTERNAL_ERROR'
                ) {
                  return {
                    status: 'INTERNAL_ERROR' as const,
                    reason: res.reason,
                    message: res.message,
                  }
                }

                return {
                  status: res.status,
                  reason: res.reason,
                  message: res.message,
                }
              } catch {
                return {
                  status: 'INTERNAL_ERROR' as const,
                  reason: 'BOOKING_REQUEST_FAILED',
                  message:
                    'Unable to create booking request right now. Please try again later.',
                }
              }
            },
          ),

          requestHumanAssistanceDef.server(async ({ category, summary }) => {
            const scrubbedSummary = scrubPiiText(summary).scrubbedText
            const escalationRows = await withTenantContext(
              db,
              {
                actorRole: authUserId ? 'traveler' : 'anonymous',
                userId: authUserId,
              },
              async (tx) => {
                return tx
                  .insert(aiEscalations)
                  .values({
                    threadId,
                    userId: authUserId,
                    category,
                    summaryScrubbed: scrubbedSummary,
                    status: 'OPEN',
                  })
                  .returning({
                    id: aiEscalations.id,
                    status: aiEscalations.status,
                  })
              },
            )
            const escalation = escalationRows.at(0)

            return {
              escalationId: escalation?.id ?? randomUUID(),
              queueStatus: escalation?.status ?? 'OPEN',
            }
          }),
        ]

        const stream = chat({
          adapter,
          messages: scrubbedMessages,
          threadId,
          systemPrompts: [
            `You are Encounter Sumatra AI Concierge Core (locale=${locale}).
Only quote canonical IDR prices and availability from database tools.
Never fabricate prices or recommend Gunung Marapi (permanently closed).
For Mentawai, enforce H-1 Padang arrival. For Pacu Jawi, enforce Saturday only.
Never expose PII. Before creating a booking, always invoke create_booking_request so Tool Approval Interrupts can confirm with the traveler.`,
          ],
          tools: serverTools,
        })

        const isCfPrimary = decision.provider === 'cloudflare_glm_4_7_flash'
        const isAlibabaFailover =
          decision.provider === 'alibaba_sg_qwen3_7_flash' ||
          decision.provider === 'alibaba_sg_qwen3_7_plus'

        void withTenantContext(db, { actorRole: 'worker' }, async (tx) => {
          await tx
            .insert(aiDailyUsage)
            .values({
              usageDate: todayStr,
              cfNeuronsEstimated: isCfPrimary ? 240 : 0,
              cfRequestCount: isCfPrimary ? 1 : 0,
              alibabaFailoverCount: isAlibabaFailover ? 1 : 0,
            })
            .onConflictDoUpdate({
              target: aiDailyUsage.usageDate,
              set: {
                cfNeuronsEstimated: sql`${aiDailyUsage.cfNeuronsEstimated} + ${
                  isCfPrimary ? 240 : 0
                }`,
                cfRequestCount: sql`${aiDailyUsage.cfRequestCount} + ${
                  isCfPrimary ? 1 : 0
                }`,
                alibabaFailoverCount: sql`${aiDailyUsage.alibabaFailoverCount} + ${
                  isAlibabaFailover ? 1 : 0
                }`,
              },
            })
        })

        const scrubbedStream = scrubAiStream(stream)
        const sseResponse = toServerSentEventsResponse(scrubbedStream)
        if (setCookieHeader) {
          sseResponse.headers.append('Set-Cookie', setCookieHeader)
        }
        return sseResponse
      },
    },
  },
})
