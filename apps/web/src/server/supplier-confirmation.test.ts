import {
  bookingStatusAuditLogs,
  bookings,
  experiences,
  notificationsOutbox,
  suppliers,
} from '@encounter/db'
import { InventoryConflictError } from '@encounter/domain/inventory'
import { PgDialect } from 'drizzle-orm/pg-core'
import { beforeEach, describe, expect, it } from 'vitest'

import {
  SupplierConfirmationError,
  confirmSupplierBookingCore,
} from './supplier-confirmation.server'

const pgDialect = new PgDialect()

const IDS = {
  userId: 'user-supplier-1',
  travelerId: 'user-traveler-1',
  supplierId: '11111111-1111-4111-8111-111111111111',
  otherSupplierId: '22222222-2222-4222-8222-222222222222',
  bookingId: '33333333-3333-4333-8333-333333333333',
  experienceId: '44444444-4444-4444-8444-444444444444',
}

interface MockDbState {
  booking: {
    id: string
    bookingCode: string
    userId: string
    experienceId: string
    supplierId: string
    serviceStartDate: string
    serviceEndDate: string
    bookingStatus: string
    bookedPaxCount: number
    bookedUnitCount: number
  } | null
  experience: {
    id: string
    supplierId: string
    slug: string
    status: 'pending_review' | 'active' | 'paused'
    isFrozenSafety: boolean
    isHighRisk: boolean
    inventoryMode: 'PER_PAX' | 'PER_UNIT' | 'PER_SLOT'
    capacityBasis: 'PAX' | 'UNIT' | 'SESSION'
    maxPaxPerUnit: number | null
  } | null
  supplier: {
    id: string
    kybStatus: 'PENDING' | 'APPROVED' | 'SUSPENDED'
    isActive: boolean
  } | null
  hasInsurerConfirmation: boolean
  holdError: Error | null
  acquiredHolds: Array<Record<string, unknown>>
  updatedBookings: Array<Record<string, unknown>>
  insertedAuditLogs: Array<Record<string, unknown>>
  insertedOutbox: Array<Record<string, unknown>>
  enqueuedJobs: Array<{
    queueName: string
    data: object
    options?: Record<string, unknown>
  }>
  tenantContexts: Array<object>
}

function createInitialState(): MockDbState {
  return {
    booking: {
      id: IDS.bookingId,
      bookingCode: 'ES-2026-1001',
      userId: IDS.travelerId,
      experienceId: IDS.experienceId,
      supplierId: IDS.supplierId,
      serviceStartDate: '2026-12-20',
      serviceEndDate: '2026-12-21',
      bookingStatus: 'SUPPLIER_REVIEW',
      bookedPaxCount: 2,
      bookedUnitCount: 1,
    },
    experience: {
      id: IDS.experienceId,
      supplierId: IDS.supplierId,
      slug: 'bukittinggi-canyon-trek',
      status: 'active',
      isFrozenSafety: false,
      isHighRisk: false,
      inventoryMode: 'PER_PAX',
      capacityBasis: 'PAX',
      maxPaxPerUnit: null,
    },
    supplier: {
      id: IDS.supplierId,
      kybStatus: 'APPROVED',
      isActive: true,
    },
    hasInsurerConfirmation: true,
    holdError: null,
    acquiredHolds: [],
    updatedBookings: [],
    insertedAuditLogs: [],
    insertedOutbox: [],
    enqueuedJobs: [],
    tenantContexts: [],
  }
}

function buildMockTx(state: MockDbState, supplierIdCtx: string) {
  return {
    execute: async (query: Parameters<PgDialect['sqlToQuery']>[0]) => {
      const compiled = pgDialect.sqlToQuery(query)
      if (compiled.sql.includes('check_experience_insurer_confirmation')) {
        return {
          rows: [{ has_confirmation: state.hasInsurerConfirmation }],
        }
      }
      throw new Error(`Unexpected execute SQL: ${compiled.sql}`)
    },
    select: () => ({
      from: (table: unknown) => ({
        where: () => {
          const makeChain = () => ({
            for: () => makeChain(),
            limit: async () => {
              if (table === bookings) {
                if (
                  state.booking &&
                  state.booking.supplierId === supplierIdCtx
                ) {
                  return [state.booking]
                }
                return []
              }
              if (table === experiences) {
                return state.experience ? [state.experience] : []
              }
              if (table === suppliers) {
                return state.supplier ? [state.supplier] : []
              }
              return []
            },
          })
          return makeChain()
        },
      }),
    }),
    update: (table: unknown) => ({
      set: (values: Record<string, unknown>) => ({
        where: async () => {
          if (table === bookings) {
            state.updatedBookings.push(values)
            if (state.booking && typeof values.bookingStatus === 'string') {
              state.booking.bookingStatus = values.bookingStatus
            }
          }
          return []
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: (values: Record<string, unknown>) => {
        if (table === bookingStatusAuditLogs) {
          state.insertedAuditLogs.push(values)
          return Promise.resolve([])
        }
        if (table === notificationsOutbox) {
          state.insertedOutbox.push(values)
          return {
            returning: async () => [{ id: 'outbox-1' }],
          }
        }
        return Promise.resolve([])
      },
    }),
  }
}

describe('confirmSupplierBookingCore', () => {
  let state: MockDbState
  const fixedNow = new Date('2026-12-02T10:00:00.000Z')

  beforeEach(() => {
    state = createInitialState()
  })

  function runConfirm(
    overrides?: Partial<{
      bookingId: string
      userId: string | null
      supplierId: string | null
    }>,
  ) {
    const bookingId = overrides?.bookingId ?? IDS.bookingId
    const userId =
      overrides && 'userId' in overrides ? overrides.userId! : IDS.userId
    const supplierId =
      overrides && 'supplierId' in overrides
        ? overrides.supplierId!
        : IDS.supplierId

    return confirmSupplierBookingCore(
      { bookingId },
      { userId, supplierId },
      {
        dbClient: {} as never,
        runWithTenantContext: (async (_db, ctx, fn) => {
          state.tenantContexts.push(ctx)
          const tx = buildMockTx(state, ctx.supplierId ?? '')
          return fn(tx as never)
        }) as typeof import('@encounter/db').withTenantContext,
        acquireHold: async (_tx, input) => {
          if (state.holdError) {
            throw state.holdError
          }
          state.acquiredHolds.push(input)
          return {
            holdId: 'hold-1',
            scheduleIds: ['sched-1', 'sched-2'],
          }
        },
        enqueueJob: async (_tx, queueName, data, options) => {
          state.enqueuedJobs.push({ queueName, data, options })
          return 'job-1'
        },
        now: () => fixedNow,
      },
    )
  }

  it('1, 16, 17: eligible booking and authorized supplier confirm successfully with single hold and all side effects', async () => {
    const res = await runConfirm()

    expect(res.ok).toBe(true)
    if (!res.ok) return

    expect(res.bookingStatus).toBe('AWAITING_PAYMENT')
    expect(res.paymentExpiresAt.toISOString()).toBe('2026-12-02T16:00:00.000Z')

    expect(state.tenantContexts).toEqual([
      {
        actorRole: 'supplier',
        userId: IDS.userId,
        supplierId: IDS.supplierId,
      },
    ])
    expect(state.acquiredHolds).toHaveLength(1)
    expect(state.acquiredHolds[0]).toMatchObject({
      bookingId: IDS.bookingId,
      experienceId: IDS.experienceId,
      serviceStartDate: '2026-12-20',
      serviceEndDate: '2026-12-21',
      requestedQty: 2,
    })
    expect(state.updatedBookings).toEqual([{ bookingStatus: 'AWAITING_PAYMENT' }])
    expect(state.insertedAuditLogs).toHaveLength(1)
    expect(state.insertedAuditLogs[0]).toMatchObject({
      bookingId: IDS.bookingId,
      actorUserId: IDS.userId,
      actorRole: 'supplier',
      fromState: 'SUPPLIER_REVIEW',
      toState: 'AWAITING_PAYMENT',
    })
    expect(state.insertedOutbox).toHaveLength(1)
    expect(state.insertedOutbox[0]).toMatchObject({
      bookingId: IDS.bookingId,
      recipientUserId: IDS.travelerId,
      templateCode: 'BOOKING_SUPPLIER_CONFIRMED',
    })
    expect(state.enqueuedJobs).toHaveLength(2)
    expect(state.enqueuedJobs[0]).toMatchObject({
      queueName: 'booking.payment-timeout',
      data: { bookingId: IDS.bookingId },
      options: {
        singletonKey: `payment-timeout:${IDS.bookingId}`,
        startAfter: res.paymentExpiresAt,
      },
    })
    expect(state.enqueuedJobs[1]).toMatchObject({
      queueName: 'notify.dispatch',
      data: { outboxId: expect.any(String) },
      options: {
        singletonKey: expect.stringMatching(/^notify:/),
      },
    })
  })

  it('2, 13, 14, 15: unrelated supplier is denied with no hold, no transition, and no jobs', async () => {
    const res = await runConfirm({ supplierId: IDS.otherSupplierId })

    expect(res).toEqual({
      ok: false,
      status: 'NOT_FOUND',
      code: 'BOOKING_NOT_FOUND_OR_UNAUTHORIZED',
      message: 'Booking not found or not authorized for this supplier.',
    })
    expect(state.acquiredHolds).toHaveLength(0)
    expect(state.updatedBookings).toHaveLength(0)
    expect(state.insertedAuditLogs).toHaveLength(0)
    expect(state.enqueuedJobs).toHaveLength(0)
  })

  it('3, 13, 14, 15: inactive supplier cannot confirm', async () => {
    state.supplier!.isActive = false
    const res = await runConfirm()

    expect(res).toEqual({
      ok: false,
      status: 'INELIGIBLE',
      code: 'SUPPLIER_NOT_ELIGIBLE',
      message: 'Supplier KYB must be APPROVED and active.',
    })
    expect(state.acquiredHolds).toHaveLength(0)
    expect(state.updatedBookings).toHaveLength(0)
    expect(state.insertedAuditLogs).toHaveLength(0)
    expect(state.enqueuedJobs).toHaveLength(0)
  })

  it('4: supplier whose KYB status is no longer APPROVED cannot confirm', async () => {
    state.supplier!.kybStatus = 'SUSPENDED'
    const res = await runConfirm()

    expect(res).toEqual({
      ok: false,
      status: 'INELIGIBLE',
      code: 'SUPPLIER_NOT_ELIGIBLE',
      message: 'Supplier KYB must be APPROVED and active.',
    })
    expect(state.acquiredHolds).toHaveLength(0)
    expect(state.updatedBookings).toHaveLength(0)
    expect(state.enqueuedJobs).toHaveLength(0)
  })

  it('5: inactive experience (paused or pending_review) cannot be confirmed', async () => {
    state.experience!.status = 'paused'
    const res = await runConfirm()

    expect(res).toEqual({
      ok: false,
      status: 'INELIGIBLE',
      code: 'EXPERIENCE_NOT_ACTIVE',
      message: 'Experience is not currently active for confirmation.',
    })
    expect(state.acquiredHolds).toHaveLength(0)
    expect(state.updatedBookings).toHaveLength(0)
    expect(state.enqueuedJobs).toHaveLength(0)
  })

  it('6: frozen-safety experience cannot be confirmed', async () => {
    state.experience!.isFrozenSafety = true
    const res = await runConfirm()

    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.status).toBe('INELIGIBLE')
      expect(res.code).toBe('EMERGENCY_FREEZE_ACTIVE')
    }
    expect(state.acquiredHolds).toHaveLength(0)
    expect(state.updatedBookings).toHaveLength(0)
    expect(state.enqueuedJobs).toHaveLength(0)
  })

  it('7: newly blocked destination cannot be confirmed', async () => {
    state.experience!.slug = 'gunung-marapi-summit-hike'
    const res = await runConfirm()

    expect(res).toEqual({
      ok: false,
      status: 'INELIGIBLE',
      code: 'DESTINATION_BLOCKED_SAFETY',
      message: 'Destination is currently blocked by safety policy.',
    })
    expect(state.acquiredHolds).toHaveLength(0)
    expect(state.updatedBookings).toHaveLength(0)
    expect(state.enqueuedJobs).toHaveLength(0)
  })

  it('8: high-risk experience without insurer confirmation cannot be confirmed', async () => {
    state.experience!.isHighRisk = true
    state.hasInsurerConfirmation = false
    const res = await runConfirm()

    expect(res).toEqual({
      ok: false,
      status: 'INELIGIBLE',
      code: 'HIGH_RISK_INSURER_CONFIRMATION_REQUIRED',
      message: 'High-risk experience requires written insurer confirmation.',
    })
    expect(state.acquiredHolds).toHaveLength(0)
    expect(state.updatedBookings).toHaveLength(0)
    expect(state.enqueuedJobs).toHaveLength(0)
  })

  it('9: high-risk experience with valid insurer confirmation can be confirmed', async () => {
    state.experience!.isHighRisk = true
    state.hasInsurerConfirmation = true
    const res = await runConfirm()

    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.bookingStatus).toBe('AWAITING_PAYMENT')
    }
    expect(state.acquiredHolds).toHaveLength(1)
  })

  it('10: booking outside SUPPLIER_REVIEW state cannot be confirmed', async () => {
    state.booking!.bookingStatus = 'EXPIRED'
    const res = await runConfirm()

    expect(res).toEqual({
      ok: false,
      status: 'INVALID_STATE',
      code: 'BOOKING_NOT_IN_SUPPLIER_REVIEW',
      message: 'Booking is not in SUPPLIER_REVIEW state.',
    })
    expect(state.acquiredHolds).toHaveLength(0)
    expect(state.updatedBookings).toHaveLength(0)
    expect(state.enqueuedJobs).toHaveLength(0)
  })

  it('11: insufficient inventory prevents confirmation with no transition or jobs', async () => {
    state.holdError = new InventoryConflictError(
      'Insufficient capacity on 2026-12-20: remaining=1, requested=2.',
    )
    const res = await runConfirm()

    expect(res).toEqual({
      ok: false,
      status: 'UNAVAILABLE',
      code: 'INVENTORY_CONFLICT',
      message:
        'Insufficient capacity on 2026-12-20: remaining=1, requested=2.',
    })
    expect(state.acquiredHolds).toHaveLength(0)
    expect(state.updatedBookings).toHaveLength(0)
    expect(state.insertedAuditLogs).toHaveLength(0)
    expect(state.enqueuedJobs).toHaveLength(0)
  })

  it('12: missing schedule coverage or blackout prevents confirmation', async () => {
    state.holdError = new InventoryConflictError(
      'Date 2026-12-21 is blacked out.',
    )
    const res = await runConfirm()

    expect(res).toEqual({
      ok: false,
      status: 'UNAVAILABLE',
      code: 'INVENTORY_CONFLICT',
      message: 'Date 2026-12-21 is blacked out.',
    })
    expect(state.acquiredHolds).toHaveLength(0)
    expect(state.updatedBookings).toHaveLength(0)
    expect(state.enqueuedJobs).toHaveLength(0)
  })

  it('18: repeated confirmation attempt fails cleanly without duplicate hold or jobs', async () => {
    const first = await runConfirm()
    expect(first.ok).toBe(true)

    const second = await runConfirm()
    expect(second).toEqual({
      ok: false,
      status: 'INVALID_STATE',
      code: 'BOOKING_NOT_IN_SUPPLIER_REVIEW',
      message: 'Booking is not in SUPPLIER_REVIEW state.',
    })
    expect(state.acquiredHolds).toHaveLength(1)
    expect(state.enqueuedJobs).toHaveLength(2)
  })

  it('rejects experience-supplier mismatch and exposes structured SupplierConfirmationError', async () => {
    state.experience!.supplierId = IDS.otherSupplierId
    const res = await runConfirm()

    expect(res).toEqual({
      ok: false,
      status: 'INELIGIBLE',
      code: 'EXPERIENCE_SUPPLIER_MISMATCH',
      message: 'Experience is no longer assigned to this supplier.',
    })
    expect(state.acquiredHolds).toHaveLength(0)

    const err = new SupplierConfirmationError(
      'INELIGIBLE',
      'EXPERIENCE_SUPPLIER_MISMATCH',
      'Experience is no longer assigned to this supplier.',
    )
    expect(err).toBeInstanceOf(Error)
    expect(err.code).toBe('EXPERIENCE_SUPPLIER_MISMATCH')
  })
})
