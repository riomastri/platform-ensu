import { getDokuConfigFromEnv, signDokuRequest } from './checkout'
import type { DokuConfig } from './checkout'
import type { ReleaseSettlementInput, TransactionStatusResult } from './port'

function parseDokuSplitSettlementStatus(
  raw: unknown,
): TransactionStatusResult['splitSettlementStatus'] {
  if (raw === undefined || raw === null) {
    return undefined
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined
  }

  const split = raw as { status?: unknown; fallback_to_default?: unknown }
  if (
    split.fallback_to_default !== undefined &&
    typeof split.fallback_to_default !== 'boolean'
  ) {
    return undefined
  }
  if (split.fallback_to_default === true) {
    return 'FALLBACK_DEFAULT_ACCOUNT'
  }

  if (typeof split.status !== 'string') {
    return undefined
  }

  const normalized = split.status.trim().toUpperCase()
  switch (normalized) {
    case 'APPLIED':
    case 'FALLBACK_DEFAULT_ACCOUNT':
    case 'NOT_APPLICABLE':
    case 'RECONCILED':
      return normalized
    default:
      return undefined
  }
}

export async function queryDokuTransactionStatus(
  gatewayReference: string,
  config: DokuConfig = getDokuConfigFromEnv(),
): Promise<TransactionStatusResult> {
  const requestTarget = `/orders/v1/status/${encodeURIComponent(gatewayReference)}`
  const requestId = `status-${gatewayReference}-${Date.now()}`
  const requestTimestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')

  const signature = signDokuRequest({
    clientId: config.clientId,
    requestId,
    requestTimestamp,
    requestTarget,
    rawBody: '',
    secretKey: config.secretKey,
  })

  const response = await fetch(`${config.baseUrl}${requestTarget}`, {
    method: 'GET',
    headers: {
      'Client-Id': config.clientId,
      'Request-Id': requestId,
      'Request-Timestamp': requestTimestamp,
      Signature: signature,
    },
  })

  if (!response.ok) {
    throw new Error(`DOKU status query failed (${response.status}).`)
  }

  const data = (await response.json()) as {
    transaction?: { status?: string }
    order?: { amount?: unknown; currency?: unknown }
    channel?: { id?: unknown }
    split_settlement?: unknown
  }

  const rawStatus = data.transaction?.status?.toUpperCase()
  const paymentStatus: TransactionStatusResult['paymentStatus'] =
    rawStatus === 'SUCCESS'
      ? 'SUCCESS'
      : rawStatus === 'FAILED'
        ? 'FAILED'
        : rawStatus === 'EXPIRED'
          ? 'EXPIRED'
          : 'PENDING'

  const rawAmount = data.order?.amount
  const amountIdr =
    typeof rawAmount === 'number' &&
    Number.isInteger(rawAmount) &&
    rawAmount > 0
      ? BigInt(rawAmount)
      : 0n

  // DOKU /orders/v1/status does not contractually guarantee IDR when order.currency is omitted;
  // preserve undefined rather than fabricating a verified currency.
  const currency =
    typeof data.order?.currency === 'string' && data.order.currency.trim()
      ? data.order.currency.trim().toUpperCase()
      : undefined

  const paymentChannel =
    typeof data.channel?.id === 'string' && data.channel.id.trim()
      ? data.channel.id.trim()
      : undefined

  const splitSettlementStatus = parseDokuSplitSettlementStatus(
    data.split_settlement,
  )

  return {
    gatewayReference,
    paymentStatus,
    amountIdr,
    ...(currency !== undefined ? { currency } : {}),
    ...(paymentChannel !== undefined ? { paymentChannel } : {}),
    ...(splitSettlementStatus !== undefined ? { splitSettlementStatus } : {}),
  }
}

export async function releaseDokuHoldOrSettlement(
  input: ReleaseSettlementInput,
  config: DokuConfig = getDokuConfigFromEnv(),
): Promise<{ released: boolean; gatewayReference: string }> {
  const requestTarget = '/settlement/v1/release'
  const requestTimestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
  const rawBody = JSON.stringify({
    gateway_reference: input.gatewayReference,
    invoice_number: input.orderId,
    amount: Number(input.amountIdr),
  })

  const signature = signDokuRequest({
    clientId: config.clientId,
    requestId: input.idempotencyKey,
    requestTimestamp,
    requestTarget,
    rawBody,
    secretKey: config.secretKey,
  })

  const response = await fetch(`${config.baseUrl}${requestTarget}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Client-Id': config.clientId,
      'Request-Id': input.idempotencyKey,
      'Request-Timestamp': requestTimestamp,
      Signature: signature,
    },
    body: rawBody,
  })

  return {
    released: response.ok,
    gatewayReference: input.gatewayReference,
  }
}
