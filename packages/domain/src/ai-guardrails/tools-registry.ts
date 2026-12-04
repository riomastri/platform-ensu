import { toolDefinition } from '@tanstack/ai'
import { z } from 'zod'
import {
  capacityBasisSchema,
  experienceCategorySchema,
  inventoryModeSchema,
  localeSchema,
} from '@encounter/shared'

// ============================================================================
// v10.1 Strict DTO & Domain Schemas (§17, §22)
// ============================================================================

export const conciergeOriginHubCodeSchema = z.enum([
  'PDG',
  'BTH',
  'KNO',
  'BTJ',
  'MNT',
])

export const conciergeTravelProfileSchema = z.enum([
  'family',
  'couple',
  'solo',
  'group',
])

export const conciergeRouteStatusSchema = z.enum([
  'verified_api',
  'curated_planning',
  'unavailable',
  'unknown',
  'stale',
])

export const conciergeSafetyStatusSchema = z.enum([
  'open',
  'caution_ordinary',
  'caution_confirmation_required',
  'closed',
  'unknown',
])

export const conciergeEscalationCategorySchema = z.enum([
  'CUSTOM_COMPLEX',
  'SAFETY',
  'DISPUTE',
  'PAYMENT_HELP',
])

export const MessageDtoSchema = z
  .object({
    id: z.string().uuid(),
    turnId: z.string().min(1),
    role: z.enum(['user', 'assistant', 'tool']),
    status: z.enum([
      'pending',
      'streaming',
      'awaiting_approval',
      'completed',
      'failed',
      'aborted',
    ]),
    contentScrubbed: z.string(),
    parts: z.array(
      z.discriminatedUnion('type', [
        z.object({ type: z.literal('text'), text: z.string() }).strict(),
        z
          .object({
            type: z.literal('action'),
            action: z.enum(['generate_plan', 'refine_plan']),
            summary: z.string(),
          })
          .strict(),
      ]),
    ),
    createdAt: z.string().datetime(),
  })
  .strict()

export const ApprovalOperationDtoSchema = z
  .object({
    id: z.string().uuid(),
    threadId: z.string().uuid(),
    turnId: z.string().min(1),
    toolCallId: z.string().min(1),
    decisionStatus: z.enum(['pending', 'approved', 'rejected', 'expired']),
    executionStatus: z.enum([
      'not_started',
      'running',
      'retryable_failed',
      'completed',
      'terminal_failed',
    ]),
    executionAttemptCount: z.number().int().min(0).max(4),
    displaySummary: z
      .object({
        experienceTitle: z.string(),
        serviceStartDate: z.string(),
        serviceEndDate: z.string(),
        paxCount: z.number().int().positive(),
        unitCount: z.number().int().positive(),
        slotLabel: z.string().optional(),
        netPayableIdr: z.number().int().nonnegative(),
      })
      .strict(),
    quotedTotalIdr: z.number().int().nonnegative(),
    quotedPolicyVersion: z.number().int().positive(),
    resultingBookingId: z.string().uuid().nullable(),
    lastErrorCode: z.string().nullable(),
    expiresAt: z.string().datetime(),
  })
  .strict()

export const EscalationConfirmationDtoSchema = z
  .object({
    id: z.string().uuid(),
    threadId: z.string().uuid(),
    turnId: z.string().min(1),
    category: conciergeEscalationCategorySchema,
    summaryScrubbed: z.string(),
    status: z.enum(['pending', 'confirmed', 'cancelled', 'expired']),
    escalationId: z.string().uuid().nullable(),
    expiresAt: z.string().datetime(),
  })
  .strict()

export const PlannerPreferencesSchema = z
  .object({
    destinationSlug: z
      .string()
      .min(1)
      .or(z.literal('open_to_suggestions'))
      .optional(),
    durationTier: z
      .enum(['1_2_days', '3_4_days', '5_7_days', '8_plus_days'])
      .optional(),
    interestSlugs: z.array(z.string().min(1)).max(10).optional(),
    travelStyle: z
      .enum(['relaxed', 'balanced', 'adventure', 'cultural'])
      .optional(),
    companions: conciergeTravelProfileSchema.optional(),
    paxCount: z.number().int().min(1).max(20).optional(),
    budgetTierIdr: z.enum(['budget', 'mid', 'premium']).optional(),
    serviceDates: z
      .object({ startDate: z.string(), endDate: z.string() })
      .strict()
      .optional(),
    conditionalAnswers: z.record(z.string(), z.string().max(200)).optional(),
  })
  .strict()

export const PlannerStateDtoSchema = z
  .object({
    threadId: z.string().uuid(),
    stateRevision: z.number().int().positive(),
    planRevision: z.number().int().positive(),
    planHash: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .nullable(),
    activeMode: z.enum(['guided', 'chat']),
    currentStep: z.enum([
      'destination',
      'duration',
      'interests',
      'style',
      'companions',
      'budget',
      'conditional',
      'review',
    ]),
    preferences: PlannerPreferencesSchema,
    draftItinerary: z
      .object({
        paxProfile: conciergeTravelProfileSchema,
        stops: z
          .array(
            z
              .object({
                destinationSlug: z.string(),
                experienceId: z.string().uuid().optional(),
                activityTitle: z.string(),
                serviceDate: z.string(),
                estimatedDriveHours: z.number().nonnegative().optional(),
                routeStatus: conciergeRouteStatusSchema,
                safetyStatus: conciergeSafetyStatusSchema,
              })
              .strict(),
          )
          .max(20),
        requiredProtocols: z.array(z.string()),
        warnings: z.array(
          z
            .object({
              warningCode: z.string(),
              stopSlug: z.string(),
              message: z.string(),
            })
            .strict(),
        ),
      })
      .strict()
      .nullable(),
    updatedAt: z.string().datetime(),
  })
  .strict()

export const AvailabilityIntentPromptDtoSchema = z
  .object({
    threadId: z.string().uuid(),
    turnId: z.string().min(1),
    experienceId: z.string().uuid(),
    startDate: z.string(),
    endDate: z.string().optional(),
    paxCount: z.number().int().positive(),
    unitCount: z.number().int().positive().optional(),
    slotLabel: z.string().optional(),
  })
  .strict()

export const ThreadSummaryDtoSchema = z
  .object({
    id: z.string().uuid(),
    activeMode: z.enum(['guided', 'chat']),
    lastActivityAt: z.string().datetime(),
    archived: z.boolean(),
  })
  .strict()

export const ConciergePostBodySchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('chat'),
      threadId: z.string().uuid().optional(),
      turnId: z.string().min(1).max(128),
      message: z.string().min(1).max(4000),
      screenContext: z
        .object({
          screenId: z.string().max(64),
          experienceId: z.string().uuid().optional(),
        })
        .strict()
        .optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('generate_plan'),
      threadId: z.string().uuid().optional(),
      turnId: z.string().min(1).max(128),
      message: z.string().max(1000).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('refine_plan'),
      threadId: z.string().uuid(),
      turnId: z.string().min(1).max(128),
      message: z.string().min(1).max(4000),
    })
    .strict(),
  z
    .object({
      action: z.literal('check_availability'),
      threadId: z.string().uuid().optional(),
      turnId: z.string().min(1).max(128),
      experienceId: z.string().uuid(),
      startDate: z.string(),
      endDate: z.string().optional(),
      paxCount: z.number().int().min(1).max(50),
      unitCount: z.number().int().min(1).max(20).optional(),
      slotLabel: z.string().max(64).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('approval_decision'),
      threadId: z.string().uuid(),
      turnId: z.string().min(1).max(128),
      approvalOperationId: z.string().uuid(),
      decision: z.enum(['approve', 'reject', 'retry']),
      idempotencyKey: z.string().min(1).max(128),
    })
    .strict(),
  z
    .object({
      action: z.literal('escalation_confirm'),
      threadId: z.string().uuid(),
      confirmationId: z.string().uuid(),
      decision: z.enum(['confirm', 'cancel']),
      idempotencyKey: z.string().min(1).max(128),
    })
    .strict(),
])

// ============================================================================
// v10.1 Architecture B — Exactly 13 Controlled Tools (§8)
// ============================================================================

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/

// 1. search_destinations
export const searchDestinationsV10_1Def = toolDefinition({
  name: 'search_destinations',
  description:
    'Search Sumatra destinations and expansion waves from canonical regions JOIN provinces catalog.',
  inputSchema: z.strictObject({
    query: z.string().max(100).optional(),
    wave: z.number().int().min(1).max(4).optional(),
    locale: localeSchema.default('id'),
  }),
  outputSchema: z.array(
    z.strictObject({
      id: z.string().uuid(),
      slug: z.string(),
      name: z.string(),
      provinceSlug: z.string(),
      wave: z.number().int().min(1).max(4),
      isBookable: z.boolean(),
    }),
  ),
})

// 2. search_experiences
export const searchExperiencesV10_1Def = toolDefinition({
  name: 'search_experiences',
  description:
    'Search active curated 1P and 3P experiences in IDR without exposing supplier PII.',
  inputSchema: z.strictObject({
    destinationSlug: z.string().optional(),
    category: experienceCategorySchema.optional(),
    dateRange: z
      .strictObject({
        startDate: z.string().regex(isoDateRegex),
        endDate: z.string().regex(isoDateRegex),
      })
      .optional(),
    maxPriceIdr: z.number().int().positive().optional(),
    locale: localeSchema.default('id'),
  }),
  outputSchema: z.array(
    z.strictObject({
      id: z.string().uuid(),
      slug: z.string(),
      title: z.string(),
      category: experienceCategorySchema,
      basePriceIdr: z.number().int().nonnegative(),
      isFrozenSafety: z.boolean(),
    }),
  ),
})

// 3. search_itinerary_products
export const searchItineraryProductsV10_1Def = toolDefinition({
  name: 'search_itinerary_products',
  description: 'Search standalone Ready-Made Itinerary PDF products (Screen 5).',
  inputSchema: z.strictObject({
    destinationSlug: z.string().optional(),
    locale: localeSchema.default('id'),
  }),
  outputSchema: z.array(
    z.strictObject({
      id: z.string().uuid(),
      slug: z.string(),
      title: z.string(),
      priceIdr: z.number().int().nonnegative(),
      minBookingThresholdIdr: z.number().int().nonnegative(),
    }),
  ),
})

// 4. get_product_details
export const getProductDetailsV10_1Def = toolDefinition({
  name: 'get_product_details',
  description: 'Retrieve sanitized canonical details for a curated experience.',
  inputSchema: z.strictObject({
    slug: z.string().min(1).max(120),
  }),
  outputSchema: z.strictObject({
    id: z.string().uuid(),
    slug: z.string(),
    titleId: z.string(),
    titleEn: z.string(),
    basePriceIdr: z.number().int().nonnegative(),
    inventoryMode: inventoryModeSchema,
    minimumAdvanceHours: z.number().int().nonnegative(),
    isHighRisk: z.boolean(),
    isFrozenSafety: z.boolean(),
  }),
})

// 5. check_product_availability (Explicit Intent Gated - TOOL-INTENT-01)
export const checkProductAvailabilityV10_1Def = toolDefinition({
  name: 'check_product_availability',
  description:
    'Check real-time database-backed schedule availability for an experience. Requires explicit user intent.',
  inputSchema: z.strictObject({
    experienceId: z.string().uuid(),
    startDate: z.string().regex(isoDateRegex).optional(),
    endDate: z.string().regex(isoDateRegex).optional(),
    paxCount: z.number().int().min(1).max(50).optional(),
    unitCount: z.number().int().min(1).max(20).optional(),
    slotLabel: z.string().max(64).optional(),
  }),
  outputSchema: z.strictObject({
    status: z.enum([
      'AVAILABLE',
      'UNAVAILABLE',
      'REQUIRES_INFO',
      'INELIGIBLE',
      'REQUIRES_EXPLICIT_INTENT',
    ]),
    available: z.boolean(),
    remainingCapacity: z.number().int().nonnegative().nullable(),
    capacityBasis: capacityBasisSchema.optional(),
    reason: z.string().optional(),
    missingFields: z.array(z.string()).optional(),
  }),
})

// 6. calculate_trip_budget (Server-authoritative pricing; no caller/model unitPriceIdr)
export const calculateTripBudgetV10_1Def = toolDefinition({
  name: 'calculate_trip_budget',
  description:
    'Calculate canonical IDR trip budget from database pricing and optional owned PDF credit.',
  inputSchema: z.strictObject({
    items: z
      .array(
        z.strictObject({
          experienceId: z.string().uuid(),
          quantity: z.number().int().min(1).max(50),
        }),
      )
      .min(1)
      .max(20),
    applyPdfCreditId: z.string().uuid().optional(),
  }),
  outputSchema: z.strictObject({
    grossTotalIdr: z.number().int().nonnegative(),
    creditAppliedIdr: z.number().int().nonnegative(),
    netPayableIdr: z.number().int().nonnegative(),
  }),
})

// 7. calculate_route
export const calculateRouteV10_1Def = toolDefinition({
  name: 'calculate_route',
  description:
    'Calculate transit route and drive time between Sumatra hubs via RoadRoutingProvider.',
  inputSchema: z.strictObject({
    originHubCode: conciergeOriginHubCodeSchema,
    destinationRegionSlug: z.string().min(1),
    travelProfile: conciergeTravelProfileSchema,
  }),
  outputSchema: z.strictObject({
    originHubCode: conciergeOriginHubCodeSchema,
    destinationRegionSlug: z.string(),
    estimatedDriveHours: z.number().nonnegative(),
    routeStatus: conciergeRouteStatusSchema,
    requiresHMinus1: z.boolean(),
    notes: z.string(),
  }),
})

// 8. get_supplier_information
export const getSupplierInformationV10_1Def = toolDefinition({
  name: 'get_supplier_information',
  description:
    'Get masked public supplier profile without phone, email, bank, or NIK.',
  inputSchema: z.strictObject({
    supplierId: z.string().uuid(),
  }),
  outputSchema: z.strictObject({
    supplierId: z.string().uuid(),
    displayName: z.string(),
    kybApproved: z.boolean(),
    supportsUrgentSla: z.boolean(),
  }),
})

// 9. generate_itinerary_draft
export const generateItineraryDraftV10_1Def = toolDefinition({
  name: 'generate_itinerary_draft',
  description: 'Synthesize a Wave 1 corridor itinerary draft.',
  inputSchema: z.strictObject({
    corridorWave1RegionIds: z.array(z.string().uuid()).min(1).max(10),
    days: z.number().int().min(1).max(21),
    paxProfile: conciergeTravelProfileSchema,
  }),
  outputSchema: z.strictObject({
    paxProfile: conciergeTravelProfileSchema,
    stops: z.array(
      z.strictObject({
        destinationSlug: z.string(),
        experienceId: z.string().uuid().optional(),
        activityTitle: z.string(),
        serviceDate: z.string(),
        estimatedDriveHours: z.number().nonnegative().optional(),
      }),
    ),
  }),
})

// 10. validate_itinerary (Deterministic Validator; no LLM-supplied safety booleans)
export const validateItineraryV10_1Def = toolDefinition({
  name: 'validate_itinerary',
  description:
    'Deterministically validate an itinerary draft against DB safety, WIB, and RoadRoutingProvider rules.',
  inputSchema: z.strictObject({
    paxProfile: conciergeTravelProfileSchema,
    stops: z.array(
      z.strictObject({
        destinationSlug: z.string(),
        experienceId: z.string().uuid().optional(),
        activityTitle: z.string(),
        serviceDate: z.string(),
        estimatedDriveHours: z.number().nonnegative().optional(),
        routeStatus: conciergeRouteStatusSchema.optional(),
        routeEstimateVersion: z.string().optional(),
      }),
    ),
  }),
  outputSchema: z.strictObject({
    valid: z.boolean(),
    violations: z.array(z.string()),
    requiredProtocols: z.array(z.string()),
    warnings: z.array(
      z.strictObject({
        warningCode: z.string(),
        stopSlug: z.string(),
        message: z.string(),
      }),
    ),
  }),
})

// 11. generate_itinerary_pdf (Ready-Made checkout redirect or summary preview)
export const generateItineraryPdfV10_1Def = toolDefinition({
  name: 'generate_itinerary_pdf',
  description:
    'Direct traveler to Ready-Made Itinerary PDF checkout (Screen 5) or return an allowed summary preview.',
  inputSchema: z.strictObject({
    itineraryProductId: z.string().uuid().optional(),
    customDraftThreadId: z.string().uuid().optional(),
  }),
  outputSchema: z.strictObject({
    action: z.enum(['REDIRECT_READY_MADE_CHECKOUT', 'SUMMARY_PREVIEW']),
    checkoutUrl: z.string(),
  }),
})

// 12. create_booking_request (Architecture B: Auth + Approval Proposal; no needsApproval)
export const createBookingRequestV10_1Def = toolDefinition({
  name: 'create_booking_request',
  description:
    'Create a deterministic PENDING_APPROVAL booking proposal for authenticated travelers, or return AUTH_REQUIRED.',
  inputSchema: z.strictObject({
    experienceId: z.string().uuid(),
    startDate: z.string().regex(isoDateRegex),
    endDate: z.string().regex(isoDateRegex),
    paxCount: z.number().int().min(1).max(50),
    unitCount: z.number().int().min(1).max(20).optional(),
    slotLabel: z.string().max(64).optional(),
    applyPdfCreditId: z.string().uuid().optional(),
  }),
  outputSchema: z.discriminatedUnion('status', [
    z.strictObject({
      status: z.literal('AUTH_REQUIRED'),
      redirectUrl: z.string(),
    }),
    z.strictObject({
      status: z.literal('PENDING_APPROVAL'),
      approvalOperationId: z.string().uuid(),
      expiresAt: z.string().datetime(),
    }),
  ]),
})

// 13. request_human_assistance (Architecture B: Lightweight Confirmation ESC-01; no needsApproval)
export const requestHumanAssistanceV10_1Def = toolDefinition({
  name: 'request_human_assistance',
  description:
    'Create a PENDING_CONFIRMATION human assistance escalation proposal (ESC-01).',
  inputSchema: z.strictObject({
    category: conciergeEscalationCategorySchema,
    summary: z.string().min(5).max(1000),
  }),
  outputSchema: z.strictObject({
    status: z.literal('PENDING_CONFIRMATION'),
    confirmationId: z.string().uuid(),
    expiresAt: z.string().datetime(),
  }),
})

export const CONCIERGE_V10_1_TOOL_DEFINITIONS = [
  searchDestinationsV10_1Def,
  searchExperiencesV10_1Def,
  searchItineraryProductsV10_1Def,
  getProductDetailsV10_1Def,
  checkProductAvailabilityV10_1Def,
  calculateTripBudgetV10_1Def,
  calculateRouteV10_1Def,
  getSupplierInformationV10_1Def,
  generateItineraryDraftV10_1Def,
  validateItineraryV10_1Def,
  generateItineraryPdfV10_1Def,
  createBookingRequestV10_1Def,
  requestHumanAssistanceV10_1Def,
] as const

export const CONCIERGE_V10_1_TOOL_NAMES = [
  'search_destinations',
  'search_experiences',
  'search_itinerary_products',
  'get_product_details',
  'check_product_availability',
  'calculate_trip_budget',
  'calculate_route',
  'get_supplier_information',
  'generate_itinerary_draft',
  'validate_itinerary',
  'generate_itinerary_pdf',
  'create_booking_request',
  'request_human_assistance',
] as const

export type ConciergeV10_1ToolName = (typeof CONCIERGE_V10_1_TOOL_NAMES)[number]

// ============================================================================
// Transitional Legacy Compatibility Exports (Remove in Engineering Phase 4)
// Used only by apps/web/src/routes/api/concierge.ts during Phase 1–3.
// ============================================================================

/**
 * @deprecated Transitional legacy v10 tool definition for apps/web/src/routes/api/concierge.ts. Remove in Engineering Phase 4.
 */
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

/**
 * @deprecated Transitional legacy v10 tool definition for apps/web/src/routes/api/concierge.ts. Remove in Engineering Phase 4.
 */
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

/**
 * @deprecated Transitional legacy v10 tool definition for apps/web/src/routes/api/concierge.ts. Remove in Engineering Phase 4.
 */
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

/**
 * @deprecated Transitional legacy v10 tool definition for apps/web/src/routes/api/concierge.ts. Remove in Engineering Phase 4.
 */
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

/**
 * @deprecated Transitional legacy v10 tool definition for apps/web/src/routes/api/concierge.ts. Remove in Engineering Phase 4.
 */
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

/**
 * @deprecated Transitional legacy v10 tool definition for apps/web/src/routes/api/concierge.ts. Remove in Engineering Phase 4.
 */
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

/**
 * @deprecated Transitional legacy v10 tool definition for apps/web/src/routes/api/concierge.ts. Remove in Engineering Phase 4.
 */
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

/**
 * @deprecated Transitional legacy v10 tool definition for apps/web/src/routes/api/concierge.ts. Remove in Engineering Phase 4.
 */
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

/**
 * @deprecated Transitional legacy v10 tool definition for apps/web/src/routes/api/concierge.ts. Remove in Engineering Phase 4.
 */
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

/**
 * @deprecated Transitional legacy v10 tool definition for apps/web/src/routes/api/concierge.ts. Remove in Engineering Phase 4.
 */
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

/**
 * @deprecated Transitional legacy v10 tool definition for apps/web/src/routes/api/concierge.ts. Remove in Engineering Phase 4.
 */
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

/**
 * @deprecated Transitional legacy v10 tool definition for apps/web/src/routes/api/concierge.ts. Remove in Engineering Phase 4.
 */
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

/**
 * @deprecated Transitional legacy v10 tool definition for apps/web/src/routes/api/concierge.ts. Remove in Engineering Phase 4.
 */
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

/**
 * @deprecated Transitional legacy v10 registry for apps/web/src/routes/api/concierge.ts. Remove in Engineering Phase 4.
 */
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
