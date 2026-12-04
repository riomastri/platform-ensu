import { describe, expect, it, vi } from 'vitest'
import {
  AiDataClassificationError,
  AiRouterCapabilityError,
  AiRouterConfigurationError,
  AiRouterGateBlockedError,
  DEV_OPENROUTER_MODELS,
  PROD_DIRECT_MODELS,
  assertRouteAllowsTools,
  createCloudflareEmbeddingAdapter,
  resolveAiTextAdapter,
  resolveConciergeAiProfile,
  selectToolsForConciergeRoute,
  validateAiEnvironmentMatrix,
} from './index'

import type { ConciergeAiAdapterFactory } from './index'

function makeSpyFactory() {
  return {
    createOpenRouterFreeAdapter: vi.fn(
      (args: Parameters<ConciergeAiAdapterFactory['createOpenRouterFreeAdapter']>[0]) => ({
        kind: 'openrouter',
        ...args,
      }),
    ),
    createAlibabaDirectAdapter: vi.fn(
      (args: Parameters<ConciergeAiAdapterFactory['createAlibabaDirectAdapter']>[0]) => ({
        kind: 'alibaba',
        ...args,
      }),
    ),
    createXiaomiDirectAdapter: vi.fn(
      (args: Parameters<ConciergeAiAdapterFactory['createXiaomiDirectAdapter']>[0]) => ({
        kind: 'xiaomi',
        ...args,
      }),
    ),
    createMockAdapter: vi.fn(
      (args: Parameters<ConciergeAiAdapterFactory['createMockAdapter']>[0]) => ({
        kind: 'mock',
        ...args,
      }),
    ),
  }
}

describe('Phase 1D — AI Provider Router & Environment Isolation (§9)', () => {
  it('ignores NODE_ENV and fails closed on invalid or mismatched environment matrix', () => {
    // NODE_ENV=development must NEVER override AI_ENVIRONMENT=production
    expect(() =>
      validateAiEnvironmentMatrix({
        NODE_ENV: 'development',
        AI_ENVIRONMENT: 'production',
        APP_DEPLOYMENT_ENVIRONMENT: 'local',
      }),
    ).toThrow(AiRouterConfigurationError)

    // NODE_ENV=production must NEVER override AI_ENVIRONMENT=development
    expect(() =>
      validateAiEnvironmentMatrix({
        NODE_ENV: 'production',
        AI_ENVIRONMENT: 'development',
        APP_DEPLOYMENT_ENVIRONMENT: 'production',
      }),
    ).toThrow(AiRouterConfigurationError)

    expect(() =>
      validateAiEnvironmentMatrix({
        AI_ENVIRONMENT: 'development',
        APP_DEPLOYMENT_ENVIRONMENT: 'preview',
      }),
    ).toThrow(AiRouterConfigurationError)

    // Preview fails closed until Gate #5
    expect(() =>
      validateAiEnvironmentMatrix({
        AI_ENVIRONMENT: 'preview',
        APP_DEPLOYMENT_ENVIRONMENT: 'preview',
      }),
    ).toThrow(AiRouterGateBlockedError)

    // Missing AI_ENVIRONMENT fails closed
    expect(() =>
      validateAiEnvironmentMatrix({
        NODE_ENV: 'development',
      }),
    ).toThrow(AiRouterConfigurationError)
  })

  it('resolves development/local OpenRouter Free profiles with strict fallback capabilities (tools: [])', () => {
    const factory = makeSpyFactory()
    const env = {
      AI_ENVIRONMENT: 'development',
      APP_DEPLOYMENT_ENVIRONMENT: 'local',
      OPENROUTER_API_KEY: 'sk-or-test-key',
    }

    const concierge = resolveConciergeAiProfile(
      { profile: 'concierge', dataClass: 'class_2' },
      { env, adapterFactory: factory },
    )
    expect(concierge.provider).toBe('openrouter_free')
    expect(concierge.model).toBe(DEV_OPENROUTER_MODELS.concierge)
    expect(concierge.capabilities.supportsTools).toBe(true)
    expect(concierge.capabilities.allowLiveClass4).toBe(false)

    const advanced = resolveConciergeAiProfile(
      { profile: 'advanced', dataClass: 'class_3' },
      { env, adapterFactory: factory },
    )
    expect(advanced.model).toBe(DEV_OPENROUTER_MODELS.advanced)

    const fallback = resolveConciergeAiProfile(
      { profile: 'fallback', dataClass: 'class_1' },
      { env, adapterFactory: factory },
    )
    expect(fallback.model).toBe(DEV_OPENROUTER_MODELS.fallback)
    expect(fallback.capabilities.supportsTools).toBe(false)
    expect(fallback.capabilities.allowControlledTools).toBe(false)
    expect(fallback.capabilities.isFallbackOnly).toBe(true)
    expect(selectToolsForConciergeRoute(fallback, [{ name: 't1' }])).toEqual([])
    expect(() => assertRouteAllowsTools(fallback)).toThrow(
      AiRouterCapabilityError,
    )

    // Class 4 & Class 5 blocked in development
    expect(() =>
      resolveConciergeAiProfile(
        { profile: 'concierge', dataClass: 'class_4' },
        { env, adapterFactory: factory },
      ),
    ).toThrow(AiDataClassificationError)

    expect(() =>
      resolveConciergeAiProfile(
        { profile: 'concierge', dataClass: 'class_5' },
        { env, adapterFactory: factory },
      ),
    ).toThrow(AiDataClassificationError)
  })

  it('resolves production/production direct Alibaba & Xiaomi profiles, blocks fallback, and enforces Gates #1–#2', () => {
    const factory = makeSpyFactory()
    const env = {
      AI_ENVIRONMENT: 'production',
      APP_DEPLOYMENT_ENVIRONMENT: 'production',
      ALIBABA_MODEL_STUDIO_API_KEY: 'ali-test-key',
      XIAOMI_API_KEY: 'xiaomi-test-key',
      XIAOMI_API_BASE_URL: 'https://api.xiaomi.example.invalid/v1',
    }

    const concierge = resolveConciergeAiProfile(
      { profile: 'concierge', dataClass: 'class_1' },
      { env, adapterFactory: factory },
    )
    expect(concierge.provider).toBe('alibaba_direct')
    expect(concierge.model).toBe(PROD_DIRECT_MODELS.concierge)
    expect(concierge.capabilities.allowLiveClass4).toBe(false)

    const advanced = resolveConciergeAiProfile(
      { profile: 'advanced', dataClass: 'class_3' },
      { env, adapterFactory: factory },
    )
    expect(advanced.provider).toBe('xiaomi_direct')
    expect(advanced.model).toBe(PROD_DIRECT_MODELS.advanced)

    // Fallback forbidden in production
    expect(() =>
      resolveConciergeAiProfile(
        { profile: 'fallback', dataClass: 'class_1' },
        { env, adapterFactory: factory },
      ),
    ).toThrow(AiRouterConfigurationError)

    // Missing explicit Xiaomi config fails closed (no invented URLs)
    expect(() =>
      resolveConciergeAiProfile(
        { profile: 'advanced', dataClass: 'class_1' },
        {
          env: {
            AI_ENVIRONMENT: 'production',
            APP_DEPLOYMENT_ENVIRONMENT: 'production',
            ALIBABA_MODEL_STUDIO_API_KEY: 'ali-test-key',
          },
          adapterFactory: factory,
        },
      ),
    ).toThrow(AiRouterConfigurationError)

    // Class 4 blocked by Gate #1 and Gate #2 by default
    expect(() =>
      resolveConciergeAiProfile(
        { profile: 'concierge', dataClass: 'class_4' },
        { env, adapterFactory: factory },
      ),
    ).toThrow(AiRouterGateBlockedError)

    expect(() =>
      resolveConciergeAiProfile(
        { profile: 'advanced', dataClass: 'class_4' },
        { env, adapterFactory: factory },
      ),
    ).toThrow(AiRouterGateBlockedError)

    // Class 2 synthetic fixtures blocked in production
    expect(() =>
      resolveConciergeAiProfile(
        { profile: 'concierge', dataClass: 'class_2' },
        { env, adapterFactory: factory },
      ),
    ).toThrow(AiDataClassificationError)
  })

  it('uses deterministic mock adapters only in test/ci with zero network calls', () => {
    const factory = makeSpyFactory()
    const env = {
      AI_ENVIRONMENT: 'test',
      APP_DEPLOYMENT_ENVIRONMENT: 'ci',
    }

    const res = resolveConciergeAiProfile(
      { profile: 'concierge', dataClass: 'class_4' },
      { env, adapterFactory: factory },
    )
    expect(res.provider).toBe('ci_mock')
    expect(res.capabilities.isMock).toBe(true)
    expect(factory.createMockAdapter).toHaveBeenCalledTimes(1)
    expect(factory.createOpenRouterFreeAdapter).not.toHaveBeenCalled()
    expect(factory.createAlibabaDirectAdapter).not.toHaveBeenCalled()
    expect(factory.createXiaomiDirectAdapter).not.toHaveBeenCalled()
  })

  it('retains Cloudflare @cf/baai/bge-m3 embedding adapter and legacy resolveAiTextAdapter compatibility', () => {
    expect(typeof createCloudflareEmbeddingAdapter).toBe('function')
    expect(typeof resolveAiTextAdapter).toBe('function')
  })
})
