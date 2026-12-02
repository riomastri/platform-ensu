import {
  availabilitySchedules,
  experiences,
} from '@encounter/db'
import { PgDialect } from 'drizzle-orm/pg-core'
import { checkProductAvailabilityDef } from '@encounter/domain/ai-guardrails'
import { describe, expect, it, vi } from 'vitest'

import {
  type CheckProductAvailabilityInput,
  checkProductAvailability,
  getActiveHoldsByScheduleTx,
  hasExperienceInsurerConfirmationTx,
} from '#/server/availability.server'

const EXP_ID = '01950000-0000-7000-8000-000000000001'
const SUP_ID = '01950000-0000-7000-8000-000000000010'
const SCHED_1 = '01950000-0000-7000-8000-000000000101'
const SCHED_2 = '01950000-0000-7000-8000-000000000102'

const FIXED_NOW = new Date('2026-12-01T00:00:00Z')

type CatalogRecord = {
  experienceId: string
  slug: string
  titleEn: string
  status: 'pending_review' | 'active' | 'paused'
  isFrozenSafety: boolean
  isHighRisk: boolean
  inventoryMode: 'PER_PAX' | 'PER_UNIT' | 'PER_SLOT'
  capacityBasis: 'PAX' | 'UNIT' | 'SESSION'
  maxPaxPerUnit: number | null
  minimumAdvanceHours: number
  supportsUrgentSla: boolean
  urgentBookingWindowHours: number | null
  supplierId: string
  supplierKybStatus: 'PENDING' | 'APPROVED' | 'SUSPENDED'
  supplierIsActive: boolean
  supplierIsUrgentApproved: boolean
}

type ScheduleRecord = {
  id: string
  experienceId: string
  slotLabel: string
  serviceDate: string
  totalCapacity: number
  committedCapacity: number
  isBlackout: boolean
  scheduledStartAt: Date
}

type ActiveHoldRecord = {
  scheduleId: string
  activeQty: number
}

function makeCatalogRecord(
  overrides: Partial<CatalogRecord> = {},
): CatalogRecord {
  return {
    experienceId: EXP_ID,
    slug: 'bukittinggi-canyon-walk',
    titleEn: 'Bukittinggi Canyon Walk',
    status: 'active',
    isFrozenSafety: false,
    isHighRisk: false,
    inventoryMode: 'PER_PAX',
    capacityBasis: 'PAX',
    maxPaxPerUnit: null,
    minimumAdvanceHours: 24,
    supportsUrgentSla: false,
    urgentBookingWindowHours: null,
    supplierId: SUP_ID,
    supplierKybStatus: 'APPROVED',
    supplierIsActive: true,
    supplierIsUrgentApproved: false,
    ...overrides,
  }
}

function makeScheduleRecord(
  overrides: Partial<ScheduleRecord> = {},
): ScheduleRecord {
  return {
    id: SCHED_1,
    experienceId: EXP_ID,
    slotLabel: 'default',
    serviceDate: '2026-12-10',
    totalCapacity: 10,
    committedCapacity: 2,
    isBlackout: false,
    scheduledStartAt: new Date('2026-12-10T01:00:00Z'), // 08:00 WIB
    ...overrides,
  }
}

function createMockRunner(fixtures: {
  catalog?: CatalogRecord | null
  hasInsurerConfirmation?: boolean
  schedules?: ScheduleRecord[]
  activeHolds?: ActiveHoldRecord[]
}) {
  const insertSpy = vi.fn()
  const updateSpy = vi.fn()
  const deleteSpy = vi.fn()
  const actorRoles: string[] = []

  const pgDialect = new PgDialect()

  const runWithTenantContext = (async (
    _db: unknown,
    context: { actorRole: string },
    fn: (tx: unknown) => Promise<unknown>,
  ) => {
    actorRoles.push(context.actorRole)

    const tx = {
      insert: insertSpy,
      update: updateSpy,
      delete: deleteSpy,
      execute: async (query: Parameters<PgDialect['sqlToQuery']>[0]) => {
        const compiled = pgDialect.sqlToQuery(query)
        if (compiled.sql.includes('check_experience_insurer_confirmation')) {
          return {
            rows: [
              { has_confirmation: Boolean(fixtures.hasInsurerConfirmation) },
            ],
          }
        }
        if (
          compiled.sql.includes('get_active_inventory_holds_by_schedule')
        ) {
          return {
            rows: (fixtures.activeHolds ?? []).map((h) => ({
              schedule_id: h.scheduleId,
              active_qty: h.activeQty,
            })),
          }
        }
        throw new Error(`Unexpected execute SQL in availability check: ${compiled.sql}`)
      },
      select: () => ({
        from: (table: unknown) => {
          if (table === experiences) {
            return {
              innerJoin: () => ({
                where: () => ({
                  limit: async () => (fixtures.catalog ? [fixtures.catalog] : []),
                }),
              }),
            }
          }
          if (table === availabilitySchedules) {
            return {
              where: () => ({
                orderBy: async () => fixtures.schedules ?? [],
              }),
            }
          }
          throw new Error(`Unexpected table queried in availability check`)
        },
      }),
    }

    return fn(tx)
  }) as unknown as typeof import('@encounter/db').withTenantContext

  return { runWithTenantContext, insertSpy, updateSpy, deleteSpy, actorRoles }
}

async function runCheck(
  input: Partial<CheckProductAvailabilityInput>,
  fixtures: Parameters<typeof createMockRunner>[0] = {},
) {
  const runner = createMockRunner(fixtures)
  const result = await checkProductAvailability(
    {
      experienceId: EXP_ID,
      startDate: '2026-12-10',
      endDate: '2026-12-10',
      paxCount: 2,
      ...input,
    },
    {
      runWithTenantContext: runner.runWithTenantContext,
      now: () => FIXED_NOW,
    },
  )
  // Validate output matches toolDefinition Zod schema
  const parsed = checkProductAvailabilityDef.outputSchema.parse(result)
  return { result: parsed, runner }
}

describe('checkProductAvailability (authoritative catalog + supplier + inventory)', () => {
  it('1. returns UNAVAILABLE for unknown experience ID (non-UUID and missing UUID)', async () => {
    const nonUuid = await runCheck({ experienceId: 'not-a-uuid' })
    expect(nonUuid.result).toEqual({
      status: 'UNAVAILABLE',
      available: false,
      remainingCapacity: null,
      reason: 'EXPERIENCE_NOT_FOUND',
    })

    const missingUuid = await runCheck({}, { catalog: null })
    expect(missingUuid.result).toEqual({
      status: 'UNAVAILABLE',
      available: false,
      remainingCapacity: null,
      reason: 'EXPERIENCE_NOT_FOUND',
    })
  })

  it('2. returns INELIGIBLE when experience is not active', async () => {
    const { result } = await runCheck(
      {},
      { catalog: makeCatalogRecord({ status: 'paused' }) },
    )
    expect(result).toEqual({
      status: 'INELIGIBLE',
      available: false,
      remainingCapacity: null,
      reason: 'EXPERIENCE_NOT_ACTIVE',
    })
  })

  it('3. returns INELIGIBLE when experience is under emergency freeze', async () => {
    const { result } = await runCheck(
      {},
      { catalog: makeCatalogRecord({ isFrozenSafety: true }) },
    )
    expect(result).toEqual({
      status: 'INELIGIBLE',
      available: false,
      remainingCapacity: null,
      reason: 'EMERGENCY_FREEZE_ACTIVE',
    })
  })

  it('4. returns INELIGIBLE when supplier KYB is not APPROVED', async () => {
    const { result } = await runCheck(
      {},
      { catalog: makeCatalogRecord({ supplierKybStatus: 'PENDING' }) },
    )
    expect(result).toEqual({
      status: 'INELIGIBLE',
      available: false,
      remainingCapacity: null,
      reason: 'SUPPLIER_NOT_ELIGIBLE',
    })
  })

  it('5. returns INELIGIBLE when supplier is inactive', async () => {
    const { result } = await runCheck(
      {},
      { catalog: makeCatalogRecord({ supplierIsActive: false }) },
    )
    expect(result).toEqual({
      status: 'INELIGIBLE',
      available: false,
      remainingCapacity: null,
      reason: 'SUPPLIER_NOT_ELIGIBLE',
    })
  })

  it('6. enforces written insurer confirmation for high-risk experiences', async () => {
    const unconfirmed = await runCheck(
      {},
      {
        catalog: makeCatalogRecord({ isHighRisk: true }),
        hasInsurerConfirmation: false,
      },
    )
    expect(unconfirmed.result).toEqual({
      status: 'INELIGIBLE',
      available: false,
      remainingCapacity: null,
      reason: 'HIGH_RISK_INSURER_CONFIRMATION_REQUIRED',
    })

    const confirmed = await runCheck(
      {},
      {
        catalog: makeCatalogRecord({ isHighRisk: true }),
        hasInsurerConfirmation: true,
        schedules: [makeScheduleRecord()],
      },
    )
    expect(confirmed.result.available).toBe(true)
    expect(confirmed.result.remainingCapacity).toBe(8)
  })

  it('7. returns REQUIRES_INFO when requested service date or paxCount is missing', async () => {
    const missingDate = await runCheck({ startDate: undefined, endDate: undefined })
    expect(missingDate.result.status).toBe('REQUIRES_INFO')
    expect(missingDate.result.available).toBe(false)
    expect(missingDate.result.remainingCapacity).toBeNull()
    expect(missingDate.result.missingFields).toContain('startDate')

    const missingPax = await runCheck({ paxCount: undefined })
    expect(missingPax.result.status).toBe('REQUIRES_INFO')
    expect(missingPax.result.available).toBe(false)
    expect(missingPax.result.remainingCapacity).toBeNull()
    expect(missingPax.result.missingFields).toContain('paxCount')
  })

  it('8. returns UNAVAILABLE when schedule is missing for requested date', async () => {
    const { result } = await runCheck(
      {},
      {
        catalog: makeCatalogRecord(),
        schedules: [],
      },
    )
    expect(result).toEqual({
      status: 'UNAVAILABLE',
      available: false,
      remainingCapacity: null,
      capacityBasis: 'PAX',
      reason: 'SCHEDULE_NOT_AVAILABLE',
    })
  })

  it('9. rejects blackout dates', async () => {
    const { result } = await runCheck(
      {},
      {
        catalog: makeCatalogRecord(),
        schedules: [makeScheduleRecord({ isBlackout: true })],
      },
    )
    expect(result).toEqual({
      status: 'UNAVAILABLE',
      available: false,
      remainingCapacity: 0,
      capacityBasis: 'PAX',
      reason: 'BLACKOUT_DATE:2026-12-10',
    })
  })

  it('10. rejects insufficient remaining capacity', async () => {
    const { result } = await runCheck(
      { paxCount: 5 },
      {
        catalog: makeCatalogRecord(),
        schedules: [
          makeScheduleRecord({ totalCapacity: 6, committedCapacity: 3 }),
        ],
      },
    )
    expect(result).toEqual({
      status: 'UNAVAILABLE',
      available: false,
      remainingCapacity: 3,
      capacityBasis: 'PAX',
      reason: 'INSUFFICIENT_CAPACITY',
    })
  })

  it('11. subtracts active inventory holds from remaining capacity', async () => {
    const { result } = await runCheck(
      { paxCount: 4 },
      {
        catalog: makeCatalogRecord(),
        schedules: [
          makeScheduleRecord({ totalCapacity: 10, committedCapacity: 3 }),
        ],
        activeHolds: [{ scheduleId: SCHED_1, activeQty: 4 }],
      },
    )
    expect(result).toEqual({
      status: 'UNAVAILABLE',
      available: false,
      remainingCapacity: 3,
      capacityBasis: 'PAX',
      reason: 'INSUFFICIENT_CAPACITY',
    })
  })

  it('12. returns AVAILABLE with exact remaining capacity when eligible and sufficient', async () => {
    const { result, runner } = await runCheck(
      { paxCount: 3 },
      {
        catalog: makeCatalogRecord(),
        schedules: [
          makeScheduleRecord({ totalCapacity: 10, committedCapacity: 2 }),
        ],
        activeHolds: [{ scheduleId: SCHED_1, activeQty: 2 }],
      },
    )
    expect(result).toEqual({
      status: 'AVAILABLE',
      available: true,
      remainingCapacity: 6,
      capacityBasis: 'PAX',
    })
    expect(runner.actorRoles).toEqual(['worker'])
  })

  it('13. rejects multi-day experience when any required date is unavailable', async () => {
    const missingSecondDay = await runCheck(
      { startDate: '2026-12-10', endDate: '2026-12-11', paxCount: 2 },
      {
        catalog: makeCatalogRecord(),
        schedules: [makeScheduleRecord({ serviceDate: '2026-12-10' })],
      },
    )
    expect(missingSecondDay.result.available).toBe(false)
    expect(missingSecondDay.result.reason).toBe('SCHEDULE_NOT_AVAILABLE')

    const secondDayFull = await runCheck(
      { startDate: '2026-12-10', endDate: '2026-12-11', paxCount: 4 },
      {
        catalog: makeCatalogRecord(),
        schedules: [
          makeScheduleRecord({
            id: SCHED_1,
            serviceDate: '2026-12-10',
            totalCapacity: 10,
            committedCapacity: 0,
          }),
          makeScheduleRecord({
            id: SCHED_2,
            serviceDate: '2026-12-11',
            totalCapacity: 5,
            committedCapacity: 3,
          }),
        ],
      },
    )
    expect(secondDayFull.result).toEqual({
      status: 'UNAVAILABLE',
      available: false,
      remainingCapacity: 2,
      capacityBasis: 'PAX',
      reason: 'INSUFFICIENT_CAPACITY',
    })
  })

  it('14. rejects bookings violating minimumAdvanceHours', async () => {
    const { result } = await runCheck(
      { startDate: '2026-12-01', endDate: '2026-12-01', paxCount: 2 },
      {
        catalog: makeCatalogRecord({ minimumAdvanceHours: 24 }),
        schedules: [
          makeScheduleRecord({
            serviceDate: '2026-12-01',
            scheduledStartAt: new Date('2026-12-01T12:00:00Z'), // 12h < 24h
          }),
        ],
      },
    )
    expect(result).toEqual({
      status: 'UNAVAILABLE',
      available: false,
      remainingCapacity: null,
      capacityBasis: 'PAX',
      reason: 'BELOW_MINIMUM_ADVANCE_NOTICE',
    })
  })

  it('15. resolves requested quantity for PER_PAX, PER_UNIT, and PER_SLOT modes', async () => {
    // PER_UNIT with maxPaxPerUnit
    const perUnitOk = await runCheck(
      { paxCount: 4, unitCount: 1 },
      {
        catalog: makeCatalogRecord({
          inventoryMode: 'PER_UNIT',
          capacityBasis: 'UNIT',
          maxPaxPerUnit: 4,
        }),
        schedules: [
          makeScheduleRecord({ totalCapacity: 3, committedCapacity: 1 }),
        ],
      },
    )
    expect(perUnitOk.result).toEqual({
      status: 'AVAILABLE',
      available: true,
      remainingCapacity: 2,
      capacityBasis: 'UNIT',
    })

    const perUnitOverMaxPax = await runCheck(
      { paxCount: 5, unitCount: 1 },
      {
        catalog: makeCatalogRecord({
          inventoryMode: 'PER_UNIT',
          capacityBasis: 'UNIT',
          maxPaxPerUnit: 4,
        }),
      },
    )
    expect(perUnitOverMaxPax.result.available).toBe(false)
    expect(perUnitOverMaxPax.result.reason).toContain('exceeds unit capacity')

    // PER_SLOT with SESSION basis (requests 1 session regardless of paxCount)
    const perSlotSession = await runCheck(
      { paxCount: 6, slotLabel: 'morning' },
      {
        catalog: makeCatalogRecord({
          inventoryMode: 'PER_SLOT',
          capacityBasis: 'SESSION',
        }),
        schedules: [
          makeScheduleRecord({
            slotLabel: 'morning',
            totalCapacity: 1,
            committedCapacity: 0,
          }),
        ],
      },
    )
    expect(perSlotSession.result).toEqual({
      status: 'AVAILABLE',
      available: true,
      remainingCapacity: 1,
      capacityBasis: 'SESSION',
    })

    // PER_SLOT with PAX basis
    const perSlotPax = await runCheck(
      { paxCount: 3, slotLabel: 'afternoon' },
      {
        catalog: makeCatalogRecord({
          inventoryMode: 'PER_SLOT',
          capacityBasis: 'PAX',
        }),
        schedules: [
          makeScheduleRecord({
            slotLabel: 'afternoon',
            totalCapacity: 4,
            committedCapacity: 0,
          }),
        ],
      },
    )
    expect(perSlotPax.result).toEqual({
      status: 'AVAILABLE',
      available: true,
      remainingCapacity: 4,
      capacityBasis: 'PAX',
    })
  })

  it('16. performs no database writes (insert/update/delete never called)', async () => {
    const { runner } = await runCheck(
      { paxCount: 2 },
      {
        catalog: makeCatalogRecord(),
        schedules: [makeScheduleRecord()],
        activeHolds: [{ scheduleId: SCHED_1, activeQty: 1 }],
      },
    )
    expect(runner.insertSpy).not.toHaveBeenCalled()
    expect(runner.updateSpy).not.toHaveBeenCalled()
    expect(runner.deleteSpy).not.toHaveBeenCalled()
  })
})

describe('preflight restricted DB function wrappers', () => {
  it('short-circuits getActiveHoldsByScheduleTx on empty scheduleIds without executing SQL', async () => {
    const executeSpy = vi.fn()
    const fakeTx = { execute: executeSpy } as unknown as Parameters<
      typeof getActiveHoldsByScheduleTx
    >[0]

    const result = await getActiveHoldsByScheduleTx(
      fakeTx,
      EXP_ID,
      [],
      FIXED_NOW,
    )
    expect(result.size).toBe(0)
    expect(executeSpy).not.toHaveBeenCalled()
  })

  it('passes experienceId, scheduleIds, and timestamp to get_active_inventory_holds_by_schedule and aggregates per schedule', async () => {
    const dialect = new PgDialect()
    const captured: Array<{ sql: string; params: unknown[] }> = []
    const fakeTx = {
      execute: vi.fn(async (query: Parameters<PgDialect['sqlToQuery']>[0]) => {
        captured.push(dialect.sqlToQuery(query))
        return {
          rows: [
            { schedule_id: SCHED_1, active_qty: 3 },
            { schedule_id: SCHED_2, active_qty: 1 },
          ],
        }
      }),
    } as unknown as Parameters<typeof getActiveHoldsByScheduleTx>[0]

    const map = await getActiveHoldsByScheduleTx(
      fakeTx,
      EXP_ID,
      [SCHED_1, SCHED_2],
      FIXED_NOW,
    )

    expect(map.get(SCHED_1)).toBe(3)
    expect(map.get(SCHED_2)).toBe(1)
    expect(captured).toHaveLength(1)
    expect(captured[0]!.sql).toContain(
      'public.get_active_inventory_holds_by_schedule',
    )
    expect(captured[0]!.params).toEqual([
      EXP_ID,
      SCHED_1,
      SCHED_2,
      FIXED_NOW.toISOString(),
    ])
  })

  it('returns boolean from hasExperienceInsurerConfirmationTx for present/missing/nonexistent', async () => {
    const dialect = new PgDialect()
    const executeSpy = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ has_confirmation: true }] })
      .mockResolvedValueOnce({ rows: [{ has_confirmation: false }] })
      .mockResolvedValueOnce({ rows: [] })

    const fakeTx = {
      execute: (query: Parameters<PgDialect['sqlToQuery']>[0]) => {
        const compiled = dialect.sqlToQuery(query)
        expect(compiled.sql).toContain(
          'public.check_experience_insurer_confirmation',
        )
        return executeSpy(compiled.params)
      },
    } as unknown as Parameters<typeof hasExperienceInsurerConfirmationTx>[0]

    expect(await hasExperienceInsurerConfirmationTx(fakeTx, EXP_ID)).toBe(true)
    expect(await hasExperienceInsurerConfirmationTx(fakeTx, EXP_ID)).toBe(false)
    expect(
      await hasExperienceInsurerConfirmationTx(
        fakeTx,
        '01950000-0000-7000-8000-000000009999',
      ),
    ).toBe(false)
  })
})
