import { getDokuConfigFromEnv, signDokuRequest  } from './checkout'
import type {DokuConfig} from './checkout';
import type { ExecuteRefundInput } from './port'

export async function executeDokuRefund(
  input: ExecuteRefundInput,
  config: DokuConfig = getDokuConfigFromEnv(),
): Promise<{ accepted: boolean; refundReference: string }> {
  const requestTarget = '/refund/v1/request'
  const requestTimestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
  const rawBody = JSON.stringify({
    gateway_reference: input.gatewayReference,
    invoice_number: input.orderId,
    refund_amount: Number(input.refundAmountIdr),
    reason: input.reason,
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

  if (!response.ok) {
    return {
      accepted: false,
      refundReference: input.idempotencyKey,
    }
  }

  const data = (await response.json()) as { refund_reference?: string }
  return {
    accepted: true,
    refundReference: data.refund_reference ?? input.idempotencyKey,
  }
}
