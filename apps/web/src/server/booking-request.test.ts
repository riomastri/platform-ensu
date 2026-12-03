import {
  availabilitySchedules,
  bookingStatusAuditLogs,
  bookings,
  experiences,
  inventoryHolds,
  notificationsOutbox,
  suppliers,
} from '@encounter/db'
import { PgDialect } from 'drizzle-orm/pg-core'
import {
  COMMISSION_RATE_BPS_DAILY_3P,
  COMMISSION_RATE_BPS_MULTIDAY_3P,
} from '@encounter/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockState = vi.hoisted(() => ({
  authUserId: 'user-traveler-1' as string | null,
  rateAllowed: true,
  catalogRecord: null as Record<string, unknown> | null,
  hasInsurerConfirmation: false,
  schedules: [] as Array<{
    id: string
    experienceId: string
    slotLabel: string
    serviceDate: string
    totalCapacity: number
    committedCapacity: number
    isBlackout: boolean
    scheduledStartAt: Date
    scheduledEndAt: Date
  }>,
  activeHolds: [] as Array<{ scheduleId: string; activeQty: number }>,
  insertedBookings: [] as Array<Record<string, unknown>>,
  insertedAuditLogs: [] as Array<Record<string, unknown>>,
  insertedOutbox: [] as Array<Record<string, unknown>>,
  insertedHolds: [] as Array<Record<string, unknown>>,
  enqueuedJobs: [] as Array<{
    queueName: string
    data: object
    options?: Record<string, unknown>
  }>,
}))

vi.mock('#/lib/boss.server', () => ({
  enqueueJobInTx: vi.fn(
    async (
      _tx: unknown,
      queueName: string,
      data: object,
      options?: Record<string, unknown>,
    ) => {
      mockState.enqueuedJobs.push({ queueName, data, options })
      return 'job-1'
    },
  ),
}))

vi.mock('#/server/session.server', () => ({
  requireAuthenticatedUser: vi.fn(async () => {
    if (!mockState.authUserId) {
      throw new Error('UNAUTHORIZED')
    }
    return { userId: mockState.authUserId }
  }),
}))

vi.mock('@encounter/domain/rate-limit', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@encounter/domain/rate-limit')>()
  return {
    ...actual,
    consumePgRateLimitTx: vi.fn(async () => ({
      allowed: mockState.rateAllowed,
      remaining: mockState.rateAllowed ? 9 : 0,
      retryAfterSeconds: mockState.rateAllowed ? 0 : 60,
    })),
  }
})

const pgDialect = new PgDialect()

function buildMockTx() {
  return {
    execute: async (query: Parameters<PgDialect['sqlToQuery']>[0]) => {
      const compiled = pgDialect.sqlToQuery(query)
      if (compiled.sql.includes('check_experience_insurer_confirmation')) {
        return {
          rows: [{ has_confirmation: Boolean(mockState.hasInsurerConfirmation) }],
        }
      }
      if (compiled.sql.includes('get_active_inventory_holds_by_schedule')) {
        return {
          rows: mockState.activeHolds.map((h) => ({
            schedule_id: h.scheduleId,
            active_qty: h.activeQty,
          })),
        }
      }
      throw new Error(`Unexpected execute SQL in booking-request test: ${compiled.sql}`)
    },
    select: () => ({
      from: (table: unknown) => {
        if (table === experiences) {
          const chain = {
            innerJoin: () => chain,
            where: () => chain,
            limit: async () =>
              mockState.catalogRecord ? [mockState.catalogRecord] : [],
          }
          return chain
        }
        if (table === suppliers) {
          const chain = {
            where: () => chain,
            limit: async () => [],
          }
          return chain
        }
        if (table === availabilitySchedules) {
          const chain = {
            where: () => chain,
            orderBy: async () => mockState.schedules,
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
        if (table === bookings) {
          const row = {
            id: '01950000-0000-7000-8000-000000000999',
            ...vals,
          }
          mockState.insertedBookings.push(row)
          return {
            returning: async () => [row],
          }
        }
        if (table === bookingStatusAuditLogs) {
          mockState.insertedAuditLogs.push(vals)
          return Promise.resolve([])
        }
        if (table === notificationsOutbox) {
          mockState.insertedOutbox.push(vals)
          return Promise.resolve([])
        }
        if (table === inventoryHolds) {
          mockState.insertedHolds.push(vals)
          return Promise.resolve([])
        }
        return {
          returning: async () => [],
        }
      },
    }),
  }
}

vi.mock('@encounter/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@encounter/db')>()
  return {
    ...actual,
    db: {},
    withTenantContext: vi.fn(
      async (
        _db: unknown,
        _ctx: unknown,
        fn: (tx: ReturnType<typeof buildMockTx>) => Promise<unknown>,
      ) => fn(buildMockTx()),
    ),
  }
})

import { createBookingRequestCore } from '#/server/booking-request.server'
import { handleCreateBookingRequest } from '#/server/booking.functions'

const EXP_ID = '01950000-0000-7000-8000-000000000001'
const SUP_ID = '01950000-0000-7000-8000-000000000010'
const SCHED_1 = '01950000-0000-7000-8000-000000000101'
const SCHED_2 = '01950000-0000-7000-8000-000000000102'
const FIXED_NOW = new Date('2026-12-01T00:00:00Z')

function makeCatalog(overrides: Record<string, unknown> = {}) {
  return {
    experienceId: EXP_ID,
    slug: 'bukittinggi-canyon-walk',
    titleEn: 'Bukittinggi Canyon Walk',
    status: 'active',
    isFrozenSafety: false,
    isHighRisk: false,
    operatorTier: '3P',
    basePriceIdr: 500_000,
    inventoryMode: 'PER_PAX',
    capacityBasis: 'PAX',
    maxPaxPerUnit: null,
    minimumAdvanceHours: 24,
    supportsUrgentSla: false,
    urgentBookingWindowHours: null,
    defaultActivityEndTimeWib: '17:00:00',
    communitySharePct: null,
    customCancelPolicyJson: { tier: 'standard' },
    policyVersion: 2,
    supplierId: SUP_ID,
    supplierKybStatus: 'APPROVED',
    supplierIsActive: true,
    supplierIsUrgentApproved: false,
    ...overrides,
  }
}

function makeSchedule(overrides: Record<string, unknown> = {}) {
  return {
    id: SCHED_1,
    experienceId: EXP_ID,
    slotLabel: 'default',
    serviceDate: '2026-12-10',
    totalCapacity: 10,
    committedCapacity: 2,
    isBlackout: false,
    scheduledStartAt: new Date('2026-12-10T01:00:00Z'), // 08:00 WIB
    scheduledEndAt: new Date('2026-12-10T10:00:00Z'), // 17:00 WIB
    ...overrides,
  }
}

function resetFixtures() {
  mockState.authUserId = 'user-traveler-1'
  mockState.rateAllowed = true
  mockState.catalogRecord = makeCatalog()
  mockState.hasInsurerConfirmation = false
  mockState.schedules = [makeSchedule()]
  mockState.activeHolds = []
  mockState.insertedBookings = []
  mockState.insertedAuditLogs = []
  mockState.insertedOutbox = []
  mockState.insertedHolds = []
  mockState.enqueuedJobs = []
}

describe('createBookingRequestCore & standard createBookingRequestFn', () => {
  beforeEach(() => {
    resetFixtures()
  })

  it('1. creates SUPPLIER_REVIEW booking with audit, outbox, timeout, and zero inventory holds', async () => {
    const res = await createBookingRequestCore(
      {
        experienceId: EXP_ID,
        serviceStartDate: '2026-12-10',
        serviceEndDate: '2026-12-10',
        paxCount: 2,
        unitCount: 1,
      },
      { userId: 'user-traveler-1' },
      { now: () => FIXED_NOW },
    )

    expect(res.ok).toBe(true)
    if (!res.ok) return

    expect(res.bookingStatus).toBe('SUPPLIER_REVIEW')
    expect(res.durationDays).toBe(1)
    expect(res.sla).toMatchObject({
      tier: 'REGULAR_4H',
      timeoutMinutes: 240,
    })
    expect(res.capacityPreflight).toEqual({
      available: true,
      remainingCapacity: 8,
      capacityBasis: 'PAX',
    })
    expect(res.financialSnapshot.commissionRateBps).toBe(
      COMMISSION_RATE_BPS_DAILY_3P,
    )

    expect(mockState.insertedBookings).toHaveLength(1)
    expect(mockState.insertedBookings[0]?.bookingStatus).toBe('SUPPLIER_REVIEW')
    expect(mockState.insertedAuditLogs).toHaveLength(1)
    expect(mockState.insertedAuditLogs[0]).toMatchObject({
      actorUserId: 'user-traveler-1',
      actorRole: 'traveler',
      fromState: 'BOOKING_REQUESTED',
      toState: 'SUPPLIER_REVIEW',
    })
    expect(mockState.insertedOutbox).toHaveLength(1)
    expect(mockState.insertedOutbox[0]).toMatchObject({
      recipientUserId: 'user-traveler-1',
      channel: 'email',
      templateCode: 'BOOKING_REQUEST_SUBMITTED',
    })
    expect(mockState.enqueuedJobs).toHaveLength(1)
    expect(mockState.enqueuedJobs[0]?.queueName).toBe('booking.review-timeout')
    expect(mockState.insertedHolds).toHaveLength(0)
  })

  it('2. standard handleCreateBookingRequest delegates to core and produces same side effects', async () => {
    const res = await handleCreateBookingRequest({
      experienceId: EXP_ID,
      serviceStartDate: '2026-12-10',
      serviceEndDate: '2026-12-10',
      paxCount: 2,
      unitCount: 1,
    })

    expect(res.bookingId).toBe('01950000-0000-7000-8000-000000000999')
    expect(res.bookingCode).toMatch(/^ES-\d{8}-[0-9A-F]{6}$/)
    expect(res.sla).toMatchObject({
      tier: 'REGULAR_4H',
      timeoutMinutes: 240,
    })
    expect(mockState.insertedBookings).toHaveLength(1)
    expect(mockState.insertedAuditLogs).toHaveLength(1)
    expect(mockState.insertedOutbox).toHaveLength(1)
    expect(mockState.enqueuedJobs).toHaveLength(1)
    expect(mockState.insertedHolds).toHaveLength(0)
  })

  it('3. rejects inactive experience with no partial records', async () => {
    mockState.catalogRecord = makeCatalog({ status: 'paused' })
    const res = await createBookingRequestCore(
      {
        experienceId: EXP_ID,
        serviceStartDate: '2026-12-10',
        serviceEndDate: '2026-12-10',
        paxCount: 2,
      },
      { userId: 'user-traveler-1' },
      { now: () => FIXED_NOW },
    )
    expect(res).toMatchObject({
      ok: false,
      status: 'INELIGIBLE',
      reason: 'EXPERIENCE_NOT_ACTIVE',
    })
    expect(mockState.insertedBookings).toHaveLength(0)
    expect(mockState.insertedAuditLogs).toHaveLength(0)
    expect(mockState.insertedOutbox).toHaveLength(0)
    expect(mockState.enqueuedJobs).toHaveLength(0)
  })

  it('4. rejects frozen safety experience', async () => {
    mockState.catalogRecord = makeCatalog({ isFrozenSafety: true })
    const res = await createBookingRequestCore(
      {
        experienceId: EXP_ID,
        serviceStartDate: '2026-12-10',
        serviceEndDate: '2026-12-10',
        paxCount: 2,
      },
      { userId: 'user-traveler-1' },
      { now: () => FIXED_NOW },
    )
    expect(res).toMatchObject({
      ok: false,
      status: 'INELIGIBLE',
      reason: 'EMERGENCY_FREEZE_ACTIVE',
    })
    expect(mockState.insertedBookings).toHaveLength(0)
  })

  it('5. rejects blocked destination (Gunung Marapi)', async () => {
    mockState.catalogRecord = makeCatalog({ slug: 'gunung-marapi-summit' })
    const res = await createBookingRequestCore(
      {
        experienceId: EXP_ID,
        serviceStartDate: '2026-12-10',
        serviceEndDate: '2026-12-10',
        paxCount: 2,
      },
      { userId: 'user-traveler-1' },
      { now: () => FIXED_NOW },
    )
    expect(res).toMatchObject({
      ok: false,
      status: 'INELIGIBLE',
      reason: 'DESTINATION_BLOCKED_SAFETY',
    })
    expect(mockState.insertedBookings).toHaveLength(0)
  })

  it('6. rejects unapproved or inactive supplier', async () => {
    mockState.catalogRecord = makeCatalog({ supplierKybStatus: 'PENDING' })
    const pendingRes = await createBookingRequestCore(
      {
        experienceId: EXP_ID,
        serviceStartDate: '2026-12-10',
        serviceEndDate: '2026-12-10',
        paxCount: 2,
      },
      { userId: 'user-traveler-1' },
      { now: () => FIXED_NOW },
    )
    expect(pendingRes).toMatchObject({
      ok: false,
      status: 'INELIGIBLE',
      reason: 'SUPPLIER_NOT_ELIGIBLE',
    })

    mockState.catalogRecord = makeCatalog({ supplierIsActive: false })
    const inactiveRes = await createBookingRequestCore(
      {
        experienceId: EXP_ID,
        serviceStartDate: '2026-12-10',
        serviceEndDate: '2026-12-10',
        paxCount: 2,
      },
      { userId: 'user-traveler-1' },
      { now: () => FIXED_NOW },
    )
    expect(inactiveRes).toMatchObject({
      ok: false,
      status: 'INELIGIBLE',
      reason: 'SUPPLIER_NOT_ELIGIBLE',
    })
    expect(mockState.insertedBookings).toHaveLength(0)
  })

  it('7. rejects high-risk experience without written insurer confirmation', async () => {
    mockState.catalogRecord = makeCatalog({ isHighRisk: true })
    mockState.hasInsurerConfirmation = false

    const res = await createBookingRequestCore(
      {
        experienceId: EXP_ID,
        serviceStartDate: '2026-12-10',
        serviceEndDate: '2026-12-10',
        paxCount: 2,
      },
      { userId: 'user-traveler-1' },
      { now: () => FIXED_NOW },
    )
    expect(res).toMatchObject({
      ok: false,
      status: 'INELIGIBLE',
      reason: 'HIGH_RISK_INSURER_CONFIRMATION_REQUIRED',
    })
    expect(mockState.insertedBookings).toHaveLength(0)
  })

  it('8. rejects insufficient advance window using actual schedule start time (not hardcoded 08:00 WIB)', async () => {
    // Now is 2026-12-01T00:00:00Z. Schedule starts 2026-12-01T12:00:00Z (12 hours away), min advance is 24h.
    mockState.schedules = [
      makeSchedule({
        serviceDate: '2026-12-01',
        scheduledStartAt: new Date('2026-12-01T12:00:00Z'),
        scheduledEndAt: new Date('2026-12-01T16:00:00Z'),
      }),
    ]
    const res = await createBookingRequestCore(
      {
        experienceId: EXP_ID,
        serviceStartDate: '2026-12-01',
        serviceEndDate: '2026-12-01',
        paxCount: 2,
      },
      { userId: 'user-traveler-1' },
      { now: () => FIXED_NOW },
    )
    expect(res).toMatchObject({
      ok: false,
      status: 'UNAVAILABLE',
      reason: 'BELOW_MINIMUM_ADVANCE_NOTICE',
    })
    expect(mockState.insertedBookings).toHaveLength(0)
  })

  it('9. rejects invalid date range (reversed or non-calendar date)', async () => {
    const reversed = await createBookingRequestCore(
      {
        experienceId: EXP_ID,
        serviceStartDate: '2026-12-12',
        serviceEndDate: '2026-12-10',
        paxCount: 2,
      },
      { userId: 'user-traveler-1' },
      { now: () => FIXED_NOW },
    )
    expect(reversed).toMatchObject({
      ok: false,
      status: 'INVALID_INPUT',
      reason: 'INVALID_SERVICE_DATE_RANGE',
    })

    const badCalendar = await createBookingRequestCore(
      {
        experienceId: EXP_ID,
        serviceStartDate: '2026-02-30',
        serviceEndDate: '2026-02-30',
        paxCount: 2,
      },
      { userId: 'user-traveler-1' },
      { now: () => FIXED_NOW },
    )
    expect(badCalendar).toMatchObject({
      ok: false,
      status: 'INVALID_INPUT',
      reason: 'INVALID_SERVICE_DATE_RANGE',
    })
    expect(mockState.insertedBookings).toHaveLength(0)
  })

  it('10. rejects invalid passenger quantity (<=0 or exceeding PER_UNIT maxPaxPerUnit)', async () => {
    const zeroPax = await createBookingRequestCore(
      {
        experienceId: EXP_ID,
        serviceStartDate: '2026-12-10',
        serviceEndDate: '2026-12-10',
        paxCount: 0,
      },
      { userId: 'user-traveler-1' },
      { now: () => FIXED_NOW },
    )
    expect(zeroPax).toMatchObject({
      ok: false,
      status: 'INVALID_INPUT',
      reason: 'INVALID_PAX_COUNT',
    })

    mockState.catalogRecord = makeCatalog({
      inventoryMode: 'PER_UNIT',
      capacityBasis: 'UNIT',
      maxPaxPerUnit: 4,
    })
    const overMaxPax = await createBookingRequestCore(
      {
        experienceId: EXP_ID,
        serviceStartDate: '2026-12-10',
        serviceEndDate: '2026-12-10',
        paxCount: 5,
        unitCount: 1,
      },
      { userId: 'user-traveler-1' },
      { now: () => FIXED_NOW },
    )
    expect(overMaxPax).toMatchObject({
      ok: false,
      status: 'INVALID_INPUT',
      reason: 'INVALID_QUANTITY',
    })
    expect(mockState.insertedBookings).toHaveLength(0)
  })

  it('11. calculates multi-day duration and 3P/1P commercial snapshots correctly', async () => {
    mockState.schedules = [
      makeSchedule({ id: SCHED_1, serviceDate: '2026-12-10' }),
      makeSchedule({
        id: SCHED_2,
        serviceDate: '2026-12-11',
        scheduledStartAt: new Date('2026-12-11T01:00:00Z'),
        scheduledEndAt: new Date('2026-12-11T10:00:00Z'),
      }),
    ]

    const res3p = await createBookingRequestCore(
      {
        experienceId: EXP_ID,
        serviceStartDate: '2026-12-10',
        serviceEndDate: '2026-12-11',
        paxCount: 2,
      },
      { userId: 'user-traveler-1' },
      { now: () => FIXED_NOW },
    )
    expect(res3p.ok).toBe(true)
    if (!res3p.ok) return
    expect(res3p.durationDays).toBe(2)
    expect(res3p.financialSnapshot.commissionRateBps).toBe(
      COMMISSION_RATE_BPS_MULTIDAY_3P,
    )

    mockState.catalogRecord = makeCatalog({
      operatorTier: '1P',
      communitySharePct: '5.00',
    })
    const res1p = await createBookingRequestCore(
      {
        experienceId: EXP_ID,
        serviceStartDate: '2026-12-10',
        serviceEndDate: '2026-12-11',
        paxCount: 2,
      },
      { userId: 'user-traveler-1' },
      { now: () => FIXED_NOW },
    )
    expect(res1p.ok).toBe(true)
    if (!res1p.ok) return
    expect(res1p.financialSnapshot.commissionRateBps).toBe(0)
    expect(res1p.financialSnapshot.supplierNetIdr).toBe(0)
    expect(res1p.financialSnapshot.communityShareIdr).toBe(50_000)
  })

  it('12. enforces schedule coverage and blackout validation consistently', async () => {
    mockState.schedules = []
    const missingSchedule = await createBookingRequestCore(
      {
        experienceId: EXP_ID,
        serviceStartDate: '2026-12-10',
        serviceEndDate: '2026-12-10',
        paxCount: 2,
      },
      { userId: 'user-traveler-1' },
      { now: () => FIXED_NOW },
    )
    expect(missingSchedule).toMatchObject({
      ok: false,
      status: 'UNAVAILABLE',
      reason: 'SCHEDULE_NOT_AVAILABLE',
    })

    mockState.schedules = [makeSchedule({ isBlackout: true })]
    const blackout = await createBookingRequestCore(
      {
        experienceId: EXP_ID,
        serviceStartDate: '2026-12-10',
        serviceEndDate: '2026-12-10',
        paxCount: 2,
      },
      { userId: 'user-traveler-1' },
      { now: () => FIXED_NOW },
    )
    expect(blackout).toMatchObject({
      ok: false,
      status: 'UNAVAILABLE',
      reason: 'BLACKOUT_DATE:2026-12-10',
    })
    expect(mockState.insertedBookings).toHaveLength(0)
  })

  it('13. preserves Option B boundary on insufficient capacity (read-only preflight, no hold)', async () => {
    mockState.schedules = [
      makeSchedule({ totalCapacity: 5, committedCapacity: 4 }),
    ]
    const res = await createBookingRequestCore(
      {
        experienceId: EXP_ID,
        serviceStartDate: '2026-12-10',
        serviceEndDate: '2026-12-10',
        paxCount: 3,
      },
      { userId: 'user-traveler-1' },
      { now: () => FIXED_NOW },
    )
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.bookingStatus).toBe('SUPPLIER_REVIEW')
    expect(res.capacityPreflight).toEqual({
      available: false,
      remainingCapacity: 1,
      capacityBasis: 'PAX',
      reason: 'INSUFFICIENT_CAPACITY',
    })
    expect(mockState.insertedHolds).toHaveLength(0)
  })

  it('14. ignores any extra client-supplied identity or commercial fields', async () => {
    const untrustedPayload = {
      experienceId: EXP_ID,
      serviceStartDate: '2026-12-10',
      serviceEndDate: '2026-12-10',
      paxCount: 2,
      unitCount: 1,
      userId: 'attacker-user-id',
      unitPriceIdr: 1,
      commissionRateBps: 0,
      bookingStatus: 'BOOKING_CONFIRMED',
    } as unknown as Parameters<typeof createBookingRequestCore>[0]

    const res = await createBookingRequestCore(
      untrustedPayload,
      { userId: 'user-traveler-1' },
      { now: () => FIXED_NOW },
    )

    expect(res.ok).toBe(true)
    expect(mockState.insertedBookings[0]?.userId).toBe('user-traveler-1')
    expect(mockState.insertedBookings[0]?.unitPriceIdr).toBe(500_000)
    expect(mockState.insertedBookings[0]?.grossTotalIdr).toBe(1_000_000)
    expect(mockState.insertedBookings[0]?.bookingStatus).toBe('SUPPLIER_REVIEW')
  })
})
