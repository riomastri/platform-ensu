import {
  createCloudflareEmbedding,
  createCloudflareText,
} from '@tanstack/ai-cloudflare'
import {
  openaiCompatible,
  openaiCompatibleText,
} from '@tanstack/ai-openai/compatible'
import { fakeText } from '@tanstack/ai/testing'
import {
  CF_FAILOVER_THRESHOLD_RATIO,
  CF_NEURONS_DAILY_QUOTA,
} from '@encounter/shared'

// ============================================================================
// v10.1 Environment-Isolated AI Provider Router (§9 PRIV-CLASS-01)
// ============================================================================

export const AI_ENVIRONMENTS = [
  'development',
  'production',
  'preview',
  'test',
] as const
export type AiEnvironment = (typeof AI_ENVIRONMENTS)[number]

export const APP_DEPLOYMENT_ENVIRONMENTS = [
  'local',
  'production',
  'preview',
  'ci',
] as const
export type AppDeploymentEnvironment =
  (typeof APP_DEPLOYMENT_ENVIRONMENTS)[number]

export const CONCIERGE_AI_PROFILES = [
  'concierge',
  'advanced',
  'fallback',
] as const
export type ConciergeAiProfile = (typeof CONCIERGE_AI_PROFILES)[number]

export const AI_DATA_CLASSES = [
  'class_1',
  'class_2',
  'class_3',
  'class_4',
  'class_5',
] as const
export type AiDataClass = (typeof AI_DATA_CLASSES)[number]

export const DEV_OPENROUTER_MODELS = {
  concierge: 'nvidia/nemotron-3-ultra-550b-a55b:free',
  advanced: 'baidu/ernie-5.5-flash-preview:free',
  fallback: 'openrouter/free',
} as const

export const PROD_DIRECT_MODELS = {
  concierge: 'qwen3.7-flash',
  advanced: 'mimo-v2.6-pro',
} as const

export class AiRouterConfigurationError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'AiRouterConfigurationError'
    this.code = code
  }
}

export class AiRouterGateBlockedError extends Error {
  readonly gate: string
  readonly code: string

  constructor(gate: string, code: string, message: string) {
    super(message)
    this.name = 'AiRouterGateBlockedError'
    this.gate = gate
    this.code = code
  }
}

export class AiDataClassificationError extends Error {
  readonly dataClass: AiDataClass
  readonly code: string

  constructor(dataClass: AiDataClass, code: string, message: string) {
    super(message)
    this.name = 'AiDataClassificationError'
    this.dataClass = dataClass
    this.code = code
  }
}

export class AiRouterCapabilityError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'AiRouterCapabilityError'
    this.code = code
  }
}

export interface AiProviderCapabilities {
  supportsTools: boolean
  allowControlledTools: boolean
  allowBookingTools: boolean
  allowAvailabilityTools: boolean
  allowPaymentOrMutationTools: boolean
  allowLiveClass4: boolean
  isFallbackOnly: boolean
  isMock: boolean
}

export interface ConciergeAiEnvironmentConfig {
  aiEnvironment: AiEnvironment
  appDeploymentEnvironment: AppDeploymentEnvironment
}

export interface ConciergeAiRouteInput {
  profile: ConciergeAiProfile
  dataClass: AiDataClass
}

export interface ConciergeAiGateState {
  gate1AlibabaClass4Approved?: boolean
  gate2XiaomiClass4Approved?: boolean
  gate5PreviewApproved?: boolean
}

export interface ConciergeAiAdapterFactory {
  createOpenRouterFreeAdapter: (input: {
    model: string
    apiKey: string
    baseURL: string
  }) => unknown
  createAlibabaDirectAdapter: (input: {
    model: 'qwen3.7-flash'
    apiKey: string
    baseURL: string
  }) => unknown
  createXiaomiDirectAdapter: (input: {
    model: 'mimo-v2.6-pro'
    apiKey: string
    baseURL: string
  }) => unknown
  createMockAdapter: (input: { profile: ConciergeAiProfile }) => unknown
}

export interface ConciergeAiRouteResult {
  aiEnvironment: AiEnvironment
  appDeploymentEnvironment: AppDeploymentEnvironment
  profile: ConciergeAiProfile
  provider:
    | 'openrouter_free'
    | 'alibaba_direct'
    | 'xiaomi_direct'
    | 'ci_mock'
  model: string
  capabilities: AiProviderCapabilities
  adapter: unknown
}

const DEFAULT_ALIBABA_SG_BASE_URL =
  'https://dashscope-intl.aliyuncs.com/compatible-mode/v1'
const DEFAULT_OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'

const FULL_CONTROLLED_CAPABILITIES: AiProviderCapabilities = {
  supportsTools: true,
  allowControlledTools: true,
  allowBookingTools: true,
  allowAvailabilityTools: true,
  allowPaymentOrMutationTools: true,
  allowLiveClass4: false,
  isFallbackOnly: false,
  isMock: false,
}

const FALLBACK_NO_TOOLS_CAPABILITIES: AiProviderCapabilities = {
  supportsTools: false,
  allowControlledTools: false,
  allowBookingTools: false,
  allowAvailabilityTools: false,
  allowPaymentOrMutationTools: false,
  allowLiveClass4: false,
  isFallbackOnly: true,
  isMock: false,
}

const CI_MOCK_CAPABILITIES: AiProviderCapabilities = {
  supportsTools: true,
  allowControlledTools: true,
  allowBookingTools: true,
  allowAvailabilityTools: true,
  allowPaymentOrMutationTools: true,
  allowLiveClass4: false,
  isFallbackOnly: false,
  isMock: true,
}

const defaultAdapterFactory: ConciergeAiAdapterFactory = {
  createOpenRouterFreeAdapter({ model, apiKey, baseURL }) {
    return openaiCompatibleText(model, { apiKey, baseURL })
  },
  createAlibabaDirectAdapter({ model, apiKey, baseURL }) {
    const alibaba = openaiCompatible({
      name: 'alibaba-sg',
      apiKey,
      baseURL,
      models: ['qwen3.7-flash'],
    })
    return alibaba(model)
  },
  createXiaomiDirectAdapter({ model, apiKey, baseURL }) {
    const xiaomi = openaiCompatible({
      name: 'xiaomi-direct',
      apiKey,
      baseURL,
      models: ['mimo-v2.6-pro'],
    })
    return xiaomi(model)
  },
  createMockAdapter({ profile }) {
    return fakeText({
      chunks: [
        {
          type: 'TEXT_MESSAGE_CONTENT',
          delta: `[ci-mock:${profile}] Deterministic test response.`,
        },
      ],
    } as never)
  },
}

/**
 * Validates AI_ENVIRONMENT + APP_DEPLOYMENT_ENVIRONMENT strictly per §9.
 * NODE_ENV is intentionally ignored and can never override AI_ENVIRONMENT.
 */
export function validateAiEnvironmentMatrix(
  env: Record<string, string | undefined> = process.env,
  gates: ConciergeAiGateState = {},
): ConciergeAiEnvironmentConfig {
  const aiEnvironment = env.AI_ENVIRONMENT?.trim()
  const appDeploymentEnvironment = env.APP_DEPLOYMENT_ENVIRONMENT?.trim()

  if (
    !aiEnvironment ||
    !(AI_ENVIRONMENTS as readonly string[]).includes(aiEnvironment)
  ) {
    throw new AiRouterConfigurationError(
      'INVALID_AI_ENVIRONMENT',
      `AI_ENVIRONMENT must be one of ${AI_ENVIRONMENTS.join(', ')}; received "${aiEnvironment ?? ''}". NODE_ENV cannot override AI_ENVIRONMENT.`,
    )
  }

  if (
    !appDeploymentEnvironment ||
    !(APP_DEPLOYMENT_ENVIRONMENTS as readonly string[]).includes(
      appDeploymentEnvironment,
    )
  ) {
    throw new AiRouterConfigurationError(
      'INVALID_APP_DEPLOYMENT_ENVIRONMENT',
      `APP_DEPLOYMENT_ENVIRONMENT must be one of ${APP_DEPLOYMENT_ENVIRONMENTS.join(', ')}; received "${appDeploymentEnvironment ?? ''}".`,
    )
  }

  if (aiEnvironment === 'development') {
    if (appDeploymentEnvironment !== 'local') {
      throw new AiRouterConfigurationError(
        'DEV_PROVIDER_FORBIDDEN_OUTSIDE_LOCAL',
        `AI_ENVIRONMENT=development is forbidden when APP_DEPLOYMENT_ENVIRONMENT=${appDeploymentEnvironment}. OpenRouter Free is only allowed in local development.`,
      )
    }
    return {
      aiEnvironment: 'development',
      appDeploymentEnvironment: 'local',
    }
  }

  if (aiEnvironment === 'production') {
    if (appDeploymentEnvironment !== 'production') {
      throw new AiRouterConfigurationError(
        'PROD_PROVIDER_FORBIDDEN_OUTSIDE_PROD',
        `AI_ENVIRONMENT=production is forbidden when APP_DEPLOYMENT_ENVIRONMENT=${appDeploymentEnvironment}. Paid production providers cannot run outside production.`,
      )
    }
    return {
      aiEnvironment: 'production',
      appDeploymentEnvironment: 'production',
    }
  }

  if (aiEnvironment === 'preview') {
    if (!gates.gate5PreviewApproved) {
      throw new AiRouterGateBlockedError(
        'Gate #5',
        'PREVIEW_GATE_5_BLOCKED',
        'AI_ENVIRONMENT=preview fails closed until Gate #5 preview provider approval passes.',
      )
    }
    return {
      aiEnvironment: 'preview',
      appDeploymentEnvironment:
        appDeploymentEnvironment as AppDeploymentEnvironment,
    }
  }

  // aiEnvironment === 'test'
  if (appDeploymentEnvironment !== 'ci') {
    throw new AiRouterConfigurationError(
      'TEST_ENV_REQUIRES_CI',
      `AI_ENVIRONMENT=test requires APP_DEPLOYMENT_ENVIRONMENT=ci; received "${appDeploymentEnvironment}".`,
    )
  }

  return {
    aiEnvironment: 'test',
    appDeploymentEnvironment: 'ci',
  }
}

function assertDataClassificationAllowed(input: {
  aiEnvironment: AiEnvironment
  profile: ConciergeAiProfile
  dataClass: AiDataClass
  gates: ConciergeAiGateState
}): void {
  const { aiEnvironment, profile, dataClass, gates } = input

  if (dataClass === 'class_5') {
    throw new AiDataClassificationError(
      'class_5',
      'CLASS_5_DATA_PROHIBITED',
      'Class 5 data (NIK, passports, payment/card data, tokens, supplier secrets) is strictly prohibited across all AI boundaries.',
    )
  }

  if (aiEnvironment === 'development') {
    if (dataClass === 'class_4') {
      throw new AiDataClassificationError(
        'class_4',
        'CLASS_4_BLOCKED_IN_DEV',
        'Class 4 traveler/private data is blocked on OpenRouter Free development profiles.',
      )
    }
    return
  }

  if (aiEnvironment === 'production') {
    if (dataClass === 'class_2') {
      throw new AiDataClassificationError(
        'class_2',
        'CLASS_2_SYNTHETIC_BLOCKED_IN_PROD',
        'Class 2 synthetic fixtures are blocked in production.',
      )
    }
    if (dataClass === 'class_4') {
      if (profile === 'concierge' && !gates.gate1AlibabaClass4Approved) {
        throw new AiRouterGateBlockedError(
          'Gate #1',
          'ALIBABA_CLASS_4_GATE_1_BLOCKED',
          'Alibaba qwen3.7-flash Class 4 traffic is blocked until Gate #1 (ZDR/DPA) passes.',
        )
      }
      if (profile === 'advanced' && !gates.gate2XiaomiClass4Approved) {
        throw new AiRouterGateBlockedError(
          'Gate #2',
          'XIAOMI_CLASS_4_GATE_2_BLOCKED',
          'Xiaomi mimo-v2.6-pro Class 4 traffic is blocked until Gate #2 (DPA/region/retention) passes.',
        )
      }
    }
  }
}

/**
 * Resolves the v10.1 Concierge AI provider profile with strict fail-closed
 * environment isolation, explicit provider capabilities, and Class 1–5 gating.
 */
export function resolveConciergeAiProfile(
  input: ConciergeAiRouteInput,
  deps: {
    env?: Record<string, string | undefined>
    gates?: ConciergeAiGateState
    adapterFactory?: ConciergeAiAdapterFactory
  } = {},
): ConciergeAiRouteResult {
  const env = deps.env ?? process.env
  const gates = deps.gates ?? {}
  const factory = deps.adapterFactory ?? defaultAdapterFactory

  const matrix = validateAiEnvironmentMatrix(env, gates)
  assertDataClassificationAllowed({
    aiEnvironment: matrix.aiEnvironment,
    profile: input.profile,
    dataClass: input.dataClass,
    gates,
  })

  if (matrix.aiEnvironment === 'test') {
    return {
      aiEnvironment: matrix.aiEnvironment,
      appDeploymentEnvironment: matrix.appDeploymentEnvironment,
      profile: input.profile,
      provider: 'ci_mock',
      model: `ci-mock/${input.profile}`,
      capabilities:
        input.profile === 'fallback'
          ? { ...FALLBACK_NO_TOOLS_CAPABILITIES, isMock: true }
          : { ...CI_MOCK_CAPABILITIES },
      adapter: factory.createMockAdapter({ profile: input.profile }),
    }
  }

  if (matrix.aiEnvironment === 'development') {
    const apiKey = env.OPENROUTER_API_KEY?.trim()
    if (!apiKey) {
      throw new AiRouterConfigurationError(
        'MISSING_OPENROUTER_API_KEY',
        'OPENROUTER_API_KEY is required when AI_ENVIRONMENT=development and APP_DEPLOYMENT_ENVIRONMENT=local.',
      )
    }
    const baseURL =
      env.OPENROUTER_BASE_URL?.trim() || DEFAULT_OPENROUTER_BASE_URL
    const model = DEV_OPENROUTER_MODELS[input.profile]

    return {
      aiEnvironment: matrix.aiEnvironment,
      appDeploymentEnvironment: matrix.appDeploymentEnvironment,
      profile: input.profile,
      provider: 'openrouter_free',
      model,
      capabilities:
        input.profile === 'fallback'
          ? { ...FALLBACK_NO_TOOLS_CAPABILITIES }
          : { ...FULL_CONTROLLED_CAPABILITIES },
      adapter: factory.createOpenRouterFreeAdapter({
        model,
        apiKey,
        baseURL,
      }),
    }
  }

  if (matrix.aiEnvironment === 'production') {
    if (input.profile === 'fallback') {
      throw new AiRouterConfigurationError(
        'PROD_FALLBACK_FORBIDDEN',
        'Automatic or fallback provider routing is forbidden in production. Use direct Alibaba or Xiaomi profiles only.',
      )
    }

    if (input.profile === 'concierge') {
      const apiKey = env.ALIBABA_MODEL_STUDIO_API_KEY?.trim()
      if (!apiKey) {
        throw new AiRouterConfigurationError(
          'MISSING_ALIBABA_API_KEY',
          'ALIBABA_MODEL_STUDIO_API_KEY is required for production concierge profile (qwen3.7-flash).',
        )
      }
      const baseURL =
        env.ALIBABA_MODEL_STUDIO_BASE_URL?.trim() || DEFAULT_ALIBABA_SG_BASE_URL
      return {
        aiEnvironment: matrix.aiEnvironment,
        appDeploymentEnvironment: matrix.appDeploymentEnvironment,
        profile: 'concierge',
        provider: 'alibaba_direct',
        model: PROD_DIRECT_MODELS.concierge,
        capabilities: {
          ...FULL_CONTROLLED_CAPABILITIES,
          allowLiveClass4: Boolean(gates.gate1AlibabaClass4Approved),
        },
        adapter: factory.createAlibabaDirectAdapter({
          model: 'qwen3.7-flash',
          apiKey,
          baseURL,
        }),
      }
    }

    // input.profile === 'advanced' -> direct Xiaomi mimo-v2.6-pro
    const xiaomiApiKey = env.XIAOMI_API_KEY?.trim()
    const xiaomiBaseURL = env.XIAOMI_API_BASE_URL?.trim()
    if (!xiaomiApiKey || !xiaomiBaseURL) {
      throw new AiRouterConfigurationError(
        'MISSING_XIAOMI_CONFIG',
        'XIAOMI_API_KEY and XIAOMI_API_BASE_URL must be explicitly configured for production advanced profile (mimo-v2.6-pro).',
      )
    }

    return {
      aiEnvironment: matrix.aiEnvironment,
      appDeploymentEnvironment: matrix.appDeploymentEnvironment,
      profile: 'advanced',
      provider: 'xiaomi_direct',
      model: PROD_DIRECT_MODELS.advanced,
      capabilities: {
        ...FULL_CONTROLLED_CAPABILITIES,
        allowLiveClass4: Boolean(gates.gate2XiaomiClass4Approved),
      },
      adapter: factory.createXiaomiDirectAdapter({
        model: 'mimo-v2.6-pro',
        apiKey: xiaomiApiKey,
        baseURL: xiaomiBaseURL,
      }),
    }
  }

  throw new AiRouterGateBlockedError(
    'Gate #5',
    'PREVIEW_UNCONFIGURED',
    'Preview AI routing is blocked until Gate #5 preview provider configuration is approved.',
  )
}

/**
 * Ensures a fallback profile with `supportsTools: false` never receives tools.
 */
export function selectToolsForConciergeRoute<T>(
  route: ConciergeAiRouteResult,
  tools: readonly T[],
): T[] {
  if (
    !route.capabilities.supportsTools ||
    !route.capabilities.allowControlledTools
  ) {
    return []
  }
  return [...tools]
}

export function assertRouteAllowsTools(route: ConciergeAiRouteResult): void {
  if (
    !route.capabilities.supportsTools ||
    !route.capabilities.allowControlledTools
  ) {
    throw new AiRouterCapabilityError(
      'TOOLS_FORBIDDEN_ON_FALLBACK',
      `Profile "${route.profile}" (${route.model}) does not allow controlled tool execution.`,
    )
  }
}

// ============================================================================
// Cloudflare Workers AI Embedding Integration (@cf/baai/bge-m3 ONLY)
// ============================================================================

export function createCloudflareEmbeddingAdapter() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? ''
  const apiKey = process.env.CLOUDFLARE_API_TOKEN ?? ''

  return createCloudflareEmbedding('@cf/baai/bge-m3' as never, {
    accountId,
    apiKey,
  })
}

// ============================================================================
// Transitional Legacy Compatibility Exports (Remove in Engineering Phase 4)
// Used only by apps/web/src/routes/api/concierge.ts during Phase 1–3.
// ============================================================================

/**
 * @deprecated Legacy v10 route type. Remove in Engineering Phase 4.
 */
export type AiProviderRoute =
  | 'cloudflare_glm_4_7_flash'
  | 'alibaba_sg_qwen3_7_flash'
  | 'alibaba_sg_qwen3_7_plus'
  | 'openrouter_byok_zdr'

/**
 * @deprecated Legacy v10 routing decision. Remove in Engineering Phase 4.
 */
export interface AiRoutingDecision {
  provider: AiProviderRoute
  reason:
    | 'PRIMARY_CLOUDFLARE'
    | 'QUOTA_FAILOVER_80PCT'
    | 'EXPLICIT_COMPLEX_TIER'
}

/**
 * @deprecated Legacy v10 router decision. Remove in Engineering Phase 4.
 */
export function decideAiProviderRoute(input: {
  cfNeuronsEstimatedToday: number
  complexityTier?: 'standard' | 'complex'
}): AiRoutingDecision {
  const threshold = Math.floor(
    CF_NEURONS_DAILY_QUOTA * CF_FAILOVER_THRESHOLD_RATIO,
  )

  if (input.cfNeuronsEstimatedToday >= threshold) {
    return {
      provider:
        input.complexityTier === 'complex'
          ? 'alibaba_sg_qwen3_7_plus'
          : 'alibaba_sg_qwen3_7_flash',
      reason: 'QUOTA_FAILOVER_80PCT',
    }
  }

  if (input.complexityTier === 'complex') {
    return {
      provider: 'alibaba_sg_qwen3_7_plus',
      reason: 'EXPLICIT_COMPLEX_TIER',
    }
  }

  return {
    provider: 'cloudflare_glm_4_7_flash',
    reason: 'PRIMARY_CLOUDFLARE',
  }
}

/**
 * @deprecated Legacy v10 Cloudflare text adapter. Remove in Engineering Phase 4.
 */
export function createCloudflarePrimaryAdapter() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? ''
  const apiKey = process.env.CLOUDFLARE_API_TOKEN ?? ''

  return createCloudflareText('@cf/zai-org/glm-4.7-flash' as never, {
    accountId,
    apiKey,
  })
}

/**
 * @deprecated Legacy v10 Alibaba failover adapter. Remove in Engineering Phase 4.
 */
export function createAlibabaSgFailoverAdapter(
  model: 'qwen3.7-flash' | 'qwen3.7-plus' = 'qwen3.7-flash',
) {
  const apiKey = process.env.ALIBABA_MODEL_STUDIO_API_KEY ?? ''
  const baseURL =
    process.env.ALIBABA_MODEL_STUDIO_BASE_URL ??
    'https://dashscope-intl.aliyuncs.com/compatible-mode/v1'

  const alibaba = openaiCompatible({
    name: 'alibaba-sg',
    apiKey,
    baseURL,
    models: ['qwen3.7-flash', 'qwen3.7-plus'],
  })
  return alibaba(model)
}

/**
 * @deprecated Legacy v10 OpenRouter adapter. Remove in Engineering Phase 4.
 */
export function createOpenRouterByokAdapter(
  model: string = process.env.OPENROUTER_MODEL?.trim() ||
    'qwen/qwen-2.5-72b-instruct',
) {
  const apiKey = process.env.OPENROUTER_API_KEY ?? ''
  const baseURL =
    process.env.OPENROUTER_BASE_URL ?? 'https://openrouter.ai/api/v1'

  return openaiCompatibleText(model, {
    apiKey,
    baseURL,
  })
}

/**
 * @deprecated Transitional legacy export for apps/web/src/routes/api/concierge.ts.
 * Do NOT use for v10.1 routes; use resolveConciergeAiProfile instead.
 * Remove in Engineering Phase 4.
 */
export function resolveAiTextAdapter(input: {
  cfNeuronsEstimatedToday: number
  complexityTier?: 'standard' | 'complex'
}) {
  const decision = decideAiProviderRoute(input)
  const hasCloudflare = Boolean(
    process.env.CLOUDFLARE_ACCOUNT_ID?.trim() &&
    process.env.CLOUDFLARE_API_TOKEN?.trim(),
  )
  const hasAlibaba = Boolean(process.env.ALIBABA_MODEL_STUDIO_API_KEY?.trim())
  const hasOpenRouter = Boolean(process.env.OPENROUTER_API_KEY?.trim())

  if (decision.provider === 'cloudflare_glm_4_7_flash') {
    if (hasCloudflare) {
      return {
        decision,
        adapter: createCloudflarePrimaryAdapter(),
      }
    }
    if (hasAlibaba) {
      return {
        decision: {
          provider: 'alibaba_sg_qwen3_7_flash' as const,
          reason: 'QUOTA_FAILOVER_80PCT' as const,
        },
        adapter: createAlibabaSgFailoverAdapter('qwen3.7-flash'),
      }
    }
    if (hasOpenRouter) {
      return {
        decision: {
          provider: 'openrouter_byok_zdr' as const,
          reason: 'QUOTA_FAILOVER_80PCT' as const,
        },
        adapter: createOpenRouterByokAdapter(),
      }
    }
  } else {
    const alibabaModel =
      decision.provider === 'alibaba_sg_qwen3_7_plus'
        ? 'qwen3.7-plus'
        : 'qwen3.7-flash'

    if (hasAlibaba) {
      return {
        decision,
        adapter: createAlibabaSgFailoverAdapter(alibabaModel),
      }
    }
    if (hasOpenRouter) {
      return {
        decision: {
          provider: 'openrouter_byok_zdr' as const,
          reason: decision.reason,
        },
        adapter: createOpenRouterByokAdapter(),
      }
    }
    if (hasCloudflare) {
      return {
        decision: {
          provider: 'cloudflare_glm_4_7_flash' as const,
          reason: 'PRIMARY_CLOUDFLARE' as const,
        },
        adapter: createCloudflarePrimaryAdapter(),
      }
    }
  }

  throw new Error(
    'No AI provider credentials configured. Set CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN, ALIBABA_MODEL_STUDIO_API_KEY, or OPENROUTER_API_KEY.',
  )
}
