import { describe, expect, it } from 'vitest'
import { MIN_ITINERARY_CREDIT_THRESHOLD_IDR } from '@encounter/shared'
import { ItineraryCreditError } from './index'

describe('itineraries domain', () => {
  it('enforces minimum Rp2.500.000 threshold constant for PDF credit redemption', () => {
    expect(MIN_ITINERARY_CREDIT_THRESHOLD_IDR).toBe(2_500_000)
    const err = new ItineraryCreditError('below threshold')
    expect(err.name).toBe('ItineraryCreditError')
  })
})
