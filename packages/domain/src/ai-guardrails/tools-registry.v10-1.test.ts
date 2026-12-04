import { describe, expect, it } from 'vitest'
import {
  CONCIERGE_V10_1_TOOL_DEFINITIONS,
  CONCIERGE_V10_1_TOOL_NAMES,
  CONTROLLED_TOOL_DEFINITIONS,
  calculateTripBudgetV10_1Def,
  createBookingRequestDef,
  createBookingRequestV10_1Def,
  generateItineraryPdfV10_1Def,
  requestHumanAssistanceDef,
  requestHumanAssistanceV10_1Def,
  validateItineraryV10_1Def,
} from './index'

const UUID_1 = '11111111-1111-4111-8111-111111111111'
const UUID_2 = '22222222-2222-4222-8222-222222222222'

describe('Phase 1A — v10.1 Controlled Tool Registry (13 tools)', () => {
  it('registers exactly 13 public controlled tools with exact v10.1 names and no RAG tool', () => {
    expect(CONCIERGE_V10_1_TOOL_DEFINITIONS).toHaveLength(13)
    const names = CONCIERGE_V10_1_TOOL_DEFINITIONS.map((t) => t.name)
    expect(names).toEqual([...CONCIERGE_V10_1_TOOL_NAMES])
    expect(names.some((n) => n.includes('rag') || n.includes('knowledge'))).toBe(
      false,
    )
  })

  it('removes needsApproval from v10.1 Architecture B create_booking_request and request_human_assistance', () => {
    for (const def of CONCIERGE_V10_1_TOOL_DEFINITIONS) {
      expect(def.needsApproval).toBeUndefined()
    }
    expect(createBookingRequestV10_1Def.needsApproval).toBeUndefined()
    expect(requestHumanAssistanceV10_1Def.needsApproval).toBeUndefined()

    // Transitional legacy compatibility exports remain unchanged for /api/concierge
    expect(CONTROLLED_TOOL_DEFINITIONS).toHaveLength(13)
    expect(createBookingRequestDef.needsApproval).toBe(true)
    expect(requestHumanAssistanceDef.needsApproval).toBe(true)
  })

  it('enforces strict input schemas and rejects unexpected properties', () => {
    for (const def of CONCIERGE_V10_1_TOOL_DEFINITIONS) {
      // Every tool inputSchema must reject unknown keys
      const res = def.inputSchema.safeParse({
        unexpectedMaliciousKey: 'inject',
      })
      expect(res.success).toBe(false)
    }

    // calculate_trip_budget must reject caller/model-supplied unitPriceIdr
    const budgetWithPrice = calculateTripBudgetV10_1Def.inputSchema.safeParse({
      items: [
        {
          experienceId: UUID_1,
          quantity: 2,
          unitPriceIdr: 1,
        },
      ],
    })
    expect(budgetWithPrice.success).toBe(false)

    const validBudget = calculateTripBudgetV10_1Def.inputSchema.safeParse({
      items: [{ experienceId: UUID_1, quantity: 2 }],
    })
    expect(validBudget.success).toBe(true)

    // validate_itinerary must reject LLM-supplied safety booleans
    const validateWithSafetyBooleans =
      validateItineraryV10_1Def.inputSchema.safeParse({
        paxProfile: 'family',
        stops: [
          {
            destinationSlug: 'gunung-marapi',
            activityTitle: 'Summit',
            serviceDate: '2026-12-10',
            isFrozenSafety: false,
            hasPadangHMinus1Buffer: true,
          },
        ],
      })
    expect(validateWithSafetyBooleans.success).toBe(false)
  })

  it('enforces Architecture B proposal outputs for booking and human assistance', () => {
    expect(
      createBookingRequestV10_1Def.outputSchema.parse({
        status: 'PENDING_APPROVAL',
        approvalOperationId: UUID_1,
        expiresAt: '2026-12-04T12:00:00Z',
      }),
    ).toEqual({
      status: 'PENDING_APPROVAL',
      approvalOperationId: UUID_1,
      expiresAt: '2026-12-04T12:00:00Z',
    })

    expect(
      createBookingRequestV10_1Def.outputSchema.parse({
        status: 'AUTH_REQUIRED',
        redirectUrl: '/login',
      }),
    ).toEqual({
      status: 'AUTH_REQUIRED',
      redirectUrl: '/login',
    })

    // Direct booking execution status is not part of v10.1 tool output
    expect(
      createBookingRequestV10_1Def.outputSchema.safeParse({
        status: 'BOOKING_CREATED',
        bookingId: UUID_1,
      }).success,
    ).toBe(false)

    expect(
      requestHumanAssistanceV10_1Def.outputSchema.parse({
        status: 'PENDING_CONFIRMATION',
        confirmationId: UUID_2,
        expiresAt: '2026-12-04T12:00:00Z',
      }),
    ).toEqual({
      status: 'PENDING_CONFIRMATION',
      confirmationId: UUID_2,
      expiresAt: '2026-12-04T12:00:00Z',
    })

    // Escalation must not use booking approval state
    expect(
      requestHumanAssistanceV10_1Def.outputSchema.safeParse({
        status: 'PENDING_APPROVAL',
        confirmationId: UUID_2,
        expiresAt: '2026-12-04T12:00:00Z',
      }).success,
    ).toBe(false)
  })

  it('preserves generate_itinerary_pdf Screen 5 checkout / summary preview semantics', () => {
    expect(
      generateItineraryPdfV10_1Def.outputSchema.parse({
        action: 'REDIRECT_READY_MADE_CHECKOUT',
        checkoutUrl: '/itineraries/mentawai-5d',
      }),
    ).toEqual({
      action: 'REDIRECT_READY_MADE_CHECKOUT',
      checkoutUrl: '/itineraries/mentawai-5d',
    })

    expect(
      generateItineraryPdfV10_1Def.outputSchema.parse({
        action: 'SUMMARY_PREVIEW',
        checkoutUrl: '/itineraries',
      }),
    ).toEqual({
      action: 'SUMMARY_PREVIEW',
      checkoutUrl: '/itineraries',
    })
  })
})
