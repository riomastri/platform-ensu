import {
  createCloudflareEmbedding,
  createCloudflareText,
} from '@tanstack/ai-cloudflare'
import {
  openaiCompatible,
  openaiCompatibleText,
} from '@tanstack/ai-openai/compatible'
import {
  CF_FAILOVER_THRESHOLD_RATIO,
  CF_NEURONS_DAILY_QUOTA,
} from '@encounter/shared'

export type AiProviderRoute =
  | 'cloudflare_glm_4_7_flash'
  | 'alibaba_sg_qwen3_7_flash'
  | 'alibaba_sg_qwen3_7_plus'
  | 'openrouter_byok_zdr'

export interface AiRoutingDecision {
  provider: AiProviderRoute
  reason:
    'PRIMARY_CLOUDFLARE' | 'QUOTA_FAILOVER_80PCT' | 'EXPLICIT_COMPLEX_TIER'
}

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

export function createCloudflarePrimaryAdapter() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? ''
  const apiKey = process.env.CLOUDFLARE_API_TOKEN ?? ''

  return createCloudflareText('@cf/zai-org/glm-4.7-flash' as never, {
    accountId,
    apiKey,
  })
}

export function createCloudflareEmbeddingAdapter() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? ''
  const apiKey = process.env.CLOUDFLARE_API_TOKEN ?? ''

  return createCloudflareEmbedding('@cf/baai/bge-m3' as never, {
    accountId,
    apiKey,
  })
}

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
