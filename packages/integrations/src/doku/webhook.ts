import { timingSafeEqual } from 'node:crypto'
import { getDokuConfigFromEnv, signDokuRequest } from './checkout'
import type { DokuConfig } from './checkout'
import type { VerifiedWebhookEvent, VerifyWebhookInput } from './port'

const DEFAULT_CLOCK_SKEW_MS = 5 * 60_000 // 5 minutes tolerance until VQ-01 confirms exact window

function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

/**
 * Memverifikasi 6 kontrol wajib webhook DOKU:
 * 1. Signature HMAC-SHA256 pada raw body
 * 2. Request-Timestamp dalam jendela toleransi & Request-Id wajib ada (anti-replay)
 * 3. Client-Id cocok dengan merchant
 * 4. Parsing orderId / invoice_number
 * 5. Nominal & mata uang IDR
 * 6. Status pembayaran & deteksi Split Fallback
 */
export async function verifyDokuWebhook(
  input: VerifyWebhookInput,
  options?: {
    config?: DokuConfig
    requestTarget?: string
    now?: Date
    maxClockSkewMs?: number
  },
): Promise<VerifiedWebhookEvent> {
  const config = options?.config ?? getDokuConfigFromEnv()
  const requestTarget = options?.requestTarget ?? '/api/webhooks/doku'
  const now = options?.now ?? new Date()
  const maxSkewMs = options?.maxClockSkewMs ?? DEFAULT_CLOCK_SKEW_MS

  const normalizedHeaders: Record<string, string | undefined> = {}
  for (const [k, v] of Object.entries(input.headers)) {
    normalizedHeaders[k.toLowerCase()] = v
  }

  const clientId = normalizedHeaders['client-id']
  const requestId = normalizedHeaders['request-id']
  const requestTimestamp = normalizedHeaders['request-timestamp']
  const signature = normalizedHeaders['signature']

  if (!clientId || !requestId || !requestTimestamp || !signature) {
    return {
      valid: false,
      reason: 'MISSING_REQUIRED_DOKU_HEADERS',
    }
  }

  if (config.clientId && clientId !== config.clientId) {
    return {
      valid: false,
      reason: 'CLIENT_ID_MISMATCH',
    }
  }

  const parsedTs = Date.parse(requestTimestamp)
  if (
    Number.isNaN(parsedTs) ||
    Math.abs(now.getTime() - parsedTs) > maxSkewMs
  ) {
    return {
      valid: false,
      reason: 'REQUEST_TIMESTAMP_OUT_OF_WINDOW',
    }
  }

  const expectedSignature = signDokuRequest({
    clientId,
    requestId,
    requestTimestamp,
    requestTarget,
    rawBody: input.rawBody,
    secretKey: config.secretKey,
  })

  if (!safeCompare(signature, expectedSignature)) {
    return {
      valid: false,
      reason: 'INVALID_HMAC_SIGNATURE',
    }
  }

  let parsedBody: {
    order?: { invoice_number?: string; amount?: number; currency?: string }
    transaction?: { status?: string }
    channel?: { id?: string }
    split_settlement?: { status?: string; fallback_to_default?: boolean }
  }

  try {
    parsedBody = JSON.parse(input.rawBody) as typeof parsedBody
  } catch {
    return { valid: false, reason: 'INVALID_JSON_BODY' }
  }

  const currency = parsedBody.order?.currency ?? 'IDR'
  if (currency !== 'IDR') {
    return { valid: false, reason: 'NON_IDR_CURRENCY_REJECTED' }
  }

  const amount = parsedBody.order?.amount
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0) {
    return { valid: false, reason: 'INVALID_IDR_AMOUNT' }
  }

  const rawStatus = parsedBody.transaction?.status?.toUpperCase()
  const paymentStatus: 'SUCCESS' | 'FAILED' | 'PENDING' =
    rawStatus === 'SUCCESS'
      ? 'SUCCESS'
      : rawStatus === 'FAILED' || rawStatus === 'EXPIRED'
        ? 'FAILED'
        : 'PENDING'

  let splitSettlementStatus:
    'NOT_APPLICABLE' | 'APPLIED' | 'FALLBACK_DEFAULT_ACCOUNT' = 'NOT_APPLICABLE'

  if (parsedBody.split_settlement?.fallback_to_default) {
    splitSettlementStatus = 'FALLBACK_DEFAULT_ACCOUNT'
  } else if (parsedBody.split_settlement?.status === 'APPLIED') {
    splitSettlementStatus = 'APPLIED'
  }

  return {
    valid: true,
    clientId,
    requestId,
    requestTimestamp,
    orderId: parsedBody.order?.invoice_number,
    amountIdr: BigInt(amount),
    currency,
    paymentStatus,
    paymentChannel: parsedBody.channel?.id ?? 'UNKNOWN',
    splitSettlementStatus,
  }
}
