import { createHash, createHmac } from 'node:crypto'
import type {
  CreateHostedCheckoutInput,
  CreateHostedCheckoutResult,
} from './port'

export interface DokuConfig {
  clientId: string
  secretKey: string
  baseUrl: string
  platformAccountId?: string
}

export class DokuCheckoutApiError extends Error {
  readonly status: number
  readonly responseBody: string
  readonly errorCode?: string
  readonly isDuplicateInvoice: boolean
  readonly recoveredCheckoutUrl?: string

  constructor(input: {
    status: number
    responseBody: string
    errorCode?: string
    isDuplicateInvoice?: boolean
    recoveredCheckoutUrl?: string
    message?: string
  }) {
    super(
      input.message ??
        `DOKU checkout failed (${input.status}): ${input.responseBody}`,
    )
    this.name = 'DokuCheckoutApiError'
    this.status = input.status
    this.responseBody = input.responseBody
    this.errorCode = input.errorCode
    this.isDuplicateInvoice = Boolean(input.isDuplicateInvoice)
    this.recoveredCheckoutUrl = input.recoveredCheckoutUrl
  }
}

export class DokuConfigurationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DokuConfigurationError'
  }
}

export function getDokuConfigFromEnv(): DokuConfig {
  return {
    clientId: process.env.DOKU_CLIENT_ID ?? '',
    secretKey: process.env.DOKU_SECRET_KEY ?? '',
    baseUrl: process.env.DOKU_BASE_URL ?? 'https://api-sandbox.doku.com',
    platformAccountId: process.env.DOKU_PLATFORM_ACCOUNT_ID,
  }
}

export function computeDokuDigest(rawBody: string): string {
  return createHash('sha256').update(rawBody, 'utf8').digest('base64')
}

export function signDokuRequest(input: {
  clientId: string
  requestId: string
  requestTimestamp: string
  requestTarget: string
  rawBody: string
  secretKey: string
}): string {
  const digest = computeDokuDigest(input.rawBody)
  const componentString = [
    `Client-Id:${input.clientId}`,
    `Request-Id:${input.requestId}`,
    `Request-Timestamp:${input.requestTimestamp}`,
    `Request-Target:${input.requestTarget}`,
    `Digest:${digest}`,
  ].join('\n')

  const hmac = createHmac('sha256', input.secretKey)
    .update(componentString, 'utf8')
    .digest('base64')
  return `HMACSHA256=${hmac}`
}

export async function createDokuHostedCheckout(
  input: CreateHostedCheckoutInput,
  config: DokuConfig = getDokuConfigFromEnv(),
): Promise<CreateHostedCheckoutResult> {
  if (!config.clientId || !config.secretKey) {
    throw new DokuConfigurationError(
      'DOKU_CLIENT_ID and DOKU_SECRET_KEY must be configured.',
    )
  }

  const requestTarget = '/checkout/v1/payment'
  const requestId = input.idempotencyKey
  const requestTimestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')

  const payload: Record<string, unknown> = {
    order: {
      amount: Number(input.amountIdr),
      invoice_number: input.orderId,
      currency: 'IDR',
      callback_url: input.callbackUrl,
    },
    payment: {
      payment_due_date: 360, // 6 hours strict
      payment_method_types: input.allowedChannels,
    },
    additional_info: {
      override_configuration: {
        hold_settlement: Boolean(input.holdSettlement),
      },
    },
  }

  let splitModeApplied: 'FIX' | 'SUB_ACCOUNT_V2' | 'NONE' = 'NONE'
  if (input.subAccountProfileId) {
    payload.additional_info = {
      ...(payload.additional_info as Record<string, unknown>),
      account: { id: input.subAccountProfileId },
    }
    splitModeApplied = 'SUB_ACCOUNT_V2'
  } else if (input.splitFixTarget) {
    payload.additional_info = {
      ...(payload.additional_info as Record<string, unknown>),
      split_settlement: {
        type: 'FIX',
        targets: [
          {
            account_id: input.splitFixTarget.accountId,
            amount: Number(input.splitFixTarget.amountIdr),
          },
        ],
      },
    }
    splitModeApplied = 'FIX'
  }

  const rawBody = JSON.stringify(payload)
  const signature = signDokuRequest({
    clientId: config.clientId,
    requestId,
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
      'Request-Id': requestId,
      'Request-Timestamp': requestTimestamp,
      Signature: signature,
    },
    body: rawBody,
  })

  if (!response.ok) {
    const errText = await response.text()
    let errorCode: string | undefined
    let recoveredCheckoutUrl: string | undefined
    let parsedText = errText
    try {
      const parsed = JSON.parse(errText) as {
        error?: { code?: unknown; message?: unknown }
        message?: unknown
        response?: { payment?: { url?: unknown } }
      }
      if (typeof parsed.error?.code === 'string') {
        errorCode = parsed.error.code
      }
      if (typeof parsed.response?.payment?.url === 'string') {
        recoveredCheckoutUrl = parsed.response.payment.url.trim() || undefined
      }
      parsedText = [
        errorCode ?? '',
        typeof parsed.error?.message === 'string' ? parsed.error.message : '',
        typeof parsed.message === 'string' ? parsed.message : '',
        errText,
      ].join(' ')
    } catch {
      // non-JSON error body
    }

    const isDuplicateInvoice =
      response.status === 409 ||
      /duplicate|already.?exist|invoice.*(used|exist)|invoice_number.*exist/i.test(
        parsedText,
      )

    throw new DokuCheckoutApiError({
      status: response.status,
      responseBody: errText,
      errorCode,
      isDuplicateInvoice,
      recoveredCheckoutUrl,
    })
  }

  const data = (await response.json()) as {
    response?: {
      payment?: { url?: string; token_id?: string; expired_date?: string }
    }
  }
  const checkoutUrl = data.response?.payment?.url?.trim() ?? ''
  if (!checkoutUrl) {
    throw new Error('DOKU checkout response missing payment URL.')
  }
  const checkoutToken = data.response?.payment?.token_id
  let checkoutExpiresAt: Date | undefined
  if (typeof data.response?.payment?.expired_date === 'string') {
    const parsedExpiry = new Date(data.response.payment.expired_date)
    if (!Number.isNaN(parsedExpiry.getTime())) {
      checkoutExpiresAt = parsedExpiry
    }
  }
  // Gunakan input.orderId (order.invoice_number) sebagai gatewayReference yang stabil,
  // karena webhook DOKU dan endpoint status order menggunakan invoice_number, bukan token_id sesi checkout.
  const gatewayReference = input.orderId

  return {
    checkoutUrl,
    gatewayReference,
    ...(checkoutToken ? { checkoutToken } : {}),
    ...(checkoutExpiresAt ? { checkoutExpiresAt } : {}),
    splitModeApplied,
  }
}
