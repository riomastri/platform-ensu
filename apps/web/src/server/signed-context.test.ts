import { createHmac, randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'

import {
  getExpectedSessionUserForService,
  loadSigningKeyFromEnv,
  resolveServiceForActorRole,
  signTenantContextToken,
  validateTenantContextForService,
} from '@encounter/db'

const ENV_KEYS = [
  'RLS_CONTEXT_ENV',
  'RLS_CONTEXT_DATABASE',
  'APP_DEPLOYMENT_ENVIRONMENT',
  'RLS_WEB_SIGNING_KEY_ID',
  'RLS_WEB_SIGNING_KEY_HEX',
  'RLS_STAFF_SIGNING_KEY_ID',
  'RLS_STAFF_SIGNING_KEY_HEX',
  'RLS_WORKER_SIGNING_KEY_ID',
  'RLS_WORKER_SIGNING_KEY_HEX',
] as const

const savedEnv = new Map<string, string | undefined>()

function setTestEnv(vars: Record<string, string | undefined>) {
  for (const key of ENV_KEYS) {
    if (!savedEnv.has(key)) {
      savedEnv.set(key, process.env[key])
    }
  }
  for (const [key, val] of Object.entries(vars)) {
    if (val === undefined) delete process.env[key]
    else process.env[key] = val
  }
}

afterEach(() => {
  for (const [key, val] of savedEnv.entries()) {
    if (val === undefined) delete process.env[key]
    else process.env[key] = val
  }
  savedEnv.clear()
})

describe('signed-context', () => {
  it('maps actor roles to expected service and PostgreSQL session_user', () => {
    expect(resolveServiceForActorRole('traveler')).toBe('web')
    expect(resolveServiceForActorRole('supplier')).toBe('web')
    expect(resolveServiceForActorRole('anonymous')).toBe('web')
    expect(resolveServiceForActorRole('cs')).toBe('staff')
    expect(resolveServiceForActorRole('travel_ops')).toBe('staff')
    expect(resolveServiceForActorRole('admin')).toBe('staff')
    expect(resolveServiceForActorRole('worker')).toBe('worker')

    expect(getExpectedSessionUserForService('web')).toBe('app_web')
    expect(getExpectedSessionUserForService('staff')).toBe('app_staff')
    expect(getExpectedSessionUserForService('worker')).toBe('app_worker')
  })

  it('mints a v1 HMAC-SHA256 token matching the PostgreSQL verified_claims() contract', () => {
    const keyHex = '11'.repeat(32)
    const token = signTenantContextToken(
      { actorRole: 'traveler', userId: 'user-123' },
      {
        kid: 'web-std-test-1',
        hmacKeyHex: keyHex,
        environment: 'local',
        databaseName: 'platform_ensu_disposable',
        service: 'web',
      },
      { nowMs: 1_700_000_000_000, ttlSeconds: 30 },
    )

    const parts = token.split(':')
    expect(parts).toHaveLength(4)
    const [version, kid, sigHex, b64] = parts
    expect(version).toBe('v1')
    expect(kid).toBe('web-std-test-1')

    const expectedSig = createHmac('sha256', Buffer.from(keyHex, 'hex'))
      .update(`v1:${kid}:${b64}`, 'utf8')
      .digest('hex')
    expect(sigHex).toBe(expectedSig)

    const claims = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'))
    expect(claims).toEqual({
      v: 1,
      kid: 'web-std-test-1',
      aud: 'platform-ensu:local:platform_ensu_disposable:web',
      actorRole: 'traveler',
      userId: 'user-123',
      supplierId: null,
      visitorSessionHash: null,
      iat: 1_700_000_000,
      exp: 1_700_000_030,
    })
  })

  it('fails closed when signing keys or environment are missing', () => {
    setTestEnv({
      RLS_CONTEXT_ENV: undefined,
      APP_DEPLOYMENT_ENVIRONMENT: undefined,
      RLS_WEB_SIGNING_KEY_ID: undefined,
      RLS_WEB_SIGNING_KEY_HEX: undefined,
    })
    expect(() =>
      loadSigningKeyFromEnv('web', 'postgresql://app_web:pw@127.0.0.1:5432/db1'),
    ).toThrow(/RLS_WEB_SIGNING_KEY_ID/)
  })

  it('rejects role/subject invariant violations before hitting the database', () => {
    expect(() =>
      validateTenantContextForService({ actorRole: 'traveler', userId: '' }, 'web'),
    ).toThrow()
    expect(() =>
      validateTenantContextForService(
        { actorRole: 'traveler', userId: 'u1', supplierId: randomUUID() },
        'web',
      ),
    ).toThrow()
    expect(() =>
      validateTenantContextForService(
        { actorRole: 'supplier', userId: 'u1', supplierId: 'not-a-uuid' },
        'web',
      ),
    ).toThrow()
    expect(() =>
      validateTenantContextForService({ actorRole: 'admin' }, 'staff'),
    ).toThrow()
    expect(() =>
      validateTenantContextForService(
        { actorRole: 'worker', userId: 'u1' },
        'worker',
      ),
    ).toThrow()
    expect(() =>
      validateTenantContextForService(
        { actorRole: 'admin', userId: 'u1' },
        'web',
      ),
    ).toThrow()
  })
})
