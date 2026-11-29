import { and, asc, eq, gte, inArray, lte, sql } from 'drizzle-orm'
import {
  availabilitySchedules,
  inventoryHolds,
  inventoryHoldSchedules
  
} from '@encounter/db'
import type {DbClient} from '@encounter/db';
import type { CapacityBasis, InventoryMode } from '@encounter/shared'

export class InventoryConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InventoryConflictError'
  }
}

export type DrizzleTx = Parameters<Parameters<DbClient['transaction']>[0]>[0]

export function resolveRequestedQuantity(input: {
  inventoryMode: InventoryMode
  capacityBasis: CapacityBasis
  paxCount: number
  unitCount?: number
  maxPaxPerUnit?: number | null
}): number {
  const { inventoryMode, capacityBasis, paxCount, maxPaxPerUnit } = input
  const unitCount = input.unitCount ?? 1

  if (paxCount < 1 || !Number.isInteger(paxCount)) {
    throw new InventoryConflictError('paxCount must be a positive integer.')
  }
  if (unitCount < 1 || !Number.isInteger(unitCount)) {
    throw new InventoryConflictError('unitCount must be a positive integer.')
  }

  if (inventoryMode === 'PER_PAX') {
    if (capacityBasis !== 'PAX') {
      throw new InventoryConflictError('PER_PAX requires capacityBasis PAX.')
    }
    return paxCount
  }

  if (inventoryMode === 'PER_UNIT') {
    if (capacityBasis !== 'UNIT') {
      throw new InventoryConflictError('PER_UNIT requires capacityBasis UNIT.')
    }
    if (maxPaxPerUnit !== null && maxPaxPerUnit !== undefined) {
      if (paxCount > unitCount * maxPaxPerUnit) {
        throw new InventoryConflictError(
          `paxCount (${paxCount}) exceeds unit capacity (${unitCount} * ${maxPaxPerUnit}).`,
        )
      }
    }
    return unitCount
  }

  // PER_SLOT
  if (capacityBasis === 'SESSION') {
    return 1
  }
  if (capacityBasis === 'PAX') {
    return paxCount
  }
  throw new InventoryConflictError(
    `Invalid capacityBasis ${capacityBasis} for PER_SLOT.`,
  )
}

function enumerateIsoDates(startDate: string, endDate: string): string[] {
  const dates: string[] = []
  const start = new Date(`${startDate}T00:00:00Z`)
  const end = new Date(`${endDate}T00:00:00Z`)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new InventoryConflictError('Invalid service date format.')
  }
  if (end < start) {
    throw new InventoryConflictError(
      'serviceEndDate cannot be earlier than serviceStartDate.',
    )
  }
  const cursor = new Date(start)
  while (cursor <= end) {
    dates.push(cursor.toISOString().slice(0, 10))
    cursor.setUTCDate(cursor.getUTCDate() + 1)
    if (dates.length > 90) {
      throw new InventoryConflictError('Date range exceeds 90 days.')
    }
  }
  return dates
}

/**
 * Mengunci seluruh jadwal rentang tanggal secara deterministik (`ORDER BY id ASC FOR UPDATE`)
 * dan menahan kuota secara atomik. Kegagalan satu tanggal membatalkan seluruh transaksi.
 */
export async function acquireMultiDayHoldTx(
  tx: DrizzleTx,
  input: {
    bookingId: string
    experienceId: string
    serviceStartDate: string
    serviceEndDate: string
    slotLabel?: string
    requestedQty: number
    expiresAt: Date
  },
): Promise<{ holdId: string; scheduleIds: string[] }> {
  const expectedDates = enumerateIsoDates(
    input.serviceStartDate,
    input.serviceEndDate,
  )
  const slotLabel = input.slotLabel ?? 'default'

  const schedules = await tx
    .select()
    .from(availabilitySchedules)
    .where(
      and(
        eq(availabilitySchedules.experienceId, input.experienceId),
        eq(availabilitySchedules.slotLabel, slotLabel),
        gte(availabilitySchedules.serviceDate, input.serviceStartDate),
        lte(availabilitySchedules.serviceDate, input.serviceEndDate),
      ),
    )
    .orderBy(asc(availabilitySchedules.id))
    .for('update')

  if (schedules.length !== expectedDates.length) {
    throw new InventoryConflictError(
      `Incomplete schedule coverage: expected ${expectedDates.length} dates, found ${schedules.length}.`,
    )
  }

  const scheduleIds = schedules.map((s) => s.id)

  // Hitung active holds per scheduleId
  const activeHoldRows = await tx
    .select({
      scheduleId: inventoryHoldSchedules.scheduleId,
      activeQty: sql<number>`coalesce(sum(${inventoryHoldSchedules.quantity}), 0)::int`,
    })
    .from(inventoryHoldSchedules)
    .innerJoin(
      inventoryHolds,
      eq(inventoryHoldSchedules.holdId, inventoryHolds.id),
    )
    .where(
      and(
        inArray(inventoryHoldSchedules.scheduleId, scheduleIds),
        eq(inventoryHolds.holdStatus, 'ACTIVE'),
        gte(inventoryHolds.expiresAt, new Date()),
      ),
    )
    .groupBy(inventoryHoldSchedules.scheduleId)

  const activeBySchedule = new Map<string, number>()
  for (const row of activeHoldRows) {
    activeBySchedule.set(row.scheduleId, row.activeQty)
  }

  for (const schedule of schedules) {
    if (schedule.isBlackout) {
      throw new InventoryConflictError(
        `Date ${schedule.serviceDate} is blacked out.`,
      )
    }
    const activeQty = activeBySchedule.get(schedule.id) ?? 0
    const remaining =
      schedule.totalCapacity - schedule.committedCapacity - activeQty
    if (remaining < input.requestedQty) {
      throw new InventoryConflictError(
        `Insufficient capacity on ${schedule.serviceDate}: remaining=${remaining}, requested=${input.requestedQty}.`,
      )
    }
  }

  const insertedHolds = await tx
    .insert(inventoryHolds)
    .values({
      bookingId: input.bookingId,
      holdStatus: 'ACTIVE',
      expiresAt: input.expiresAt,
    })
    .returning({ id: inventoryHolds.id })
  const hold = insertedHolds.at(0)

  if (!hold) {
    throw new InventoryConflictError('Failed to create inventory hold.')
  }

  await tx.insert(inventoryHoldSchedules).values(
    scheduleIds.map((scheduleId) => ({
      holdId: hold.id,
      scheduleId,
      quantity: input.requestedQty,
    })),
  )

  return { holdId: hold.id, scheduleIds }
}

/**
 * Mengubah hold ACTIVE -> COMMITTED dan menambah `committed_capacity` secara idempoten.
 */
export async function commitHoldTx(
  tx: DrizzleTx,
  bookingId: string,
): Promise<{ committed: boolean }> {
  const holds = await tx
    .select()
    .from(inventoryHolds)
    .where(eq(inventoryHolds.bookingId, bookingId))
    .for('update')
  const hold = holds.at(0)

  if (!hold || hold.holdStatus !== 'ACTIVE') {
    return { committed: false }
  }

  const holdSchedules = await tx
    .select()
    .from(inventoryHoldSchedules)
    .where(eq(inventoryHoldSchedules.holdId, hold.id))
    .orderBy(asc(inventoryHoldSchedules.scheduleId))

  const scheduleIds = holdSchedules.map((hs) => hs.scheduleId)
  if (scheduleIds.length > 0) {
    await tx
      .select()
      .from(availabilitySchedules)
      .where(inArray(availabilitySchedules.id, scheduleIds))
      .orderBy(asc(availabilitySchedules.id))
      .for('update')

    for (const hs of holdSchedules) {
      await tx
        .update(availabilitySchedules)
        .set({
          committedCapacity: sql`${availabilitySchedules.committedCapacity} + ${hs.quantity}`,
        })
        .where(eq(availabilitySchedules.id, hs.scheduleId))
    }
  }

  await tx
    .update(inventoryHolds)
    .set({ holdStatus: 'COMMITTED' })
    .where(eq(inventoryHolds.id, hold.id))

  return { committed: true }
}

/**
 * Melepaskan hold ACTIVE atau COMMITTED menjadi RELEASED secara idempoten.
 * Jika COMMITTED, mengurangi `committed_capacity` dengan `GREATEST(0, ...)`.
 */
export async function releaseHoldTx(
  tx: DrizzleTx,
  bookingId: string,
): Promise<{ released: boolean; previousStatus: string | null }> {
  const holds = await tx
    .select()
    .from(inventoryHolds)
    .where(eq(inventoryHolds.bookingId, bookingId))
    .for('update')
  const hold = holds.at(0)

  if (!hold || hold.holdStatus === 'RELEASED') {
    return { released: false, previousStatus: hold?.holdStatus ?? null }
  }

  const previousStatus = hold.holdStatus

  if (previousStatus === 'COMMITTED') {
    const holdSchedules = await tx
      .select()
      .from(inventoryHoldSchedules)
      .where(eq(inventoryHoldSchedules.holdId, hold.id))
      .orderBy(asc(inventoryHoldSchedules.scheduleId))

    const scheduleIds = holdSchedules.map((hs) => hs.scheduleId)
    if (scheduleIds.length > 0) {
      await tx
        .select()
        .from(availabilitySchedules)
        .where(inArray(availabilitySchedules.id, scheduleIds))
        .orderBy(asc(availabilitySchedules.id))
        .for('update')

      for (const hs of holdSchedules) {
        await tx
          .update(availabilitySchedules)
          .set({
            committedCapacity: sql`GREATEST(0, ${availabilitySchedules.committedCapacity} - ${hs.quantity})`,
          })
          .where(eq(availabilitySchedules.id, hs.scheduleId))
      }
    }
  }

  await tx
    .update(inventoryHolds)
    .set({
      holdStatus: 'RELEASED',
      releasedAt: new Date(),
    })
    .where(eq(inventoryHolds.id, hold.id))

  return { released: true, previousStatus }
}
