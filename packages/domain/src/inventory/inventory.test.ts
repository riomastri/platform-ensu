import { describe, expect, it } from 'vitest'
import { InventoryConflictError, resolveRequestedQuantity } from './index'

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
