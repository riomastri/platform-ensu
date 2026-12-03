import { describe, expect, it, vi } from 'vitest'
import {
  availabilitySchedules,
  inventoryHolds,
  inventoryHoldSchedules,
} from '@encounter/db'
import {
  InventoryConflictError,
  commitHoldTx,
  resolveRequestedQuantity,
  type DrizzleTx,
} from './index'

describe('inventory domain (T2 + OP-01)', () => {
  it('resolves PER_PAX with capacityBasis PAX', () => {
    expect(
      resolveRequestedQuantity({
        inventoryMode: 'PER_PAX',
        capacityBasis: 'PAX',
        paxCount: 4,
      }),
    ).toBe(4)
  })

  it('resolves PER_UNIT and enforces paxCount <= unitCount * maxPaxPerUnit', () => {
    expect(
      resolveRequestedQuantity({
        inventoryMode: 'PER_UNIT',
        capacityBasis: 'UNIT',
        paxCount: 6,
        unitCount: 2,
        maxPaxPerUnit: 4,
      }),
    ).toBe(2)

    expect(() =>
      resolveRequestedQuantity({
        inventoryMode: 'PER_UNIT',
        capacityBasis: 'UNIT',
        paxCount: 9,
        unitCount: 2,
        maxPaxPerUnit: 4,
      }),
    ).toThrow(InventoryConflictError)
  })

  it('resolves PER_SLOT for both PAX and SESSION capacityBasis', () => {
    expect(
      resolveRequestedQuantity({
        inventoryMode: 'PER_SLOT',
        capacityBasis: 'PAX',
        paxCount: 3,
      }),
    ).toBe(3)

    expect(
      resolveRequestedQuantity({
        inventoryMode: 'PER_SLOT',
        capacityBasis: 'SESSION',
        paxCount: 5,
      }),
    ).toBe(1)
  })

  it('rejects mismatched inventoryMode and capacityBasis', () => {
    expect(() =>
      resolveRequestedQuantity({
        inventoryMode: 'PER_PAX',
        capacityBasis: 'UNIT',
        paxCount: 2,
      }),
    ).toThrow(InventoryConflictError)
  })
})

describe('commitHoldTx unit behavior (TASK 25.1)', () => {
  type HoldRow = {
    id: string
    bookingId: string
    holdStatus: 'ACTIVE' | 'COMMITTED' | 'RELEASED'
    expiresAt: Date
    releasedAt: Date | null
  }
  type HoldScheduleRow = {
    id: string
    holdId: string
    scheduleId: string
    quantity: number
  }
  type ScheduleRow = {
    id: string
    committedCapacity: number
    totalCapacity: number
  }

  function makeMockTx(state: {
    hold: HoldRow | null
    holdSchedules: HoldScheduleRow[]
    schedules: ScheduleRow[]
    clockTimestamps?: Date[]
    failUpdateOnScheduleId?: string
    onBeforeLockSchedules?: () => void
  }) {
    let clockCalls = 0
    const clockList = state.clockTimestamps ?? [new Date('2026-12-02T10:00:00.000Z')]

    const tx = {
      select: () => ({
        from: (table: unknown) => {
          if (table === inventoryHolds) {
            return {
              where: () => ({
                for: async () => (state.hold ? [state.hold] : []),
              }),
            }
          }
          if (table === inventoryHoldSchedules) {
            return {
              where: () => ({
                orderBy: async () => state.holdSchedules,
              }),
            }
          }
          if (table === availabilitySchedules) {
            return {
              where: () => ({
                orderBy: () => ({
                  for: async () => {
                    state.onBeforeLockSchedules?.()
                    return state.schedules
                  },
                }),
              }),
            }
          }
          throw new Error('Unexpected table in select')
        },
      }),
      execute: async () => {
        const ts =
          clockList[Math.min(clockCalls, clockList.length - 1)] ??
          new Date('2026-12-02T10:00:00.000Z')
        clockCalls += 1
        return { rows: [{ current_time: ts }] }
      },
      update: (table: unknown) => ({
        set: (values: Record<string, unknown>) => ({
          where: async (cond: unknown) => {
            if (table === availabilitySchedules) {
              const chunks = (cond as { queryChunks?: unknown[] })?.queryChunks ?? []
              let targetId: string | null = null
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
              if (
                state.failUpdateOnScheduleId &&
                targetId === state.failUpdateOnScheduleId
              ) {
                throw new Error('Simulated schedule update failure')
              }
              const hs = state.holdSchedules.find(
                (item) => item.scheduleId === targetId,
              )
              const sched = state.schedules.find((item) => item.id === targetId)
              if (sched && hs) {
                sched.committedCapacity += hs.quantity
              }
            } else if (table === inventoryHolds && state.hold) {
              state.hold.holdStatus =
                (values.holdStatus as HoldRow['holdStatus']) ??
                state.hold.holdStatus
            }
          },
        }),
      }),
    }

    return tx as unknown as DrizzleTx
  }

  it('commits ACTIVE hold with future expiry and increments capacity', async () => {
    const state = {
      hold: {
        id: 'hold-1',
        bookingId: 'booking-1',
        holdStatus: 'ACTIVE' as const,
        expiresAt: new Date('2026-12-02T10:05:00.000Z'),
        releasedAt: null,
      },
      holdSchedules: [
        { id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 3 },
      ],
      schedules: [{ id: 'sched-1', committedCapacity: 2, totalCapacity: 10 }],
      clockTimestamps: [new Date('2026-12-02T10:00:00.000Z')],
    }

    const res = await commitHoldTx(makeMockTx(state), 'booking-1')
    expect(res).toEqual({
      committed: true,
      alreadyCommitted: false,
      holdId: 'hold-1',
      scheduleIds: ['sched-1'],
    })
    expect(state.hold.holdStatus).toBe('COMMITTED')
    expect(state.schedules[0]?.committedCapacity).toBe(5)
  })

  it('allows ACTIVE hold whose expiresAt equals authoritative clock_timestamp (inclusive boundary)', async () => {
    const boundary = new Date('2026-12-02T10:00:00.000Z')
    const state = {
      hold: {
        id: 'hold-1',
        bookingId: 'booking-1',
        holdStatus: 'ACTIVE' as const,
        expiresAt: boundary,
        releasedAt: null,
      },
      holdSchedules: [
        { id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 2 },
      ],
      schedules: [{ id: 'sched-1', committedCapacity: 0, totalCapacity: 10 }],
      clockTimestamps: [boundary],
    }

    const res = await commitHoldTx(makeMockTx(state), 'booking-1')
    expect(res.committed).toBe(true)
    expect(state.schedules[0]?.committedCapacity).toBe(2)
  })

  it('rejects ACTIVE hold with past expiry without incrementing capacity', async () => {
    const state = {
      hold: {
        id: 'hold-1',
        bookingId: 'booking-1',
        holdStatus: 'ACTIVE' as const,
        expiresAt: new Date('2026-12-02T09:59:59.999Z'),
        releasedAt: null,
      },
      holdSchedules: [
        { id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 2 },
      ],
      schedules: [{ id: 'sched-1', committedCapacity: 1, totalCapacity: 10 }],
      clockTimestamps: [new Date('2026-12-02T10:00:00.000Z')],
    }

    const res = await commitHoldTx(makeMockTx(state), 'booking-1')
    expect(res).toEqual({
      committed: false,
      alreadyCommitted: false,
      reason: 'HOLD_EXPIRED',
    })
    expect(state.hold.holdStatus).toBe('ACTIVE')
    expect(state.schedules[0]?.committedCapacity).toBe(1)
  })

  it('rejects missing hold', async () => {
    const res = await commitHoldTx(
      makeMockTx({ hold: null, holdSchedules: [], schedules: [] }),
      'missing-booking',
    )
    expect(res).toEqual({
      committed: false,
      alreadyCommitted: false,
      reason: 'HOLD_NOT_FOUND',
    })
  })

  it('rejects RELEASED hold without incrementing capacity', async () => {
    const state = {
      hold: {
        id: 'hold-1',
        bookingId: 'booking-1',
        holdStatus: 'RELEASED' as const,
        expiresAt: new Date('2026-12-02T11:00:00.000Z'),
        releasedAt: new Date('2026-12-02T09:30:00.000Z'),
      },
      holdSchedules: [
        { id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 2 },
      ],
      schedules: [{ id: 'sched-1', committedCapacity: 1, totalCapacity: 10 }],
    }

    const res = await commitHoldTx(makeMockTx(state), 'booking-1')
    expect(res).toEqual({
      committed: false,
      alreadyCommitted: false,
      reason: 'HOLD_NOT_ACTIVE',
      holdStatus: 'RELEASED',
    })
    expect(state.schedules[0]?.committedCapacity).toBe(1)
  })

  it('returns alreadyCommitted=true for COMMITTED hold without incrementing capacity again', async () => {
    const state = {
      hold: {
        id: 'hold-1',
        bookingId: 'booking-1',
        holdStatus: 'COMMITTED' as const,
        expiresAt: new Date('2026-12-02T11:00:00.000Z'),
        releasedAt: null,
      },
      holdSchedules: [
        { id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 2 },
      ],
      schedules: [{ id: 'sched-1', committedCapacity: 2, totalCapacity: 10 }],
    }

    const res = await commitHoldTx(makeMockTx(state), 'booking-1')
    expect(res).toEqual({
      committed: true,
      alreadyCommitted: true,
      holdId: 'hold-1',
    })
    expect(state.schedules[0]?.committedCapacity).toBe(2)
  })

  it('evaluates clock_timestamp AFTER locking schedules so a hold expiring while waiting for locks is rejected', async () => {
    let lockedSchedules = false
    const tx = makeMockTx({
      hold: {
        id: 'hold-1',
        bookingId: 'booking-1',
        holdStatus: 'ACTIVE' as const,
        expiresAt: new Date('2026-12-02T10:00:01.000Z'),
        releasedAt: null,
      },
      holdSchedules: [
        { id: 'hs-1', holdId: 'hold-1', scheduleId: 'sched-1', quantity: 2 },
      ],
      schedules: [{ id: 'sched-1', committedCapacity: 0, totalCapacity: 10 }],
      clockTimestamps: [new Date('2026-12-02T10:00:02.000Z')],
      onBeforeLockSchedules: () => {
        lockedSchedules = true
      },
    })
    const executeSpy = vi.spyOn(tx, 'execute')

    const res = await commitHoldTx(tx, 'booking-1')
    expect(lockedSchedules).toBe(true)
    expect(executeSpy).toHaveBeenCalledTimes(1)
    expect(res).toEqual({
      committed: false,
      alreadyCommitted: false,
      reason: 'HOLD_EXPIRED',
    })
  })
})
