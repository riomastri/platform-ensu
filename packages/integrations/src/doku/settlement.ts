import { getDokuConfigFromEnv, signDokuRequest  } from './checkout'
import type {DokuConfig} from './checkout';
import type { ReleaseSettlementInput, TransactionStatusResult } from './port'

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
    order?: { amount?: number }
    split_settlement?: { status?: string; fallback_to_default?: boolean }
  }

  const rawStatus = data.transaction?.status?.toUpperCase()
  const paymentStatus =
    rawStatus === 'SUCCESS'
      ? 'SUCCESS'
      : rawStatus === 'FAILED'
        ? 'FAILED'
        : 'PENDING'

  const splitSettlementStatus = data.split_settlement?.fallback_to_default
    ? 'FALLBACK_DEFAULT_ACCOUNT'
    : data.split_settlement?.status === 'APPLIED'
      ? 'APPLIED'
      : 'NOT_APPLICABLE'

  return {
    gatewayReference,
    paymentStatus,
    amountIdr: BigInt(data.order?.amount ?? 0),
    splitSettlementStatus,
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
