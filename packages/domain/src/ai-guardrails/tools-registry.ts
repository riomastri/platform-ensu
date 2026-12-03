import { toolDefinition } from '@tanstack/ai'
import { z } from 'zod'
import { experienceCategorySchema, localeSchema } from '@encounter/shared'

// 1. search_destinations
export const searchDestinationsDef = toolDefinition({
  name: 'search_destinations',
  description:
    'Search Sumatra destinations and expansion waves from canonical catalog.',
  inputSchema: z.object({
    query: z.string().optional(),
    wave: z.number().int().min(1).max(4).optional(),
    locale: localeSchema.default('id'),
  }),
  outputSchema: z.array(
    z.object({
      id: z.string(),
      slug: z.string(),
      name: z.string(),
      wave: z.number(),
    }),
  ),
})

// 2. search_experiences
export const searchExperiencesDef = toolDefinition({
  name: 'search_experiences',
  description:
    'Search curated 1P and 3P experiences in IDR without exposing supplier PII.',
  inputSchema: z.object({
    destinationSlug: z.string().optional(),
    category: experienceCategorySchema.optional(),
    dateRange: z
      .object({ startDate: z.string(), endDate: z.string() })
      .optional(),
    maxPriceIdr: z.number().int().positive().optional(),
    locale: localeSchema.default('id'),
  }),
  outputSchema: z.array(
    z.object({
      id: z.string(),
      slug: z.string(),
      title: z.string(),
      category: experienceCategorySchema,
      basePriceIdr: z.number(),
      isFrozenSafety: z.boolean(),
    }),
  ),
})

// 3. search_itinerary_products
export const searchItineraryProductsDef = toolDefinition({
  name: 'search_itinerary_products',
  description: 'Search standalone Ready-Made Itinerary PDF products.',
  inputSchema: z.object({
    destinationSlug: z.string().optional(),
    locale: localeSchema.default('id'),
  }),
  outputSchema: z.array(
    z.object({
      id: z.string(),
      slug: z.string(),
      title: z.string(),
      priceIdr: z.number(),
      minBookingThresholdIdr: z.number(),
    }),
  ),
})

// 4. get_product_details
export const getProductDetailsDef = toolDefinition({
  name: 'get_product_details',
  description: 'Retrieve sanitized canonical details for a curated experience.',
  inputSchema: z.object({
    slug: z.string(),
  }),
  outputSchema: z.object({
    id: z.string(),
    slug: z.string(),
    titleId: z.string(),
    titleEn: z.string(),
    basePriceIdr: z.number(),
    inventoryMode: z.enum(['PER_PAX', 'PER_UNIT', 'PER_SLOT']),
    minimumAdvanceHours: z.number(),
    isHighRisk: z.boolean(),
    isFrozenSafety: z.boolean(),
  }),
})

// 5. check_product_availability
export const checkProductAvailabilityDef = toolDefinition({
  name: 'check_product_availability',
  description:
    'Check real-time database-backed schedule availability for an experience. Requires experienceId, startDate (YYYY-MM-DD), paxCount, optional endDate (YYYY-MM-DD, defaults to startDate), optional unitCount (for PER_UNIT), and optional slotLabel (for PER_SLOT, defaults to "default"). Ask the traveler for any missing date or guest count before calling.',
  inputSchema: z.object({
    experienceId: z.string(),
    startDate: z.string().optional(),
    endDate: z.string().optional(),
    paxCount: z.number().int().positive().optional(),
    unitCount: z.number().int().positive().optional(),
    slotLabel: z.string().optional(),
  }),
  outputSchema: z.object({
    status: z.enum([
      'AVAILABLE',
      'UNAVAILABLE',
      'REQUIRES_INFO',
      'INELIGIBLE',
    ]),
    available: z.boolean(),
    remainingCapacity: z.number().int().nonnegative().nullable(),
    capacityBasis: z.enum(['PAX', 'UNIT', 'SESSION']).optional(),
    reason: z.string().optional(),
    missingFields: z.array(z.string()).optional(),
  }),
})

// 6. calculate_trip_budget
export const calculateTripBudgetDef = toolDefinition({
  name: 'calculate_trip_budget',
  description: 'Calculate canonical IDR trip budget and optional PDF credit.',
  inputSchema: z.object({
    items: z.array(
      z.object({
        experienceId: z.string(),
        unitPriceIdr: z.number().int().positive(),
        quantity: z.number().int().positive(),
      }),
    ),
    applyPdfCreditId: z.string().optional(),
  }),
  outputSchema: z.object({
    grossTotalIdr: z.number(),
    creditAppliedIdr: z.number(),
    netPayableIdr: z.number(),
  }),
})

// 7. calculate_route
export const calculateRouteDef = toolDefinition({
  name: 'calculate_route',
  description: 'Calculate transit route and drive time between Sumatra hubs.',
  inputSchema: z.object({
    originHubCode: z.string(),
    destinationRegionSlug: z.string(),
    travelProfile: z.enum(['family', 'couple', 'solo', 'group']),
  }),
  outputSchema: z.object({
    originHubCode: z.string(),
    destinationRegionSlug: z.string(),
    estimatedDriveHours: z.number(),
    requiresHMinus1: z.boolean(),
    notes: z.string(),
  }),
})

// 8. get_supplier_information
export const getSupplierInformationDef = toolDefinition({
  name: 'get_supplier_information',
  description:
    'Get public supplier profile with all personal contact PII masked.',
  inputSchema: z.object({
    supplierId: z.string(),
  }),
  outputSchema: z.object({
    supplierId: z.string(),
    displayName: z.string(),
    kybApproved: z.boolean(),
    supportsUrgentSla: z.boolean(),
  }),
})

// 9. generate_itinerary_draft
export const generateItineraryDraftDef = toolDefinition({
  name: 'generate_itinerary_draft',
  description: 'Synthesize a Wave 1 corridor itinerary draft.',
  inputSchema: z.object({
    corridorWave1RegionIds: z.array(z.string()).min(1),
    days: z.number().int().min(1).max(21),
    paxProfile: z.enum(['family', 'couple', 'solo', 'group']),
  }),
  outputSchema: z.object({
    paxProfile: z.enum(['family', 'couple', 'solo', 'group']),
    stops: z.array(
      z.object({
        destinationSlug: z.string(),
        activityTitle: z.string(),
        serviceDate: z.string(),
        estimatedDriveHours: z.number().optional(),
      }),
    ),
  }),
})

// 10. validate_itinerary (Deterministic Policy Validator)
export const validateItineraryDef = toolDefinition({
  name: 'validate_itinerary',
  description:
    'Deterministically validate an itinerary draft against Sumatra safety and scheduling rules.',
  inputSchema: z.object({
    paxProfile: z.enum(['family', 'couple', 'solo', 'group']),
    stops: z.array(
      z.object({
        destinationSlug: z.string(),
        activityTitle: z.string(),
        serviceDate: z.string(),
        estimatedDriveHours: z.number().optional(),
        isFrozenSafety: z.boolean().optional(),
        hasPadangHMinus1Buffer: z.boolean().optional(),
        hasSyahbandarPermitCheck: z.boolean().optional(),
      }),
    ),
  }),
  outputSchema: z.object({
    valid: z.boolean(),
    violations: z.array(z.string()),
    requiredProtocols: z.array(z.string()),
  }),
})

// 11. generate_itinerary_pdf (MVP: redirect to Screen 5 / summary preview)
export const generateItineraryPdfDef = toolDefinition({
  name: 'generate_itinerary_pdf',
  description:
    'Direct traveler to Ready-Made Itinerary PDF checkout (Screen 5) or summary preview.',
  inputSchema: z.object({
    itineraryProductId: z.string().optional(),
    customDraftId: z.string().optional(),
  }),
  outputSchema: z.object({
    action: z.enum(['REDIRECT_READY_MADE_CHECKOUT', 'SUMMARY_PREVIEW']),
    checkoutUrl: z.string(),
  }),
})

// 12. create_booking_request (State-Mutating Transactional — MANDATORY Tool Approval Interrupt)
export const createBookingRequestDef = toolDefinition({
  name: 'create_booking_request',
  description:
    'Create a Request-to-Book reservation. Requires explicit user approval interrupt when authenticated, or redirects anonymous users to Screen 6 auth.',
  needsApproval: true,
  inputSchema: z.object({
    experienceId: z.string(),
    startDate: z.string(),
    endDate: z.string(),
    paxCount: z.number().int().positive(),
    unitCount: z.number().int().positive().optional(),
  }),
  outputSchema: z.object({
    status: z.enum([
      'AUTH_REQUIRED',
      'BOOKING_CREATED',
      'INELIGIBLE',
      'UNAVAILABLE',
      'INVALID_INPUT',
      'INTERNAL_ERROR',
    ]),
    bookingId: z.string().optional(),
    bookingCode: z.string().optional(),
    bookingStatus: z.literal('SUPPLIER_REVIEW').optional(),
    redirectUrl: z.string().optional(),
    reason: z.string().optional(),
    message: z.string().optional(),
    capacityPreflight: z
      .object({
        available: z.boolean(),
        remainingCapacity: z.number().int().nonnegative().nullable(),
        capacityBasis: z.enum(['PAX', 'UNIT', 'SESSION']).optional(),
        reason: z.string().optional(),
      })
      .optional(),
  }),
})

// 13. request_human_assistance
export const requestHumanAssistanceDef = toolDefinition({
  name: 'request_human_assistance',
  description:
    'Escalate complex requests, safety emergencies, disputes, or payment help to CS/Travel Ops.',
  needsApproval: true,
  inputSchema: z.object({
    category: z.enum(['CUSTOM_COMPLEX', 'SAFETY', 'DISPUTE', 'PAYMENT_HELP']),
    summary: z.string().min(5),
  }),
  outputSchema: z.object({
    escalationId: z.string(),
    queueStatus: z.string(),
  }),
})

export const CONTROLLED_TOOL_DEFINITIONS = [
  searchDestinationsDef,
  searchExperiencesDef,
  searchItineraryProductsDef,
  getProductDetailsDef,
  checkProductAvailabilityDef,
  calculateTripBudgetDef,
  calculateRouteDef,
  getSupplierInformationDef,
  generateItineraryDraftDef,
  validateItineraryDef,
  generateItineraryPdfDef,
  createBookingRequestDef,
  requestHumanAssistanceDef,
] as const
