import { createHmac } from 'node:crypto'

export type TenantActorRole =
  | 'traveler'
  | 'supplier'
  | 'cs'
  | 'travel_ops'
  | 'admin'
  | 'worker'
  | 'anonymous'

export interface TenantContext {
  actorRole: TenantActorRole
  userId?: string | null
  supplierId?: string | null
  visitorSessionHash?: string | null
}

export type DbServiceRole = 'web' | 'staff' | 'worker'

export type RlsRuntimeEnvironment = 'local' | 'ci' | 'staging' | 'production'

export interface SigningKeyConfig {
  kid: string
  hmacKeyHex: string
  environment: RlsRuntimeEnvironment
  databaseName: string
  service: DbServiceRole
}

export interface SignTenantContextOptions {
  nowMs?: number
  ttlSeconds?: number
}

const KID_REGEX = /^[a-z0-9_-]{1,64}$/
const HEX_KEY_REGEX = /^[0-9a-f]{64,}$/i
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const SERVICE_ENV_VARS: Record<
  DbServiceRole,
  { kidVar: string; keyVar: string; expectedSessionUser: string }
> = {
  web: {
    kidVar: 'RLS_WEB_SIGNING_KEY_ID',
    keyVar: 'RLS_WEB_SIGNING_KEY_HEX',
    expectedSessionUser: 'app_web',
  },
  staff: {
    kidVar: 'RLS_STAFF_SIGNING_KEY_ID',
    keyVar: 'RLS_STAFF_SIGNING_KEY_HEX',
    expectedSessionUser: 'app_staff',
  },
  worker: {
    kidVar: 'RLS_WORKER_SIGNING_KEY_ID',
    keyVar: 'RLS_WORKER_SIGNING_KEY_HEX',
    expectedSessionUser: 'app_worker',
  },
}

export function resolveServiceForActorRole(
  actorRole: TenantActorRole,
): DbServiceRole {
  switch (actorRole) {
    case 'anonymous':
    case 'traveler':
    case 'supplier':
      return 'web'
    case 'cs':
    case 'travel_ops':
    case 'admin':
      return 'staff'
    case 'worker':
      return 'worker'
  }
}

export function getExpectedSessionUserForService(
  service: DbServiceRole,
): 'app_web' | 'app_staff' | 'app_worker' {
  switch (service) {
    case 'web':
      return 'app_web'
    case 'staff':
      return 'app_staff'
    case 'worker':
      return 'app_worker'
  }
}

export function validateTenantContextForService(
  ctx: TenantContext,
  service: DbServiceRole,
): void {
  const expectedService = resolveServiceForActorRole(ctx.actorRole)
  if (expectedService !== service) {
    throw new Error(
      `[db/rls] Actor role "${ctx.actorRole}" requires "${expectedService}" service, got "${service}".`,
    )
  }

  const userId = ctx.userId?.trim() || null
  const supplierId = ctx.supplierId?.trim() || null
  const visitorSessionHash = ctx.visitorSessionHash?.trim() || null

  switch (ctx.actorRole) {
    case 'traveler':
      if (!userId || supplierId !== null || visitorSessionHash !== null) {
        throw new Error(
          '[db/rls] Traveler context requires userId and must not include supplierId or visitorSessionHash.',
        )
      }
      break
    case 'supplier':
      if (
        !userId ||
        !supplierId ||
        !UUID_REGEX.test(supplierId) ||
        visitorSessionHash !== null
      ) {
        throw new Error(
          '[db/rls] Supplier context requires userId and a valid UUID supplierId, without visitorSessionHash.',
        )
      }
      break
    case 'anonymous':
      if (!visitorSessionHash || userId !== null || supplierId !== null) {
        throw new Error(
          '[db/rls] Anonymous context requires visitorSessionHash and must not include userId or supplierId.',
        )
      }
      break
    case 'cs':
    case 'travel_ops':
    case 'admin':
      if (!userId || supplierId !== null || visitorSessionHash !== null) {
        throw new Error(
          `[db/rls] Staff role "${ctx.actorRole}" requires userId and must not include supplierId or visitorSessionHash.`,
        )
      }
      break
    case 'worker':
      if (userId !== null || supplierId !== null || visitorSessionHash !== null) {
        throw new Error(
          '[db/rls] Worker context must not include userId, supplierId, or visitorSessionHash.',
        )
      }
      break
  }
}

export function resolveRlsEnvironment(): RlsRuntimeEnvironment {
  const explicit = process.env.RLS_CONTEXT_ENV?.trim()
  if (explicit) {
    if (
      explicit === 'local' ||
      explicit === 'ci' ||
      explicit === 'staging' ||
      explicit === 'production'
    ) {
      return explicit
    }
    throw new Error(
      `[db/rls] Invalid RLS_CONTEXT_ENV="${explicit}". Expected one of: local, ci, staging, production.`,
    )
  }

  const deploymentEnv = process.env.APP_DEPLOYMENT_ENVIRONMENT?.trim()
  if (deploymentEnv) {
    if (
      deploymentEnv === 'local' ||
      deploymentEnv === 'ci' ||
      deploymentEnv === 'staging' ||
      deploymentEnv === 'production'
    ) {
      return deploymentEnv
    }
    if (deploymentEnv === 'preview') {
      return 'staging'
    }
  }

  throw new Error(
    '[db/rls] RLS_CONTEXT_ENV (or APP_DEPLOYMENT_ENVIRONMENT) must be configured for signed RLS context.',
  )
}

export function resolveDatabaseNameFromUrl(connectionString?: string): string {
  const explicitDb = process.env.RLS_CONTEXT_DATABASE?.trim()
  if (explicitDb) {
    return explicitDb
  }

  if (connectionString) {
    try {
      const parsed = new URL(connectionString)
      const dbName = parsed.pathname.replace(/^\/+/, '').trim()
      if (dbName) {
        return decodeURIComponent(dbName)
      }
    } catch {
      // Fall through to error below
    }
  }

  throw new Error(
    '[db/rls] Unable to determine database name. Set RLS_CONTEXT_DATABASE or provide a valid PostgreSQL connection string.',
  )
}

export function loadSigningKeyFromEnv(
  service: DbServiceRole,
  connectionString?: string,
): SigningKeyConfig {
  const vars = SERVICE_ENV_VARS[service]
  const kid = process.env[vars.kidVar]?.trim()
  const hmacKeyHex = process.env[vars.keyVar]?.trim()

  if (!kid || !KID_REGEX.test(kid)) {
    throw new Error(
      `[db/rls] ${vars.kidVar} is missing or invalid (expected 1-64 chars of [a-z0-9_-]).`,
    )
  }

  if (!hmacKeyHex || !HEX_KEY_REGEX.test(hmacKeyHex) || hmacKeyHex.length % 2 !== 0) {
    throw new Error(
      `[db/rls] ${vars.keyVar} is missing or invalid (expected >= 64 hex chars / 32+ bytes).`,
    )
  }

  return {
    kid,
    hmacKeyHex,
    environment: resolveRlsEnvironment(),
    databaseName: resolveDatabaseNameFromUrl(connectionString),
    service,
  }
}

export function signTenantContextToken(
  ctx: TenantContext,
  config: SigningKeyConfig,
  options?: SignTenantContextOptions,
): string {
  validateTenantContextForService(ctx, config.service)

  const ttlSeconds = options?.ttlSeconds ?? 30
  if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0 || ttlSeconds > 60) {
    throw new Error(
      `[db/rls] Invalid signed context TTL (${ttlSeconds}). Must be an integer between 1 and 60 seconds.`,
    )
  }

  const nowMs = options?.nowMs ?? Date.now()
  const iat = Math.floor(nowMs / 1000)
  const exp = iat + ttlSeconds
  const aud = `platform-ensu:${config.environment}:${config.databaseName}:${config.service}`

  const payload = {
    v: 1,
    kid: config.kid,
    aud,
    actorRole: ctx.actorRole,
    userId: ctx.userId?.trim() || null,
    supplierId: ctx.supplierId?.trim() || null,
    visitorSessionHash: ctx.visitorSessionHash?.trim() || null,
    iat,
    exp,
  }

  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  if (b64.length === 0 || b64.length > 1536) {
    throw new Error('[db/rls] Signed context payload exceeds maximum length.')
  }

  const signingInput = `v1:${config.kid}:${b64}`
  const sigHex = createHmac('sha256', Buffer.from(config.hmacKeyHex, 'hex'))
    .update(signingInput, 'utf8')
    .digest('hex')

  const token = `v1:${config.kid}:${sigHex}:${b64}`
  if (Buffer.byteLength(token, 'utf8') > 2048) {
    throw new Error('[db/rls] Signed context token exceeds 2048 bytes.')
  }

  return token
}
